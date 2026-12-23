import { readLocalVideoRange } from "../utils/readLocalVideoRange";
// This small preflight is deliberately not a general WebM demuxer. Only
// finite, bounded, non-laced VPx/Opus recordings may reach Web Audio.
const MiB = 1024 * 1024;
type Element = { id: number; start: number; end: number };

export async function allowsShortWebmFallback(file: File): Promise<boolean> {
  if (!/\.webm$/i.test(file.name) && !/^video\/webm(?:;|$)/i.test(file.type)) return false;
  if (file.size < 20 || file.size > 12 * MiB) return false;
  let cacheStart = -1, cache = new Uint8Array(0), seen = 0;
  const fail = (): never => { throw new TypeError("Unverified WebM metadata"); };
  async function bytes(at: number, len: number) {
    if (at < 0 || len < 1 || len > 64 || at + len > file.size) fail();
    if (at < cacheStart || at + len > cacheStart + cache.length) {
      cacheStart = at;
      const data = await readLocalVideoRange(file, at, Math.min(at + 16_384, file.size));
      cache = new Uint8Array(data);
      if (cache.length < len) fail();
    }
    return cache.subarray(at - cacheStart, at - cacheStart + len);
  }
  async function vint(at: number, end: number, id = false) {
    const first = (await bytes(at, 1))[0];
    if (!first) fail();
    let mask = 128, width = 1;
    while (!(first & mask)) { mask >>= 1; width++; }
    if (width > (id ? 4 : 8) || at + width > end) fail();
    const data = await bytes(at, width);
    let value = id ? first : first & (mask - 1);
    for (let i = 1; i < width; i++) value = value * 256 + data[i];
    if (!Number.isSafeInteger(value) || (!id && value === 2 ** (7 * width) - 1)) fail();
    return { value, width };
  }
  async function elements(start: number, end: number): Promise<Element[]> {
    const out: Element[] = [];
    while (start < end) {
      if (++seen > 24_000) fail();
      const id = await vint(start, end, true);
      const size = await vint(start + id.width, end);
      const from = start + id.width + size.width;
      const to = from + size.value;
      if (!Number.isSafeInteger(to) || to > end) fail();
      out.push({ id: id.value, start: from, end: to });
      start = to;
    }
    return out;
  }
  function one(list: Element[], id: number) {
    const found = list.filter(el => el.id === id);
    if (found.length !== 1) return fail();
    return found[0];
  }
  const children = (el: Element) => elements(el.start,el.end);
  async function uint(el: Element) {
    if (el.end - el.start > 6) fail();
    return (await bytes(el.start, el.end - el.start)).reduce((n, x) => n * 256 + x, 0);
  }
  async function float(el: Element) {
    const n = el.end - el.start;
    const data = await bytes(el.start,n);
    const view = new DataView(data.buffer,data.byteOffset,data.byteLength);
    if (n === 4) return view.getFloat32(0);
    if (n === 8) return view.getFloat64(0);
    return fail();
  }
  const label = async (el: Element) => new TextDecoder().decode(await bytes(el.start,el.end - el.start));
  try {
    const root = await elements(0,file.size);
    if (root.length !== 2 || root[0].id !== 0x1a45dfa3 || root[1].id !== 0x18538067) return false;
    if (await label(one(await children(root[0]),0x4282)) !== "webm") return false;
    const segment = await children(root[1]);
    const info = await children(one(segment,0x1549a966));
    const scale = await uint(one(info,0x2ad7b1));
    const seconds = scale * await float(one(info,0x4489)) / 1e9;
    if (!Number.isFinite(seconds) || seconds <= 0 || seconds > 20 || scale < 1 || scale > 1e8) return false;
    const tracks = await children(one(segment,0x1654ae6b));
    if (tracks.length !== 2 || tracks.some(t => t.id !== 0xae)) return false;
    let audioId = 0, videoId = 0, channels = 0;
    for (const track of tracks) {
      const fields = await children(track);
      if (fields.some(el=>el.id === 0x6d80)) return false; // content encoding
      const type = await uint(one(fields,0x83));
      const number = await uint(one(fields,0xd7));
      const codec = await label(one(fields,0x86));
      if (number <= 0) return false;
      if (type === 1 && !videoId && /^(V_VP8|V_VP9|V_AV1)$/.test(codec)) videoId = number;
      else if (type === 2 && !audioId && codec === "A_OPUS") {
        audioId = number;
        const audio = await children(one(fields,0xe1));
        channels = await uint(one(audio,0x9f));
        const sampleRate = await float(one(audio,0xb5));
        if (!(channels === 1 || channels === 2) || ![8000,12000,16000,24000,48000].includes(sampleRate)) return false;
        const privateData = one(fields,0x63a2);
        const header = await bytes(privateData.start,privateData.end - privateData.start);
        if (header.length !== 19 || String.fromCharCode(...header.subarray(0,8)) !== "OpusHead" ||
            header[8] !== 1 || header[9] !== channels || header[18] !== 0) return false;
      } else return false;
    }
    if (!videoId || !audioId || videoId === audioId) return false;
    let units = 0, lastStart = -Infinity, limit = seconds;
    for (const segmentEl of segment.filter(el=>el.id === 0x1f43b675)) {
      const cluster = await children(segmentEl);
      const clusterTime = await uint(one(cluster,0xe7));
      if (clusterTime * scale / 1e9 > seconds + .12) return false;
      for (const chunk of cluster) {
        let block: Element;
        if (chunk.id === 0xa3) block = chunk;
        else if (chunk.id === 0xa0) block = one(await children(chunk), 0xa1);
        else continue;
        const ident = await vint(block.start,block.end);
        if (ident.value === videoId) continue;
        if (ident.value !== audioId || block.start + ident.width + 4 > block.end) return false;
        const p = block.start + ident.width;
        const frame = await bytes(p,Math.min(5,block.end-p));
        if (frame[2] & 6) return false; // no lacing
        const local = new DataView(frame.buffer,frame.byteOffset,frame.byteLength).getInt16(0);
        const start = (clusterTime + local) * scale / 1e9;
        if (start < -.12 || start < lastStart || start > seconds + .12) return false;
        lastStart = start;
        const toc = frame[3];
        const config = toc >> 3;
        const perFrameMs = config < 12 ? [10,20,40,60][config & 3] : config < 16 ? [10,20][config & 1] : [2.5,5,10,20][config & 3];
        const mode = toc & 3;
        const frames = mode === 0 ? 1 : mode === 3 ? (frame[4] ?? 0) & 63 : 2;
        const milliseconds = frames * perFrameMs;
        if (milliseconds < 2.5 || milliseconds > 120 || block.end-p-3 > 61440) return false;
        units += milliseconds / 1000;
        limit = Math.max(limit,units,start + milliseconds / 1000);
        if (limit > 20) return false;
      }
    }
    const floatBytes = Math.ceil(limit * (96_000 * (channels + 2) + 64_000) * 4);
    return units > 0 && floatBytes <= 36 * MiB;
  } catch (error) {
    if (error instanceof TypeError && error.message === "Unverified WebM metadata") return false;
    throw error;
  }
}
