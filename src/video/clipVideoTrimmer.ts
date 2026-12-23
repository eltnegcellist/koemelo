/**
 * スマホ版専用：元動画全体はコピーせず、赤ちゃんの声が抽出された前後2.4〜3.2秒だけの
 * 正方形軽量動画断片（高速モード: 360×360 / 24fps・通常: 540×540 / 24fps）を切り出して IndexedDB に永続保存する。
 *
 * 1. WebCodecs (VideoEncoder + mp4-muxer) が使える端末（Android Chrome等）では、
 *    フレーム単位で書き出す。
 * 2. WebCodecs 非対応端末（旧iOS Safari等）では MediaRecorder へ自動フォールバック。
 * 3. バックグラウンドで1本ずつ処理し、曲・MV作成中は自動で一時停止するため体感速度を落とさず動画を永続化できる。
 */
import { ArrayBufferTarget, Muxer } from "mp4-muxer";
import type { VoiceClip } from "../types";

function pickRecorderMimeType(): string {
  if (typeof MediaRecorder === "undefined") return "";
  const candidates = [
    "video/mp4;codecs=avc1.42E01E",
    "video/mp4",
    "video/webm;codecs=vp8",
    "video/webm",
  ];
  for (const m of candidates) {
    try {
      if (MediaRecorder.isTypeSupported(m)) return m;
    } catch {
      // ignore
    }
  }
  return "";
}

function loadVideoForTrim(url: string): Promise<HTMLVideoElement> {
  return new Promise((resolve, reject) => {
    const v = document.createElement("video");
    v.muted = true;
    v.playsInline = true;
    v.setAttribute("playsinline", "");
    v.setAttribute("webkit-playsinline", "");
    v.preload = "auto";
    let done = false;
    const ok = () => {
      if (done) return;
      done = true;
      resolve(v);
    };
    const err = () => {
      if (done) return;
      done = true;
      reject(new Error("動画の読み込みに失敗しました"));
    };
    v.onloadeddata = ok;
    v.oncanplay = ok;
    v.onerror = err;
    v.src = url;
    v.load();
  });
}

function releaseTrimVideo(v: HTMLVideoElement | null | undefined) {
  if (!v) return;
  try {
    v.pause();
    v.removeAttribute("src");
    v.load();
  } catch {
    // ignore
  }
}

function seekTo(v: HTMLVideoElement, sec: number): Promise<void> {
  return new Promise((resolve) => {
    const clamped = Math.max(0, Math.min(sec, Math.max(0, (v.duration || 10) - 0.05)));
    if (Math.abs(v.currentTime - clamped) < 0.03 && v.readyState >= 2) {
      resolve();
      return;
    }
    let done = false;
    const finish = () => {
      if (done) return;
      done = true;
      v.removeEventListener("seeked", finish);
      resolve();
    };
    v.addEventListener("seeked", finish, { once: true });
    setTimeout(finish, 450);
    try {
      v.currentTime = clamped;
    } catch {
      finish();
    }
  });
}

function drawCropFrame(ctx: CanvasRenderingContext2D, video: HTMLVideoElement, size: number) {
  if (video.readyState < 2 || !video.videoWidth || !video.videoHeight) return;
  const vw = video.videoWidth;
  const vh = video.videoHeight;
  const side = Math.min(vw, vh);
  const sx = (vw - side) / 2;
  const sy = vh > vw ? (vh - side) * 0.45 : (vh - side) / 2;
  ctx.drawImage(video, sx, sy, side, side, 0, 0, size, size);
}

async function canUseFastVideoEncoder(size: number, fps: number): Promise<string | null> {
  if (typeof VideoEncoder === "undefined" || typeof VideoFrame === "undefined") return null;
  for (const codec of ["avc1.42001f", "avc1.420028", "avc1.4d0028"]) {
    try {
      const sup = await VideoEncoder.isConfigSupported({
        codec,
        width: size,
        height: size,
        bitrate: size <= 360 ? 700_000 : 1_200_000,
        framerate: fps,
      });
      if (sup.supported) return codec;
    } catch {
      // try next
    }
  }
  return null;
}

async function trimOneWithWebCodecs(
  video: HTMLVideoElement,
  canvas: HTMLCanvasElement,
  ctx: CanvasRenderingContext2D,
  size: number,
  fps: number,
  codec: string,
  cutStart: number,
  cutDur: number
): Promise<Blob | null> {
  const totalFrames = Math.max(6, Math.round(cutDur * fps));
  const target = new ArrayBufferTarget();
  const muxer = new Muxer({
    target,
    video: { codec: "avc", width: size, height: size },
    fastStart: "in-memory",
  });
  let encodeErr: unknown = null;
  const encoder = new VideoEncoder({
    output: (chunk, meta) => muxer.addVideoChunk(chunk, meta),
    error: (e) => {
      encodeErr = e;
    },
  });
  encoder.configure({
    codec,
    width: size,
    height: size,
    bitrate: size <= 360 ? 700_000 : 1_200_000,
    framerate: fps,
  });

  try {
    for (let f = 0; f < totalFrames; f++) {
      if (encodeErr) throw encodeErr;
      await seekTo(video, cutStart + f / fps);
      drawCropFrame(ctx, video, size);
      const vf = new VideoFrame(canvas, {
        timestamp: Math.round((f / fps) * 1_000_000),
        duration: Math.round((1 / fps) * 1_000_000),
      });
      encoder.encode(vf, { keyFrame: f === 0 || f % (fps * 2) === 0 });
      vf.close();
      while (encoder.encodeQueueSize > 3) {
        await new Promise((r) => setTimeout(r, 8));
      }
      if (f % 8 === 0) await new Promise((r) => setTimeout(r, 0));
    }
    await encoder.flush();
    muxer.finalize();
    const blob = new Blob([target.buffer], { type: "video/mp4" });
    return blob.size > 1024 ? blob : null;
  } catch {
    return null;
  } finally {
    if (encoder.state !== "closed") encoder.close();
  }
}

async function trimOneWithMediaRecorder(
  video: HTMLVideoElement,
  canvas: HTMLCanvasElement,
  ctx: CanvasRenderingContext2D,
  size: number,
  fps: number,
  cutStart: number,
  cutDur: number
): Promise<Blob | null> {
  if (typeof MediaRecorder === "undefined" || typeof canvas.captureStream !== "function") return null;
  const mimeType = pickRecorderMimeType();
  try {
    await seekTo(video, cutStart);
    const stream = canvas.captureStream(fps);
    const recOpts: MediaRecorderOptions = { videoBitsPerSecond: size <= 360 ? 700_000 : 1_200_000 };
    if (mimeType) recOpts.mimeType = mimeType;
    const recorder = new MediaRecorder(stream, recOpts);
    const chunks: Blob[] = [];
    recorder.ondataavailable = (ev) => {
      if (ev.data && ev.data.size > 0) chunks.push(ev.data);
    };
    const donePromise = new Promise<Blob>((resolve, reject) => {
      recorder.onstop = () => resolve(new Blob(chunks, { type: mimeType || "video/mp4" }));
      recorder.onerror = () => reject(new Error("録画エラー"));
    });

    drawCropFrame(ctx, video, size);
    recorder.start();
    await video.play().catch(() => {});

    const startedAt = performance.now();
    await new Promise<void>((resolve) => {
      let rafId = 0;
      const tick = () => {
        drawCropFrame(ctx, video, size);
        const elapsed = (performance.now() - startedAt) / 1000;
        if (elapsed >= cutDur || video.currentTime >= cutStart + cutDur || video.ended) {
          cancelAnimationFrame(rafId);
          resolve();
          return;
        }
        rafId = requestAnimationFrame(tick);
      };
      rafId = requestAnimationFrame(tick);
    });

    video.pause();
    if (recorder.state !== "inactive") recorder.stop();
    stream.getTracks().forEach((t) => t.stop());

    const blob = await donePromise;
    return blob.size > 1024 ? blob : null;
  } catch {
    video.pause();
    return null;
  }
}

/**
 * 1本の動画から抽出された複数クリップについて、声の前後2.4〜3.2秒の軽量動画断片を順番に切り出す。
 * waitIfPaused を渡すと、曲・MV作成中は自動で一時停止しつつ裏で永続保存できる！
 */
export async function trimClipVideosForMobile(
  videoObjectUrl: string,
  clips: VoiceClip[],
  onProgress?: (msg: string) => void,
  opts: {
    fastMode?: boolean;
    sourceFile?: File;
    waitIfPaused?: () => Promise<void>;
    onClipReady?: (updated: VoiceClip) => Promise<void> | void;
  } = {}
): Promise<VoiceClip[]> {
  if (!clips.length) return clips;
  const fast = Boolean(opts.fastMode);
  const SIZE = fast ? 480 : 540;
  const FPS = fast ? 15 : 24;
  const canvas = document.createElement("canvas");
  canvas.width = SIZE;
  canvas.height = SIZE;
  const ctx = canvas.getContext("2d");
  if (!ctx) return clips;

  const fastCodec = await canUseFastVideoEncoder(SIZE, FPS);
  if (!fastCodec && (typeof MediaRecorder === "undefined" || typeof canvas.captureStream !== "function")) {
    return clips;
  }

  let video: HTMLVideoElement;
  try {
    video = await loadVideoForTrim(videoObjectUrl);
  } catch {
    return clips;
  }

  const durTotal = Number.isFinite(video.duration) && video.duration > 0 ? video.duration : 10;
  const out: VoiceClip[] = [];

  try {
    for (let i = 0; i < clips.length; i++) {
      if (opts.waitIfPaused) await opts.waitIfPaused();
      const c = clips[i];
      onProgress?.(`声の動画断片を裏で永続保存中... (${i + 1}/${clips.length})`);
      const voiceStart = c.startSec + c.trimOffsetSec;
      const cutStart = Math.max(0, voiceStart - 0.4);
      const maxDur = fast ? 2.6 : 3.2;
      const cutDur = Math.min(maxDur, Math.max(1.8, c.durationSec + 1.1), Math.max(0.8, durTotal - cutStart));

      let blob: Blob | null = null;
      if (fastCodec && opts.sourceFile && typeof VideoDecoder !== "undefined") {
        try {
          const { encodeSnippet } = await import("./fastMp4");
          // Include the post-voice hold so repeated short shots fit in the proxy.
          const span = Math.min(3.2, c.durationSec + 1.85, durTotal - cutStart);
          if (span >= 0.8) blob = await encodeSnippet(opts.sourceFile, durTotal, cutStart, span, SIZE, FPS);
        } catch {
          // Unsupported tracks retain the original browser seek/record path.
        }
      }
      if (!blob && fastCodec) {
        blob = await trimOneWithWebCodecs(video, canvas, ctx, SIZE, FPS, fastCodec, cutStart, cutDur);
      }
      if (!blob) {
        blob = await trimOneWithMediaRecorder(video, canvas, ctx, SIZE, FPS, cutStart, cutDur);
      }

      if (blob) {
        const updated: VoiceClip = {
          ...c,
          clipVideoBlob: blob,
          clipVideoUrl: URL.createObjectURL(blob),
          clipVideoOffsetSec: Number(cutStart.toFixed(3)),
        };
        out.push(updated);
        if (opts.onClipReady) await opts.onClipReady(updated);
      } else {
        out.push(c);
      }
    }
  } finally {
    releaseTrimVideo(video);
  }

  return out;
}
