// Read ISO BMFF headers/metadata and bounded AAC packet ranges from the File.
// Never fetch video bytes over the network or materialize the whole File.
// GPAC MP4Box.js is BSD-3-Clause: see public/licenses/MP4BOX.txt.
import { createFile, MP4BoxBuffer, type Sample, type Movie } from "mp4box";
import { readLocalVideoRange } from "../utils/readLocalVideoRange";

const MAX_MOVIE_SEC = 30 * 60;
const MOOV_LIMIT = 16 * 1024 * 1024;
const TOP_BOX_LIMIT = 4096;
const BATCH = 1024;
const PREROLL_SEC = .16;
const HEAD_PREFETCH_BYTES = 64 * 1024;
const TAIL_PREFETCH_BYTES = 512 * 1024;
// Store only exact compressed packets for overlapping candidate reads. The
// decoder and resampler both start at their original boundaries every time.
const PACKET_CACHE_BYTES = 3 * 1024 * 1024;
const PACKET_CACHE_ENTRIES = 8192;

class PacketCache {
  private readonly packets = new Map<Sample, Uint8Array>();
  private bytes = 0;
  get(sample: Sample) {
    const packet = this.packets.get(sample);
    if (packet) {
      this.packets.delete(sample);
      this.packets.set(sample, packet);
    }
    return packet;
  }
  put(sample: Sample, packet: Uint8Array) {
    // Concurrent reads of the same sample can race to populate the cache.
    if (this.get(sample)) return;
    while (this.packets.size >= PACKET_CACHE_ENTRIES || this.bytes + packet.length > PACKET_CACHE_BYTES) {
      const key = this.packets.keys().next().value;
      if (!key) return;
      this.bytes -= this.packets.get(key)!.length;
      this.packets.delete(key);
    }
    // Do not retain the (potentially interleaved) source read buffer.
    this.packets.set(sample, packet.slice());
    this.bytes += packet.length;
  }
}
const MP4_EXTENSION = /\.(?:mp4|m4v|mov|m4a|3gp|3gpp)$/i;
const defaultFtyp = Uint8Array.from([0,0,0,20,102,116,121,112,105,115,111,109,0,0,0,0,105,115,111,109]);

export class Mp4AudioUnsupported extends Error {}
/** Only thrown for a verified, bounded AAC-LC or standard 16-bit PCM file. */
export class VerifiedLegacyAudioFallback extends Mp4AudioUnsupported {}
type BoxInfo = { type: string; from: number; to: number; payload: number };
type Edit = { from: number; to: number; media: number };
export interface Mp4AudioReader {
  durationSec: number;
  sampleRate: number;
  read(from: number, to: number, options?: { reusePackets?: boolean }): Promise<Float32Array>;
}

async function topBox(file: File, from: number): Promise<BoxInfo> {
  const bytes = await readLocalVideoRange(file, from, Math.min(from + 16, file.size));
  if (bytes.byteLength < 8) throw new Mp4AudioUnsupported("動画コンテナの形式に対応していません。");
  const v = new DataView(bytes);
  const type = String.fromCharCode(...new Uint8Array(bytes, 4, 4));
  const size32 = v.getUint32(0);
  const header = size32 === 1 ? 16 : 8;
  if (bytes.byteLength < header) throw new Mp4AudioUnsupported("動画のヘッダーが途中で切れています。");
  const size = size32 === 1 ? Number(v.getBigUint64(8)) : size32 || file.size - from;
  if (!Number.isSafeInteger(size) || size < header || size > file.size - from)
    throw new Mp4AudioUnsupported("動画のヘッダーまたはサイズ情報が正しくありません。");
  return { type, from, payload: from + header, to: from + size };
}

function bufferForFtypAndMoov(ftyp: Uint8Array, moov: ArrayBuffer) {
  const header = new Uint8Array(ftyp.length + moov.byteLength);
  header.set(ftyp);
  header.set(new Uint8Array(moov), ftyp.length);
  return MP4BoxBuffer.fromArrayBuffer(header.buffer, 0);
}

/**
 * Give MP4Box a metadata-only view of the audio tracks. Phone MP4s can carry
 * video configurations or vendor/timed metadata which MP4Box cannot interpret;
 * extracting sound does not need them. Sample offsets still address the
 * original File, not this synthetic header.
 */
function audioIndex(buffer: ArrayBuffer) {
  const view = new DataView(buffer);
  const bytes = new Uint8Array(buffer);
  let boxes = 0;
  function children(begin: number, end: number) {
    const result: BoxInfo[] = [];
    for (let from = begin; from < end;) {
      if (end - from < 8 || ++boxes > 2000)
        throw new Mp4AudioUnsupported("MP4/MOV の索引が途中で切れているか複雑すぎます。");
      const type = String.fromCharCode(...bytes.subarray(from + 4, from + 8));
      const short = view.getUint32(from);
      const header = short === 1 ? 16 : 8;
      if (end - from < header) throw new Mp4AudioUnsupported("MP4/MOV の索引が途中で切れています。");
      const size = short === 1 ? Number(view.getBigUint64(from + 8)) : short || end - from;
      if (!Number.isSafeInteger(size) || size < header || size > end - from)
        throw new Mp4AudioUnsupported("MP4/MOV の索引の範囲が無効です。");
      result.push({type, from, payload: from + header, to: from + size});
      from += size;
    }
    return result;
  }

  const [root] = children(0, bytes.length);
  if (root?.type !== "moov" || root.to !== bytes.length)
    throw new Mp4AudioUnsupported("MP4/MOV の動画索引を読み取れません。");
  const movie = children(root.payload, root.to);
  const headers = movie.filter(b => b.type === "mvhd");
  const tracks = movie.filter(b => b.type === "trak");
  if (movie.some(b => b.type === "mvex"))
    throw new Mp4AudioUnsupported("分割型 MP4 の音声は取り込めません。端末で「通常の MP4（AAC 音声）」として書き出し直してください。");
  if (headers.length !== 1 || tracks.length > 16)
    throw new Mp4AudioUnsupported("MP4/MOV の動画索引に対応していません。");
  let video = false;
  const selected = [headers[0]];
  for (const track of tracks) {
    const media = children(track.payload, track.to).filter(b => b.type === "mdia");
    if (media.length !== 1) throw new Mp4AudioUnsupported("MP4/MOV のトラック情報を確認できません。");
    const handlers = children(media[0].payload, media[0].to).filter(b => b.type === "hdlr");
    if (handlers.length !== 1 || handlers[0].to - handlers[0].payload < 12)
      throw new Mp4AudioUnsupported("MP4/MOV のトラック種別を確認できません。");
    const handler = String.fromCharCode(...bytes.subarray(handlers[0].payload + 8, handlers[0].payload + 12));
    if (handler === "vide") video = true;
    if (handler === "soun") selected.push(track);
  }
  if (!video) throw new Error("動画トラックが見つかりません。");
  if (selected.length === 1) throw new Error("動画に音声トラックがありません。");
  const reduced = new Uint8Array(8 + selected.reduce((n, b) => n + b.to - b.from, 0));
  new DataView(reduced.buffer).setUint32(0, reduced.length);
  reduced.set(bytes.subarray(4, 8), 4);
  let at = 8;
  for (const box of selected) {
    reduced.set(bytes.subarray(box.from, box.to), at);
    at += box.to - box.from;
  }
  return reduced.buffer;
}

/** Bound MP4Box's expansion of compact sample tables before invoking it.
 * These containers begin immediately after their header (not FullBoxes). */
function preflightIndex(buffer: ArrayBuffer) {
  const view = new DataView(buffer);
  let tracks = 0, totalSamples = 0, tables = 0;
  function scan(begin: number, end: number, depth: number) {
    for (let from = begin; from < end;) {
      if (from + 8 > end || ++tables > 2000) throw new Mp4AudioUnsupported("動画の索引を読み込めません。");
      const type = String.fromCharCode(...new Uint8Array(buffer, from + 4, 4));
      const short = view.getUint32(from);
      const header = short === 1 ? 16 : 8;
      if (from + header > end) throw new Mp4AudioUnsupported("動画の索引が途中で切れています。");
      const size = short === 1 ? Number(view.getBigUint64(from + 8)) : short || end - from;
      const at = from + header;
      if (!Number.isSafeInteger(size) || size < header || from + size > end) throw new Mp4AudioUnsupported("動画の索引の範囲が無効です。");
      if ((type === "stsz" || type === "stz2") && depth === 5) {
        if (at + 12 > from + size) throw new Mp4AudioUnsupported("音声・映像のサンプル表が途中で切れています。");
        // FullBox flags + sample_size/field_size + sample_count.
        const count = view.getUint32(at + 8);
        const width = type === "stsz" ? view.getUint32(at + 4) ? 0 : 32 : view.getUint8(at + 7);
        totalSamples += count;
        if (![0,4,8,16,32].includes(width) || Math.ceil(width * count / 8) > from + size - at - 12 ||
            count > 350000 || totalSamples > 400000)
          throw new Mp4AudioUnsupported("音声・映像のサンプル表が大きすぎるか無効です。");
      }
      if (type === ["moov","trak","mdia","minf","stbl"][depth]) {
        if (type === "trak" && ++tracks > 16) throw new Mp4AudioUnsupported("動画のトラックが多すぎます。");
        scan(at, from + size, depth + 1);
      }
      if (type === "mvex" && depth === 1) throw new Mp4AudioUnsupported("分割型 MP4 の音声は取り込めません。端末で「通常の MP4（AAC 音声）」として書き出し直してください。");
      from += size;
    }
  }
  scan(0, buffer.byteLength, 0);
}

function readMovie(header: MP4BoxBuffer) {
  const iso = createFile(false);
  let movie: Movie | undefined;
  let error = "";
  iso.onError = (_, e) => { error = e; };
  iso.onReady = m => { movie = m; };
  try { iso.appendBuffer(header); }
  catch { throw new Mp4AudioUnsupported("MP4/MOV の音声情報を読み取れません。"); }
  if (error || !movie || movie.isFragmented) throw new Mp4AudioUnsupported("MP4/MOV の音声トラックの索引を読み取れません。端末で再生できる場合は AAC-LC 音声付きの MP4 として書き出し直してください。");
  return { movie, iso };
}

function metadataRate(rate: number) {
  return Number.isInteger(rate) && rate >= 8000 && rate <= 96000;
}

export async function openMp4Audio(file: File, prefetchedHead?: ArrayBuffer): Promise<Mp4AudioReader> {
  if (!MP4_EXTENSION.test(file.name) && !/\/(?:mp4|quicktime|3gpp)(?:;|$)/i.test(file.type))
    throw new Mp4AudioUnsupported("この動画形式は安全に分割処理できません。AAC 音声の MP4/MOV に変換してからお試しください。");
  let ftyp = defaultFtyp;
  let moov: BoxInfo | undefined;
  let moovRaw: ArrayBuffer | undefined;
  const mdats: BoxInfo[] = [];

  // Reuse the 64KB head already read during fingerprinting to save one full Android SAF seek.
  const headLen = Math.min(file.size, HEAD_PREFETCH_BYTES);
  const headBuf = prefetchedHead && prefetchedHead.byteLength >= headLen
    ? prefetchedHead
    : await readLocalVideoRange(file, 0, headLen);
  let tailStart = file.size;
  let tailBuf: ArrayBuffer | undefined;

  const readTopBox = async (from: number): Promise<BoxInfo> => {
    const need = Math.min(16, file.size - from);
    let bytes: ArrayBuffer;
    if (from + need <= headLen) {
      bytes = headBuf.slice(from, from + need);
    } else if (tailBuf && from >= tailStart && from + need <= file.size) {
      bytes = tailBuf.slice(from - tailStart, from - tailStart + need);
    } else if (file.size - from <= TAIL_PREFETCH_BYTES && !tailBuf) {
      // One tail prefetch captures the remaining boxes AND moov in a single SAF read.
      tailStart = from;
      tailBuf = await readLocalVideoRange(file, tailStart, file.size);
      bytes = tailBuf.slice(0, need);
    } else {
      return topBox(file, from);
    }
    if (bytes.byteLength < 8) throw new Mp4AudioUnsupported("動画コンテナの形式に対応していません。");
    const v = new DataView(bytes);
    const type = String.fromCharCode(...new Uint8Array(bytes, 4, 4));
    const size32 = v.getUint32(0);
    const header = size32 === 1 ? 16 : 8;
    if (bytes.byteLength < header) throw new Mp4AudioUnsupported("動画のヘッダーが途中で切れています。");
    const size = size32 === 1 ? Number(v.getBigUint64(8)) : size32 || file.size - from;
    if (!Number.isSafeInteger(size) || size < header || size > file.size - from)
      throw new Mp4AudioUnsupported("動画のヘッダーまたはサイズ情報が正しくありません。");
    return { type, from, payload: from + header, to: from + size };
  };

  for (let from = 0, boxes = 0; from < file.size;) {
    if (++boxes > TOP_BOX_LIMIT) throw new Mp4AudioUnsupported("動画の箱構造が複雑すぎます。");
    const box = await readTopBox(from);
    if (boxes === 1 && !["ftyp", "moov", "wide", "free", "skip", "mdat"].includes(box.type))
      throw new Mp4AudioUnsupported("動画の形式が非対応です。");
    if (box.type === "moof") throw new Mp4AudioUnsupported("分割型 MP4 の音声は取り込めません。端末で「通常の MP4（AAC 音声）」として書き出し直してください。");
    if (box.type === "ftyp" && box.to - box.from <= 65536) {
      ftyp = box.to <= headLen
        ? new Uint8Array(headBuf.slice(box.from, box.to))
        : new Uint8Array(await readLocalVideoRange(file, box.from, box.to));
    }
    if (box.type === "moov") {
      if (moov || box.to - box.from > MOOV_LIMIT) throw new Mp4AudioUnsupported("動画の索引が大きすぎるか重複しています。");
      moov = box;
      if (box.to <= headLen) moovRaw = headBuf.slice(box.from, box.to);
      else if (tailBuf && box.from >= tailStart) moovRaw = tailBuf.slice(box.from - tailStart, box.to - tailStart);
    }
    if (box.type === "mdat") mdats.push(box);
    from = box.to;
  }
  if (!moov || !mdats.length) throw new Mp4AudioUnsupported("MP4/MOV の音声の位置を取得できません。");
  const moovBytes = audioIndex(moovRaw ?? await readLocalVideoRange(file, moov.from, moov.to));
  preflightIndex(moovBytes);
  const { movie, iso } = readMovie(bufferForFtypAndMoov(ftyp, moovBytes));
  const durationSec = movie.duration / movie.timescale;
  if (!Number.isFinite(durationSec) || durationSec <= 0) throw new Mp4AudioUnsupported("動画の長さを取得できません。");
  if (durationSec > MAX_MOVIE_SEC) throw new Error("30分を超える動画は、一部だけ処理せずスキップしました。30分以内に分けて取り込んでください。");
  // Match the normal browser path's first audio track. Don't silently switch to
  // another recording/language in an MP4 with alternate audio tracks.
  const audioTracks = movie.tracks.filter(t => iso.getTrackById(t.id).mdia.hdlr.handler === "soun");
  const track = audioTracks[0];
  if (!track) throw new Error("動画に音声トラックがありません。");
  const pcm16 = track.codec === "sowt" || track.codec === "twos";
  if (track.codec !== "mp4a.40.2" && !pcm16)
    throw new Mp4AudioUnsupported("この音声形式は安全に処理できません。AAC-LC を含む MP4/MOV へ変換してください。");
  const samples = iso.getTrackSamplesInfo(track.id);
  if (!samples?.length || samples.length > 300000)
    throw new Mp4AudioUnsupported("音声の索引が見つからないか、大きすぎます。");
  const first = samples[0];
  let rate = track.audio?.sample_rate ?? 0;
  let channels = track.audio?.channel_count ?? 0;
  if (pcm16) {
    // mp4box exposes QuickTime's version-0 PCM entry as a generic sample
    // entry. Validate the fixed fields rather than inferring the track codec.
    const data = (first.description as unknown as { data?: Uint8Array }).data;
    if (!(data instanceof Uint8Array) || data.length < 20)
      throw new Mp4AudioUnsupported("MOV の PCM 音声情報に対応していません。");
    const view = new DataView(data.buffer, data.byteOffset, data.byteLength);
    if (view.getUint16(0) !== 0 || view.getUint16(10) !== 16)
      throw new Mp4AudioUnsupported("16 ビット PCM の標準的な MOV のみに対応しています。");
    channels = view.getUint16(8);
    rate = view.getUint32(16) / 65536;
  }
  if (!metadataRate(rate) || !Number.isInteger(channels) || channels < 1 || channels > 8)
    throw new Mp4AudioUnsupported("音声のサンプルレートまたはチャンネル数を確認できません。");
  const entry = first.description as unknown as {
    esds?: { esd?: { findDescriptor(tag: number): { findDescriptor(n: number): { data?: Uint8Array } | undefined } | undefined } };
    wave?: { esds?: { esd?: { findDescriptor(tag: number): { findDescriptor(n: number): { data?: Uint8Array } | undefined } | undefined } } };
  };
  const asc = (entry.esds ?? entry.wave?.esds)?.esd?.findDescriptor(4)?.findDescriptor(5)?.data;
  const scale = track.timescale;
  if (!Number.isSafeInteger(scale) || scale < 1) throw new Mp4AudioUnsupported("音声の時刻情報が無効です。");
  let lastCts = -Infinity;
  let pcmFrames = 0;
  for (const s of samples) {
    if (!Number.isSafeInteger(s.cts) || s.cts <= lastCts || s.timescale !== scale || s.description_index !== first.description_index ||
        !Number.isSafeInteger(s.duration) || s.duration <= 0 || s.duration / scale > .25 ||
        !Number.isSafeInteger(s.size) || s.size < 1 || s.size > 262144 ||
        !Number.isSafeInteger(s.offset) || !mdats.some(b => s.offset >= b.payload && s.offset + s.size <= b.to))
      throw new Mp4AudioUnsupported("音声の位置、時刻、または形式の変更に対応していません。");
    if (pcm16) {
      const frames = s.size / (channels * 2);
      if (!Number.isSafeInteger(frames) || frames * scale !== s.duration * rate) {
        throw new Mp4AudioUnsupported("MOV の PCM 音声のビット深度または尺を確認できません。");
      }
      pcmFrames += frames;
    }
    lastCts = s.cts;
  }
  const edits: Edit[] = [];
  if (track.edits?.length) {
    if (track.edits.length > 64) throw new Mp4AudioUnsupported("編集点の多い MP4/MOV は音声のみの読み込みに対応していません。");
    let pos = 0;
    for (const e of track.edits) {
      const len = e.segment_duration / movie.timescale;
      if (!(len >= 0) || !Number.isFinite(len) || e.media_rate_integer !== 1 || e.media_rate_fraction !== 0 ||
          !Number.isSafeInteger(e.media_time) || e.media_time < -1)
        throw new Mp4AudioUnsupported("変速や停止を含む MP4/MOV は音声のみの読み込みに対応していません。");
      // ISO BMFF edit lists preserve AAC encoder priming and any real silent
      // lead-in on the VIDEO timeline. -1 is an intentional empty edit.
      if (len && e.media_time >= 0) edits.push({ from: pos, to: pos + len, media: e.media_time / scale });
      pos += len;
    }
  } else {
    const end = (samples.at(-1)!.cts + samples.at(-1)!.duration) / scale;
    edits.push({from: 0, to: Math.min(durationSec, end), media: 0});
  }
  if (!edits.length) throw new Error("元動画の再生範囲に音声がありません。");
  if (!pcm16 && (!(asc instanceof Uint8Array) || asc.length < 2 || asc.length > 64))
    throw new Mp4AudioUnsupported("AAC 音声の設定を読み取れません。");
  const cfg: AudioDecoderConfig = { codec: track.codec, sampleRate: rate, numberOfChannels: channels, description: asc ? new Uint8Array(asc) : undefined };
  let stagedAvailable = false;
  if (!pcm16 && typeof AudioDecoder !== "undefined" && typeof AudioDecoder.isConfigSupported === "function") {
    try { stagedAvailable = (await AudioDecoder.isConfigSupported(cfg)).supported === true; }
    catch { /* Browser rejected this config. Allow only the verified, bounded fallback below. */ }
  }
  // For normal-sized phone clips (<= 64MB, <= 120s), a single native decodeAudioData
  // read avoids dozens of Android SAF ContentProvider seeks (230ms each).
  if (file.size <= 64 * 1024 * 1024 && durationSec <= 120 && channels <= 2 && audioTracks.length === 1) {
    throw new VerifiedLegacyAudioFallback("通常サイズの動画を単一読み込みで高速デコードします。");
  }
  if (!stagedAvailable) {
    // Conservatively budget WebAudio's output at 96kHz plus mono-working
    // buffers; take BOTH container length and unedited coded audio into account.
    const codedSec = (samples.at(-1)!.cts + samples.at(-1)!.duration - Math.min(0, first.cts)) / scale;
    const length = Math.max(durationSec, codedSec, (pcm16 ? pcmFrames : samples.length * 2048) / rate);
    const floatBytes = Math.ceil(length * (96_000 * (channels + 2) + 64_000) * 4);
    if (file.size <= 12 * 1024 * 1024 && channels <= 2 && audioTracks.length === 1 &&
        (pcm16 || ((asc![0] >> 3) === 2 && ((asc![1] >> 3) & 15) === channels)) && Number.isFinite(length) && length > 0 &&
        length <= 20 && floatBytes <= 36 * 1024 * 1024) {
      throw new VerifiedLegacyAudioFallback("検証済みの小容量動画を互換方式で読み込みます。");
    }
    throw new Mp4AudioUnsupported("この音声は分割読み込みに対応せず、動画は互換方式の容量・長さの上限を超えています。Chrome で開くか、AAC-LC の MP4 に変換・分割してください。");
  }
  let packetCache: PacketCache | undefined;
  return {
    durationSec, sampleRate: rate,
    async read(from, to, options) {
      if (!Number.isFinite(from) || !Number.isFinite(to) || from < 0 || to > durationSec || to <= from || to - from > 65)
        throw new Error("音声の読み込み範囲が無効です。");
      const output = new Float32Array(Math.round(to * rate) - Math.round(from * rate));
      const cache = options?.reusePackets ? (packetCache ??= new PacketCache()) : undefined;
      for (const e of edits) {
        const begin = Math.max(from, e.from);
        const end = Math.min(to, e.to);
        if (end > begin)
          await decodeRange(file, samples, scale, cfg, output, from, begin, end, e, cache);
      }
      return output;
    },
  };
}

function firstPacket(samples: Sample[], start: number) {
  let lo = 0, hi = samples.length;
  while (lo < hi) {
    const i = (lo + hi) >>> 1, s = samples[i];
    if (s.cts + s.duration <= start) lo = i + 1;
    else hi = i;
  }
  return lo;
}

async function readPackets(file: File, group: Sample[], cache?: PacketCache) {
  // Merge interleaved AAC packets into bounded 4MB sequential reads.
  // Phone 4K MP4s place 50-300KB video frames between adjacent 300B AAC packets;
  // tiny 4KB coalescing causes ~1,000 separate SAF/ContentProvider IPC reads per video on Android.
  const ranges: {from: number; to: number; indices: number[]}[] = [];
  const packets: Uint8Array[] = new Array(group.length);
  for (const [i, s] of group.entries()) {
    const cached = cache?.get(s);
    if (cached) {
      packets[i] = cached;
      continue;
    }
    const last = ranges.at(-1);
    if (last && s.offset >= last.to && s.offset - last.to <= 2 * 1024 * 1024 && s.offset + s.size - last.from <= 16 * 1024 * 1024) {
      last.to = s.offset + s.size;
      last.indices.push(i);
    } else ranges.push({ from: s.offset, to: s.offset + s.size, indices: [i] });
  }
  // Read up to 3 chunks concurrently to hide Android SAF ~200ms per-read latency.
  let cursor = 0;
  const worker = async () => {
    while (cursor < ranges.length) {
      const r = ranges[cursor++];
      const bytes = await readLocalVideoRange(file, r.from, r.to);
      for (const i of r.indices) {
        const sample = group[i];
        // Copy out only the tiny AAC packet so the interleaved video bytes are freed immediately.
        packets[i] = new Uint8Array(bytes, sample.offset - r.from, sample.size).slice();
      }
    }
  };
  await Promise.all(Array.from({ length: Math.min(3, ranges.length) }, worker));
  // Update the LRU in timeline order after all reads succeed.
  if (cache) for (const { indices } of ranges) for (const i of indices) cache.put(group[i], packets[i]);
  return packets;
}

async function decodeRange(file: File, samples: Sample[], scale: number, cfg: AudioDecoderConfig,
  target: Float32Array, from: number, begin: number, end: number, edit: Edit, cache?: PacketCache) {
  const rate = cfg.sampleRate;
  const mediaFrom = edit.media + begin - edit.from;
  const mediaTo = edit.media + end - edit.from;
  const fromSample = Math.round(from * rate);
  const min = Math.round(begin * rate);
  const max = Math.round(end * rate);
  // Warm the AAC decoder before entering this span, but drop the preroll from
  // output. No encoder priming or padded silence can shift a source timestamp.
  const first = firstPacket(samples, (mediaFrom - PREROLL_SEC) * scale);
  let i = first;
  let error: unknown;
  let scratch = new Float32Array(2048);
  let packets = 0, decoded = 0;
  const decoder = new AudioDecoder({
    error: e => { error ??= e; },
    output: data => {
      try {
        if (data.sampleRate !== rate || data.numberOfChannels !== cfg.numberOfChannels) throw new Error("AAC のサンプルレートやチャンネル数が途中で変わっています。");
        const head = Math.round(data.timestamp * rate / 1e6 + (edit.from - edit.media) * rate);
        const a = Math.max(0, min - head), b = Math.min(data.numberOfFrames, max - head);
        if (b <= a) return;
        if (b - a > scratch.length) scratch = new Float32Array(b - a);
        for (let c = 0; c < data.numberOfChannels; c++) {
          // Copy only the intersection with this window. Closing immediately
          // keeps browser decoder buffers off the heap during model inference.
          data.copyTo(scratch, { format:"f32-planar", planeIndex:c, frameOffset:a, frameCount:b-a });
          for (let f = a; f < b; f++) target[head + f - fromSample] += scratch[f-a] / data.numberOfChannels;
        }
        decoded += b - a;
      } catch (e) { error ??= e; } finally { data.close(); }
    },
  });
  try {
    decoder.configure(cfg);
    while (i < samples.length && samples[i].cts < mediaTo * scale) {
      const group: Sample[] = [];
      while (group.length < BATCH && i < samples.length && samples[i].cts < mediaTo * scale) group.push(samples[i++]);
      const blobs = await readPackets(file, group, cache);
      for (const [j,s] of group.entries()) {
        if (error) throw error;
        decoder.decode(new EncodedAudioChunk({ type:"key", data:blobs[j], timestamp:Math.round(s.cts / scale * 1e6),
          duration:Math.round(s.duration / scale * 1e6) }));
        packets++;
        if (decoder.decodeQueueSize > 32) {
          await new Promise<void>(resolve => {
            const done = () => { clearTimeout(timer); decoder.ondequeue = null; resolve(); };
            const timer = setTimeout(done, 40);
            decoder.ondequeue = done;
          });
        }
      }
      if (error) throw error;
    }
    if (packets > 0) await decoder.flush();
    if (error) throw error;
    if (packets > 2 && !decoded) throw new Error("AAC の音声サンプルを復元できませんでした。");
  } finally { if (decoder.state !== "closed") decoder.close(); }
}
