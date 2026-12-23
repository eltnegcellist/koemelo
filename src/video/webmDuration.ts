// MediaRecorder streams WebM with an open-ended Segment and often no Duration.
// Update just the small header and keep the encoded payload as Blob slices.
export async function setRecordedWebmDuration(blob: Blob, seconds: number): Promise<Blob> {
  if (!Number.isFinite(seconds) || seconds <= 0 || blob.type !== "video/webm") return blob;
  const bytes = new Uint8Array(await blob.slice(0, 128 * 1024).arrayBuffer());
  const view = new DataView(bytes.buffer);
  function vint(at: number, strip: boolean) {
    const first = bytes[at];
    if (!first) return null;
    let marker = 128, n = 1;
    while (!(first & marker)) { marker >>= 1; n++; }
    if (at + n > bytes.length || (!strip && n > 4)) return null;
    let value = strip ? first & (marker - 1) : first;
    let unknown = strip && value === marker - 1;
    for (let i = 1; i < n; i++) {
      value = value * 256 + bytes[at + i];
      unknown = unknown && bytes[at + i] === 255;
    }
    return { n, value, unknown };
  }
  function element(at: number) {
    const id = vint(at, false);
    const size = id && vint(at + id.n, true);
    if (!id || !size) return null;
    const data = at + id.n + size.n;
    return { id: id.value, data, end: data + size.value, size };
  }
  const header = element(0);
  if (header?.id !== 0x1a45dfa3) return blob;
  const segment = element(header.end);
  // Avoid moving offsets in non-streaming files; they normally already have duration.
  if (segment?.id !== 0x18538067 || !segment.size.unknown) return blob;
  let seekHead = false;
  for (let at = segment.data; at < bytes.length;) {
    const entry = element(at);
    if (!entry || entry.size.unknown || entry.end > bytes.length) return blob;
    seekHead ||= entry.id === 0x114d9b74;
    if (entry.id === 0x1549a966) {
      let scale = 1_000_000, existing: ReturnType<typeof element> = null;
      for (let p = entry.data; p < entry.end;) {
        const field = element(p);
        if (!field || field.size.unknown || field.end > entry.end) return blob;
        if (field.id === 0x2ad7b1) {
          if (field.size.value > 6 || !field.size.value) return blob;
          scale = bytes.slice(field.data, field.end).reduce((v, byte) => v * 256 + byte, 0);
        }
        if (field.id === 0x4489) existing = field;
        p = field.end;
      }
      if (scale <= 0) return blob;
      const duration = seconds * 1e9 / scale;
      if (existing) {
        const n = existing.size.value;
        if (n === 4 && !(view.getFloat32(existing.data) > 0)) view.setFloat32(existing.data, duration);
        else if (n === 8 && !(view.getFloat64(existing.data) > 0)) view.setFloat64(existing.data, duration);
        else return blob;
        return new Blob([bytes.slice(0, existing.end), blob.slice(existing.end)], { type: blob.type });
      }
      // Chrome's streamed output has no SeekHead. Do not shift indexed output.
      if (seekHead) return blob;
      const n = entry.size.n;
      const size = entry.size.value + 11;
      if (n > 6 || size >= 2 ** (7 * n) - 1) return blob;
      const sizeAt = entry.data - n;
      for (let i = 0; i < n; i++) bytes[sizeAt + n - i - 1] = Math.floor(size / 256 ** i) % 256;
      bytes[sizeAt] |= 1 << (8 - n);
      const durationElement = new Uint8Array([0x44, 0x89, 0x88, 0, 0, 0, 0, 0, 0, 0, 0]);
      new DataView(durationElement.buffer).setFloat64(3, duration);
      return new Blob([bytes.slice(0, entry.end), durationElement, blob.slice(entry.end)], { type: blob.type });
    }
    at = entry.end;
  }
  return blob;
}
