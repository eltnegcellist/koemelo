import { readLocalVideoRange, withInactivityLimit } from "./readLocalVideoRange";
import { sourceFingerprintFromHead } from "./sourceFingerprint";

export type ImportItem = { file: File; handle?: FileSystemFileHandle } |
  { file?: undefined; handle: FileSystemFileHandle };

export type PrefetchedVideoBytes = {
  fullBuffer?: ArrayBuffer;
  headBuffer?: ArrayBuffer;
};

const FULL_PREFETCH_LIMIT = 64 * 1024 * 1024;
const HEAD_PREFETCH_BYTES = 64 * 1024;

export function isVideo(file: File) {
  return file.type.startsWith("video/") || /\.(mp4|mov|m4v|webm|3gp|3gpp)$/i.test(file.name);
}

// Enumerate handles only. In particular, don't materialize every photo in DCIM.
export async function collectCameraFiles(root: FileSystemDirectoryHandle, errors: string[]) {
  const items: ImportItem[] = [];
  async function walk(dir: FileSystemDirectoryHandle) {
    try {
      const iterator = (dir as unknown as { values(): AsyncIterableIterator<FileSystemHandle> }).values();
      while (true) {
        const result = await withInactivityLimit(iterator.next(), "フォルダの読み込みが停止しました。");
        if (result.done) break;
        const entry = result.value;
        if (entry.kind === "directory") await walk(entry as FileSystemDirectoryHandle);
        else if (!/\.(jpe?g|heic|heif|png|gif|webp|dng|avif|xmp|aae|thm)$/i.test(entry.name)) {
          items.push({ handle: entry as FileSystemFileHandle });
        }
      }
    } catch {
      errors.push(dir.name + " の一部を列挙できませんでした。フォルダのアクセス許可をご確認ください。");
    }
  }
  await walk(root);
  return items;
}

export async function prepareImport(item: ImportItem, knownSizes?: ReadonlySet<number>) {
  try {
    const file = item.file ?? await openVideoFile(item.handle);
    if (!isVideo(file)) return { kind: "ignore" } as const;
    if (!file.size) throw new Error("動画データが空でした。端末に保存してから選び直してください。");
    // Read once per file: <=64MB new clips prefetch full bytes for zero-extra-seek decode;
    // larger 4K clips and likely-duplicate files (size matches an already-imported video)
    // prefetch only the first 64KB so duplicate checks never read tens of MB into memory.
    if (file.size <= FULL_PREFETCH_LIMIT && !knownSizes?.has(file.size)) {
      const fullBuffer = await readLocalVideoRange(file, 0, file.size);
      const head = fullBuffer.byteLength > HEAD_PREFETCH_BYTES ? fullBuffer.slice(0, HEAD_PREFETCH_BYTES) : fullBuffer;
      const fingerprint = await sourceFingerprintFromHead(file.size, head);
      return { kind: "ready", file, fingerprint, prefetched: { fullBuffer } as PrefetchedVideoBytes } as const;
    }
    const headBuffer = await readLocalVideoRange(file, 0, Math.min(file.size, HEAD_PREFETCH_BYTES));
    const fingerprint = await sourceFingerprintFromHead(file.size, headBuffer);
    return { kind: "ready", file, fingerprint, prefetched: { headBuffer } as PrefetchedVideoBytes } as const;
  } catch (error) {
    // Observe failures immediately even when this is the lookahead item.
    return { kind: "error", error } as const;
  }
}

export async function openVideoFile(handle: FileSystemFileHandle) {
  const open = () => withInactivityLimit(handle.getFile(), "動画を開けません。端末のファイルから選び直してください。");
  try {
    return await open();
  } catch (err) {
    if (err instanceof DOMException && ["NotReadableError", "AbortError"].includes(err.name)) return open();
    throw err;
  }
}

// Galaxy Camera uses YYYYMMDD_HHmmss. Other cameras may only expose a
// modification time. Do not open or hash video contents during the sort.
export function cameraTime(file: File) {
  const stamp = /^(?:VID[_-])?(\d{4})(\d\d)(\d\d)[_-](\d\d)(\d\d)(\d\d)(?:[_.-]|$)/i.exec(file.name);
  if (stamp) {
    const [y,m,d,h,min,s] = stamp.slice(1).map(Number);
    const date = new Date(y,m-1,d,h,min,s);
    if (y >= 1990 && date.getMonth() === m-1 && date.getDate() === d &&
        date.getFullYear() === y && h < 24 && min < 60 && s < 60) return date.getTime();
  }
  return file.lastModified;
}

export async function newestFirst(items: ImportItem[], errors: string[], status: (message:string)=>void) {
  const ranked: {item: ImportItem; time: number; index: number}[] = [];
  let cursor=0, done=0;
  async function worker() {
    while (cursor < items.length) {
      const index = cursor++;
      const item = items[index];
      try {
        const file = item.file ?? await openVideoFile(item.handle);
        if (isVideo(file) && file.size) ranked.push({item: {...item,file}, time:cameraTime(file), index});
        else if (isVideo(file)) errors.push(file.name + " は空の動画です");
      } catch {
        errors.push((item.file?.name ?? item.handle?.name ?? "動画") + " を開けません");
      }
      if (++done % 40 === 0) status(`新しい動画を確認中… ${done} / ${items.length}件`);
    }
  }
  await Promise.all(Array.from({length:Math.min(4,items.length)},worker));
  return ranked.sort((a,b)=>b.time-a.time || a.index-b.index).map(r=>r.item);
}
