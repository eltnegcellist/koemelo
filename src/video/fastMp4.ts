import {
  AudioBufferSource, BlobSource, BufferTarget, CanvasSource, Input, MP4, Mp4OutputFormat,
  Output, QTFF, WEBM, VideoSampleSink, canEncodeAudio, VideoSample, EncodedPacketSink, type InputVideoTrack,
} from "mediabunny";
import type { ComposedSong, SourceVideo, TimelineEvent, VoiceClip } from "../types";

type Frame = {
  sv: SourceVideo; targetSec: number; mainEv?: TimelineEvent; shownEv?: TimelineEvent;
  pip?: { sv: SourceVideo; t: number }; singing: boolean;
};
type Context = CanvasRenderingContext2D;

let registration: Promise<void> | undefined;
async function ensureAac(sampleRate: number) {
  if (await canEncodeAudio("aac", {numberOfChannels: 2, sampleRate, bitrate: 192000})) return;
  registration ??= import("@mediabunny/aac-encoder").then(m => m.registerAacEncoder())
    .catch(error => { registration = undefined; throw error; });
  await registration;
}

// On Android the generic sink copies each native frame at camera resolution,
// including keyframe pre-roll. Keep the stale-frame protection by taking an
// immediate, independent snapshot, but only at the resolution we actually use.
async function decodeScaled(track: InputVideoTrack, times: number[], side: number,
  consume: (sample: VideoSample, index: number) => Promise<void> | void) {
  const config = await track.getDecoderConfig();
  if (!config || !times.length) throw new Error("No video configuration");
  const packets = new EncodedPacketSink(track);
  const first = await packets.getKeyPacket(times[0], {verifyKeyPackets:true}) ??
    await packets.getFirstKeyPacket({verifyKeyPackets:true});
  if (!first) throw new Error("No video keyframe");
  const rotation = await track.getRotation(), flip = await track.getFlip();
  const ctx = square(side);
  let next = 0, emitted = 0;
  let failure: unknown;
  const queue: {sample:VideoSample; end:number}[] = [];
  const decoder = new VideoDecoder({
    error(e) { failure = e; },
    output(frame) {
      const sample = new VideoSample(frame, {rotation, flip});
      try {
        const frameDurUs = frame.duration && frame.duration > 0 ? frame.duration : 33333;
        const end = (frame.timestamp + frameDurUs) / 1e6;
        if (next === times.length || end <= times[next] + 0.000001) return;
        const w = sample.displayWidth, h = sample.displayHeight;
        const scale = Math.min(1,side / Math.min(w,h));
        const width = Math.round(w * scale), height = Math.round(h * scale);
        if (ctx.canvas.width !== width || ctx.canvas.height !== height) {
          ctx.canvas.width = width;
          ctx.canvas.height = height;
        }
        sample.draw(ctx,0,0,width,height);
        while (next < times.length && times[next] + 0.000001 < end) next++;
        queue.push({sample:new VideoSample(ctx.canvas,{timestamp:frame.timestamp/1e6}),end:next});
      } catch (e) { failure = e; }
      finally { sample.close(); }
    }
  });
  const drain = async () => {
    if (failure) throw failure;
    while (queue.length) {
      const {sample,end} = queue.shift()!;
      try { while (emitted < end) await consume(sample, emitted++); }
      finally { sample.close(); }
    }
  };
  try {
    decoder.configure(config);
    for await (const packet of packets.packets(first)) {
      if (next === times.length) break;
      if (packet.type === "key" && packet.timestamp > times[times.length-1]+0.1) break;
      decoder.decode(packet.toEncodedVideoChunk());
      if (decoder.decodeQueueSize > 6) {
        await new Promise<void>(resolve => {
          const done = () => { clearTimeout(timer); decoder.ondequeue = null; resolve(); };
          const timer = setTimeout(done, 50);
          decoder.ondequeue = done;
        });
      }
      if (failure || queue.length >= 3) await drain();
    }
    await decoder.flush();
    await drain();
    if (emitted < times.length) throw new Error("Incomplete scaled video");
  } finally {
    if (decoder.state !== "closed") decoder.close();
    for (const item of queue) item.sample.close();
  }
}

type OpenedVideo = {
  input: Input;
  track: InputVideoTrack;
  sink: VideoSampleSink;
  minSide: number;
};

async function openVideoForDecode(blob: Blob): Promise<OpenedVideo> {
  const input = new Input({formats:[MP4, QTFF, WEBM], source:new BlobSource(blob, {maxCacheSize: 4*1024*1024})});
  try {
    const track = await input.getPrimaryVideoTrack();
    // Allow HDR tracks when hardware VideoDecoder supports them (e.g. Galaxy S25 10-bit HEVC).
    if (!track || !(await track.canDecode())) {
      throw new Error("Use browser playback for this track");
    }
    const sink = new VideoSampleSink(track);
    const minSide = Math.min(await track.getDisplayWidth(), await track.getDisplayHeight());
    return { input, track, sink, minSide };
  } catch (error) {
    input.dispose();
    throw error;
  }
}

// Per-shot fallback using a single <video> element so one unsupported/HDR track
// never aborts the entire fastMp4 export into slow full-song fallback.
async function decodeRunWithVideoElement(duration: number, blob: Blob, times: number[], size: number,
  consume: (sample: VideoSample, index: number) => Promise<void> | void) {
  const url = URL.createObjectURL(blob);
  const v = document.createElement("video");
  v.muted = true;
  v.playsInline = true;
  v.preload = "auto";
  const ctx = square(size);
  try {
    await new Promise<void>((resolve, reject) => {
      const done = () => { v.onloadeddata = null; v.oncanplay = null; v.onerror = null; resolve(); };
      v.onloadeddata = done;
      v.oncanplay = done;
      v.onerror = () => reject(new Error("Video element load failed"));
      v.src = url;
      v.load();
    });
    const dur = Number.isFinite(v.duration) && v.duration > 0.2 ? v.duration : (Number.isFinite(duration) ? duration : 10);
    const last = Math.max(0, dur - 0.08);
    const scale = Math.min(1, size / Math.max(1, Math.min(v.videoWidth || size, v.videoHeight || size)));
    const w = Math.max(1, Math.round((v.videoWidth || size) * scale));
    const h = Math.max(1, Math.round((v.videoHeight || size) * scale));
    ctx.canvas.width = w;
    ctx.canvas.height = h;
    for (let i = 0; i < times.length; i++) {
      const target = Math.max(0, Math.min(times[i], last));
      if (Math.abs(v.currentTime - target) >= 0.015 || v.readyState < 2) {
        await new Promise<void>((resolve) => {
          let settled = false;
          const finish = () => {
            if (settled) return;
            settled = true;
            v.removeEventListener("seeked", finish);
            resolve();
          };
          v.addEventListener("seeked", finish, { once: true });
          setTimeout(finish, 500);
          try { v.currentTime = target; } catch { finish(); }
        });
      }
      ctx.drawImage(v, 0, 0, w, h);
      const sample = new VideoSample(ctx.canvas, { timestamp: target });
      try { await consume(sample, i); } finally { sample.close(); }
    }
  } finally {
    try { v.pause(); v.removeAttribute("src"); v.load(); } catch { /* ignore */ }
    URL.revokeObjectURL(url);
  }
}

// Keep a single decoder alive for a run of adjacent output frames. The
// browser's <video> seek API otherwise repeatedly decodes the same GOP.
async function decodeRun(duration: number, blob: Blob, times: number[], size: number,
  consume: (sample: VideoSample, index: number) => Promise<void> | void,
  pool?: Map<Blob, OpenedVideo>) {
  let opened = pool?.get(blob);
  const owned = !opened;
  if (!opened) {
    try {
      opened = await openVideoForDecode(blob);
      if (pool) pool.set(blob, opened);
    } catch {
      await decodeRunWithVideoElement(duration, blob, times, size, consume);
      return;
    }
  }
  const { track, sink, minSide } = opened;
  try {
    let effectiveDur = duration;
    try {
      const actualDur = await track.computeDuration();
      if (Number.isFinite(actualDur) && actualDur > 0.1) {
        effectiveDur = Number.isFinite(duration) ? Math.min(duration, actualDur) : actualDur;
      }
    } catch { /* fallback to caller duration */ }
    const last = Math.max(0, effectiveDur - 0.08);
    const targets = times.map(t => Math.max(0, Math.min(t, last)));
    let i = 0;
    if (/Android/i.test(navigator.userAgent) && minSide > size * 1.25) {
      let painting = false;
      try {
        await decodeScaled(track, targets, size, async sample => {
          painting = true;
          await consume(sample,i++);
          painting = false;
        });
        return;
      } catch (e) {
        if (painting) throw e;
        // Continue from the next uncommitted frame on unsupported decoders.
        console.warn("Using compatible video decoder", e);
      }
    }
    try {
      for await (const frame of sink.samplesAtTimestamps(targets.slice(i))) {
        if (!frame) throw new Error("Video frame unavailable");
        try { await consume(frame, i++); } finally { frame.close(); }
      }
    } catch (e) {
      if (i === 0) {
        await decodeRunWithVideoElement(duration, blob, targets, size, consume);
        return;
      }
      throw e;
    }
    if (i !== times.length) throw new Error("Incomplete video run");
  } finally {
    if (owned && !pool) opened.input.dispose();
  }
}

function square(size: number) {
  const canvas = document.createElement("canvas");
  canvas.width = canvas.height = size;
  const ctx = canvas.getContext("2d", {alpha:false});
  if (!ctx) throw new Error("Canvas unavailable");
  return ctx;
}

export async function renderFastMp4(
  song: ComposedSong, size: number, fps: number, frames: Frame[],
  main: (ctx: Context, frame: VideoSample | HTMLCanvasElement, t: number, sv: SourceVideo, active?: TimelineEvent, shown?: TimelineEvent) => void,
  inset: (ctx: Context, image: HTMLCanvasElement, singing: boolean) => void,
  thumbnail: (ctx: Context, sample: VideoSample, size: number) => void,
  progress?: (pct: number, message: string) => void,
  savedClips?: () => VoiceClip[],
) {
  progress?.(3, "高速MP4の準備中…");
  await ensureAac(song.audioBuffer.sampleRate);
  const ctx = square(size);
  const output = new Output({format:new Mp4OutputFormat({fastStart:"in-memory"}), target:new BufferTarget()});
  const video = new CanvasSource(ctx.canvas, {codec:"avc",bitrate:size <= 480 ? 1100000 : size <= 720 ? 2200000 : 3500000,keyFrameInterval:2,latencyMode:"realtime"});
  const audio = new AudioBufferSource({codec:"aac",bitrate:192000});
  output.addVideoTrack(video, {frameRate:fps});
  output.addAudioTrack(audio);
  let reused = 0;
  await output.start();
  try {
    const encodeVideo = async () => {
      // Reopened projects may only have the saved local snippet.
      const snippets = new Map<string, Blob>();
      const inputPool = new Map<Blob, OpenedVideo>();
      const readSource = async (source: SourceVideo) => {
        if (source.file) return source.file;
        if (!source.objectUrl.startsWith("blob:")) throw new Error("Missing local video");
        const cached = snippets.get(source.objectUrl);
        if (cached) return cached;
        const blob = await (await fetch(source.objectUrl)).blob();
        snippets.set(source.objectUrl, blob);
        return blob;
      };
      const ranges = new Map<string, Range[]>();
      const checked = new Set<Blob>();
      // Split each forward run at source-time boundaries, not song-time boundaries.
      // A corrupt proxy must never make us repeat frames already sent to the encoder.
      const decode = async (source: SourceVideo, times: number[],
        consume: (sample: VideoSample, index: number) => Promise<void> | void, count = false) => {
        // A final in-flight trim may finish after encoding starts. Pick it up
        // at the next shot without blocking on the queue or changing past frames.
        if (savedClips) {
          const fresh = savedClips().filter(c => c.videoId === source.id && c.clipVideoBlob && !checked.has(c.clipVideoBlob));
          for (const c of fresh) checked.add(c.clipVideoBlob!);
          if (fresh.length) await inspectSnippets(fresh, fps, ranges);
        }
        const options = ranges.get(source.id) ?? [];
        const pick = (t: number) => options.find(r => t >= r.start && t < r.end && !r.failed);
        for (let pos = 0; pos < times.length;) {
          const range = pick(times[pos]);
          let end = pos + 1;
          while (end < times.length && pick(times[end]) === range) end++;
          const part = times.slice(pos, end);
          if (!range) {
            await decodeRun(source.durationSec, await readSource(source), part, size, (sample,i) => consume(sample,pos+i), inputPool);
            pos = end;
            continue;
          }
          let painting = false;
          try {
            await decodeRun(Infinity, range.blob, part.map(t => t-range.start), size, async sample => {
              painting = true;
              await consume(sample,pos++);
              if (count) reused++;
              painting = false;
            }, inputPool);
          } catch (error) {
            if (painting) throw error;
            range.failed = true;
          }
        }
      };
      // Repeated melody notes revisit the same tiny inset (possibly across multiple singing clips).
      // Group timestamps per video and decode in contiguous runs (<=0.6s gap) so distant scenes
      // in the same video don't decode minutes of unused 4K frames in between.
      const pipByVideo = new Map<string, { sv: SourceVideo; stamps: Set<number> }>();
      for (const f of frames) {
        if (!f.pip) continue;
        let entry = pipByVideo.get(f.pip.sv.id);
        if (!entry) {
          entry = { sv: f.pip.sv, stamps: new Set() };
          pipByVideo.set(f.pip.sv.id, entry);
        }
        entry.stamps.add(f.pip.t);
      }
      const totalPipStamps = Array.from(pipByVideo.values()).reduce((sum, e) => sum + e.stamps.size, 0);
      const cache = new Map<string, HTMLCanvasElement>();
      if (totalPipStamps > 512) throw new Error("Inset cache limit");
      // Cache short rhythmic chop frames (e.g. 16th-note otoMAD stutters) so
      // repeated hits on the same clip start draw in 0ms without re-decoding GOPs.
      const hitCache = new Map<string, HTMLCanvasElement>();
      const HIT_CACHE_LIMIT = 72;
      try {
        if (pipByVideo.size) {
          progress?.(5, "歌声に合わせる映像を準備中…");
          const side = Math.round(size * 0.27);
          for (const { sv: pipSv, stamps: stampSet } of pipByVideo.values()) {
            const stamps = [...stampSet].sort((a, b) => a - b);
            for (let rs = 0; rs < stamps.length;) {
              let re = rs + 1;
              while (re < stamps.length && stamps[re] - stamps[re - 1] <= 0.6) re++;
              const run = stamps.slice(rs, re);
              await decode(pipSv, run, (sample, i) => {
                const small = square(side);
                thumbnail(small, sample, side);
                cache.set(`${pipSv.id}:${run[i]}`, small.canvas);
              });
              rs = re;
            }
          }
        }
        const paintAndAdd = async (index: number, source: SourceVideo, sampleOrCanvas: VideoSample | HTMLCanvasElement) => {
          const frame = frames[index];
          main(ctx, sampleOrCanvas, index / fps, source, frame.mainEv, frame.shownEv);
          if (frame.pip !== undefined) {
            const image = cache.get(`${frame.pip.sv.id}:${frame.pip.t}`);
            if (!image) throw new Error("Missing inset");
            inset(ctx, image, frame.singing);
          }
          await video.add(index / fps, 1 / fps);
          if (index % fps === 0) progress?.(8 + Math.floor(90 * index / frames.length),
            `高速MP4を書き出し中（${index / fps}秒 / ${Math.round(song.durationSec)}秒）`);
        };
        for (let start = 0; start < frames.length;) {
          const source = frames[start].sv;
          let end = start + 1;
          while (end < frames.length && frames[end].sv === source &&
                 frames[end].targetSec >= frames[end-1].targetSec &&
                 frames[end].targetSec - frames[end-1].targetSec < 0.5) end++;
          const runLen = end - start;
          const isShortChop = runLen <= 8;
          const keys = isShortChop
            ? Array.from({ length: runLen }, (_, i) => `${source.id}:${Math.round(frames[start + i].targetSec * fps)}`)
            : null;
          if (keys && keys.every(k => hitCache.has(k))) {
            for (let i = 0; i < runLen; i++) {
              await paintAndAdd(start + i, source, hitCache.get(keys[i])!);
            }
            start = end;
            continue;
          }
          await decode(source, frames.slice(start,end).map(f=>f.targetSec), async (sample,i) => {
            const index = start+i;
            if (keys && hitCache.size < HIT_CACHE_LIMIT && !hitCache.has(keys[i])) {
              const scale = Math.min(1, size / Math.max(1, Math.min(sample.displayWidth, sample.displayHeight)));
              const cw = Math.max(1, Math.round(sample.displayWidth * scale));
              const ch = Math.max(1, Math.round(sample.displayHeight * scale));
              const snap = document.createElement("canvas");
              snap.width = cw;
              snap.height = ch;
              const sctx = snap.getContext("2d", { alpha: false });
              if (sctx) {
                sample.draw(sctx, 0, 0, cw, ch);
                hitCache.set(keys[i], snap);
              }
            }
            await paintAndAdd(index, source, sample);
          }, true);
          start=end;
        }
      } finally {
        for (const c of cache.values()) { c.width = 0; c.height = 0; }
        cache.clear();
        for (const c of hitCache.values()) { c.width = 0; c.height = 0; }
        hitCache.clear();
        for (const opened of inputPool.values()) opened.input.dispose();
        inputPool.clear();
      }
      video.close();
    };
    await Promise.all([encodeVideo(), audio.add(song.audioBuffer).then(()=>audio.close())]);
    progress?.(99,"MP4を仕上げ中…");
    await output.finalize();
    const bytes = output.target.buffer;
    if (!bytes?.byteLength) throw new Error("Empty MP4");
    progress?.(100,"完了！");
    return {
      url: URL.createObjectURL(new Blob([bytes], {type:"video/mp4"})),
      method: (registration ? "高速MP4（ソフトウェアAAC）" : "高速MP4（ブラウザAAC）") +
        (reused ? `・保存映像を${Math.round(100 * reused / frames.length)}%使用` : ""),
    };
  } catch (error) {
    await output.cancel().catch(()=>{});
    throw error;
  }
}

type Range = { start: number; end: number; blob: Blob; failed?: boolean };

async function inspectSnippets(clips: VoiceClip[], fps: number, ranges: Map<string, Range[]>) {
  for (const {clipVideoBlob: blob, clipVideoOffsetSec: start, videoId} of clips) {
    if (!blob?.size || start === undefined || !Number.isFinite(start)) continue;
    const input = new Input({formats:[MP4, WEBM], source:new BlobSource(blob)});
    try {
      const track = await input.getPrimaryVideoTrack();
      if (!track || Math.abs(await track.getFirstTimestamp()) > 0.001) continue;
      const stats = await track.computePacketStats();
      const duration = await track.computeDuration();
      // Skip legacy 12/15 fps copies when the full-rate original is available.
      if (!(stats.averagePacketRate >= fps - 0.5 && duration > 0 && Number.isFinite(duration))) continue;
      const list = ranges.get(videoId) ?? [];
      list.push({start, end:start + duration - 1/fps, blob});
      ranges.set(videoId, list);
    } catch {
      // Unreadable metadata leaves this range on the original.
    } finally { input.dispose(); }
  }
}

// Decode a contiguous interval once instead of seeking once per output frame.
export async function encodeSnippet(file: File, duration: number, start: number, span: number,
  size: number, fps: number) {
  const ctx = square(size);
  const output = new Output({format:new Mp4OutputFormat({fastStart:"in-memory"}), target:new BufferTarget()});
  const video = new CanvasSource(ctx.canvas, {codec:"avc",bitrate:size <= 360 ? 700000 : 1200000,keyFrameInterval:2,latencyMode:"quality"});
  output.addVideoTrack(video, {frameRate:fps});
  await output.start();
  try {
    const times = Array.from({length:Math.floor(span*fps)}, (_,i) => start+i/fps);
    await decodeRun(duration, file, times, size, async (frame,i) => {
      const scale = size / Math.min(frame.displayWidth, frame.displayHeight);
      const w = frame.displayWidth*scale, h = frame.displayHeight*scale;
      frame.draw(ctx, (size-w)/2, (size-h)*0.45, w, h);
      await video.add(i/fps,1/fps);
    });
    video.close();
    await output.finalize();
    const bytes = output.target.buffer;
    return bytes?.byteLength ? new Blob([bytes], {type:"video/mp4"}) : null;
  } catch (error) {
    await output.cancel().catch(()=>{});
    throw error;
  }
}
