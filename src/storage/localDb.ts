/**
 * ブラウザ内 IndexedDB 永続化ストレージ（完全ローカル・外部送信ゼロ）
 * - リロードやブラウザ再起動後も、取り込んだ動画・赤ちゃんの声（OK/除外状態含む）・作った曲＆MVをすべて復元する
 */

import type { ComposedSong, SourceVideo, VoiceClip } from "../types";
import { encodeMonoWavUrl } from "../audio/extractor";

const DB_NAME = "babybeat_web_db";
const DB_VERSION = 3;

interface StoredVideo {
  autoNormalPending?: boolean;
  fingerprint?: string;
  id: string;
  file?: Blob; // 旧バージョンのみ存在（新バージョンでは動画本体をコピー保存しない！）
  handle?: FileSystemFileHandle; // ゼロコピー参照ハンドル（数百バイトのみ）
  name: string;
  durationSec: number;
  dateLabel: string;
}

interface StoredClip {
  id: string;
  videoId: string;
  videoName: string;
  dateLabel: string;
  startSec: number;
  endSec: number;
  durationSec: number;
  trimOffsetSec: number;
  category: VoiceClip["category"];
  speakerType?: VoiceClip["speakerType"];
  score: number;
  status: VoiceClip["status"];
  confirmed?: boolean;
  manuallyEdited?: boolean;
  pcm: ArrayBuffer;
  sampleRate: number;
  clipVideoBlob?: Blob;
  clipVideoOffsetSec?: number;
}

interface StoredSong {
  id: string;
  title: string;
  mode: ComposedSong["mode"];
  beatStyle?: string;
  mvLayout: ComposedSong["mvLayout"];
  playOrder?: ComposedSong["playOrder"];
  videoFit?: ComposedSong["videoFit"];
  mvQuality?: ComposedSong["mvQuality"];
  bpm: number;
  durationSec: number;
  usedClipIds: string[];
  timeline: ComposedSong["timeline"];
  wavBlob: Blob;
  mp4Blob: Blob | null;
  createdAt: number;
}

function openDb(): Promise<IDBDatabase> {
  return new Promise((resolve, reject) => {
    const req = indexedDB.open(DB_NAME, DB_VERSION);
    req.onupgradeneeded = () => {
      const db = req.result;
      if (!db.objectStoreNames.contains("videos")) db.createObjectStore("videos", { keyPath: "id" });
      if (!db.objectStoreNames.contains("clips")) db.createObjectStore("clips", { keyPath: "id" });
      const clips = req.transaction!.objectStore("clips");
      if (!clips.indexNames.contains("byVideo")) clips.createIndex("byVideo", "videoId");
      if (!db.objectStoreNames.contains("songs")) db.createObjectStore("songs", { keyPath: "id" });
      if (!db.objectStoreNames.contains("meta")) db.createObjectStore("meta", { keyPath: "key" });
    };
    req.onsuccess = () => {
      const db = req.result;
      db.onversionchange = () => db.close();
      resolve(db);
    };
    req.onerror = () => reject(req.error);
    req.onblocked = () => reject(new Error("別のタブでコエメロを開いているため、保存領域を更新できませんでした。"));
  });
}

function txPut(db: IDBDatabase, store: string, value: unknown): Promise<void> {
  return new Promise((resolve, reject) => {
    const tx = db.transaction(store, "readwrite");
    tx.objectStore(store).put(value);
    tx.oncomplete = () => resolve();
    tx.onerror = () => reject(tx.error);
    tx.onabort = () => reject(tx.error ?? new Error("保存処理が中断されました"));
  });
}

function txDelete(db: IDBDatabase, store: string, key: string): Promise<void> {
  return new Promise((resolve, reject) => {
    const tx = db.transaction(store, "readwrite");
    tx.objectStore(store).delete(key);
    tx.oncomplete = () => resolve();
    tx.onerror = () => reject(tx.error);
    tx.onabort = () => reject(tx.error ?? new Error("削除処理が中断されました"));
  });
}

function txGetAll<T>(db: IDBDatabase, store: string): Promise<T[]> {
  return new Promise((resolve, reject) => {
    const tx = db.transaction(store, "readonly");
    const req = tx.objectStore(store).getAll();
    req.onsuccess = () => resolve(req.result as T[]);
    req.onerror = () => reject(req.error);
    tx.onabort = () => reject(tx.error ?? new Error("読み込み処理が中断されました"));
  });
}

function toStoredClip(c: VoiceClip): StoredClip {
  const { wavUrl: _wavUrl, clipVideoUrl: _clipVideoUrl, pcm, ...rest } = c;
  return {
    ...rest,
    pcm: pcm.buffer.slice(pcm.byteOffset, pcm.byteOffset + pcm.byteLength) as ArrayBuffer,
  };
}

export async function clearClipsOnly(): Promise<void> {
  const db = await openDb();
  try {
    await new Promise<void>((resolve, reject) => {
      const tx = db.transaction("clips", "readwrite");
      tx.objectStore("clips").clear();
      tx.oncomplete = () => resolve();
      tx.onerror = () => reject(tx.error);
      tx.onabort = () => reject(tx.error ?? new Error("削除処理が中断されました"));
    });
  } finally {
    db.close();
  }
}

/** Keep the last usable result and commit replacement as one atomic write. */
export async function replaceUnconfirmedClipsForVideo(
  videoId: string,
  candidates: VoiceClip[]
): Promise<{ removedIds: string[]; added: VoiceClip[] }> {
  const unchanged = { removedIds: [], added: [] };
  if (!candidates.length) return unchanged;
  if (candidates.some((c) => c.videoId !== videoId)) throw new Error("動画と音源の参照が一致しません");
  const db = await openDb();
  try {
    return await new Promise((resolve, reject) => {
      const tx = db.transaction("clips", "readwrite");
      const store = tx.objectStore("clips");
      const req = store.index("byVideo").getAll(videoId);
      let result: { removedIds: string[]; added: VoiceClip[] } = unchanged;
      let failure: unknown;
      tx.oncomplete = () => resolve(result);
      tx.onabort = () => reject(failure ?? tx.error ?? new Error("保存処理が取り消されました"));
      req.onsuccess = () => {
        try {
          const existing = req.result as StoredClip[];
          const keep = existing.filter((c) => c.confirmed || c.manuallyEdited || c.status === "rejected");
          const remove = existing.filter((c) => !keep.includes(c));
          const added = candidates.filter((c) => !keep.some((k) =>
            k.id === c.id || Math.abs(k.startSec - c.startSec) < 0.8 ||
            Math.min(k.endSec, c.endSec) > Math.max(k.startSec, c.startSec)
          ));
          if (added.length === 0 || (
            remove.some((c) => c.clipVideoBlob) && added.some((c) => !c.clipVideoBlob)
          )) return;
          const removedIds = remove.map((c) => c.id);
          for (const id of removedIds) store.delete(id);
          for (const c of added) store.add(toStoredClip(c));
          result = { removedIds, added };
        } catch (err) {
          failure = err;
          tx.abort();
        }
      };
    });
  } finally {
    db.close();
  }
}

export type AutoNormalResult = { completed: boolean; removedIds: string[]; added: VoiceClip[] };

const clipsOverlap = (a: StoredClip, b: VoiceClip) =>
  Math.abs(a.startSec - b.startSec) < 0.8 || Math.min(a.endSec, b.endSec) > Math.max(a.startSec, b.startSec);

/** Persist one normal pass with the source marker and replacement clips in the same transaction. */
export async function finishAutoNormalImport(
  video: SourceVideo,
  candidates: VoiceClip[],
  pendingSongClipIds: ReadonlySet<string>,
  loadedSongIds: ReadonlySet<string>,
  needsVideoSnippets: boolean,
): Promise<AutoNormalResult> {
  const unchanged: AutoNormalResult = { completed: false, removedIds: [], added: [] };
  const hasApproved = candidates.some((c) => c.status === "approved");
  if (!video.fingerprint || candidates.some((c) => c.videoId !== video.id)) {
    throw new Error("動画と音源の参照が一致しません");
  }
  const db = await openDb();
  try {
    return await new Promise((resolve, reject) => {
      const tx = db.transaction(["videos", "clips", "songs"], "readwrite");
      const videos = tx.objectStore("videos");
      const clips = tx.objectStore("clips");
      const videoReq = videos.get(video.id);
      const clipReq = clips.index("byVideo").getAll(video.id);
      const songs = tx.objectStore("songs");
      const songKeys = songs.getAllKeys();
      const referenced = new Set(pendingSongClipIds);
      let result = unchanged;
      let failure: unknown;
      tx.oncomplete = () => resolve(result);
      tx.onabort = () => reject(failure ?? tx.error ?? new Error("保存処理が取り消されました"));
      const replace = () => {
        try {
          const stored = videoReq.result as StoredVideo | undefined;
          if (!stored?.autoNormalPending || stored.fingerprint !== video.fingerprint) return;
          const existing = clipReq.result as StoredClip[];
          // A successful silent first scan followed by a silent normal scan is
          // complete. An empty replacement must still preserve existing clips.
          if (!hasApproved && (existing.length || candidates.length)) return;
          const keep = existing.filter((c) =>
            c.confirmed || c.manuallyEdited || c.status === "rejected" || referenced.has(c.id)
          );
          const added = candidates.filter((c) =>
            c.status === "approved" && !keep.some((k) => k.id === c.id || clipsOverlap(k, c))
          );
          const removable = existing.filter((c) => !keep.includes(c));
          if (!added.length) {
            // All usable normal candidates overlap protected clips. Do not touch
            // any fast clip, and do not repeatedly reprocess this completed source.
            videos.put({ ...stored, autoNormalPending: undefined });
            result = { ...unchanged, completed: true };
            return;
          }
          const requiresSnippets = needsVideoSnippets || removable.some((old) => old.clipVideoBlob);
          if (requiresSnippets && added.some((c) => !c.clipVideoBlob?.size || !Number.isFinite(c.clipVideoOffsetSec))) return;
          if (existing.some((c) => c.status === "approved" && c.speakerType === "baby") &&
              ![...keep, ...added].some((c) => c.status === "approved" && c.speakerType === "baby")) return;

          for (const c of removable) clips.delete(c.id);
          for (const c of added) clips.add(toStoredClip(c));
          videos.put({ ...stored, autoNormalPending: undefined });
          result = { completed: true, removedIds: removable.map((c) => c.id), added };
        } catch (err) {
          failure = err;
          tx.abort();
        }
      };
      // The in-memory app snapshot already protects its known songs (even
      // unsaved ones). Only fetch metadata of songs added in another tab.
      songKeys.onsuccess = () => {
        const missing = songKeys.result.filter((id) => !loadedSongIds.has(String(id)));
        if (!missing.length) {
          replace();
          return;
        }
        let pending = missing.length;
        for (const id of missing) {
          const req = songs.get(id);
          req.onsuccess = () => {
            const song = req.result as StoredSong | undefined;
            if (song) {
              for (const clipId of song.usedClipIds ?? []) referenced.add(clipId);
              for (const event of song.timeline ?? []) referenced.add(event.clipId);
            }
            if (--pending === 0) replace();
          };
        }
      };
    });
  } finally {
    db.close();
  }
}

/** Write just the snippet, never recreate a clip or revert its curation state. */
export async function saveClipSnippet(clip: VoiceClip): Promise<boolean> {
  const db = await openDb();
  try {
    return await new Promise((resolve, reject) => {
      const tx = db.transaction("clips", "readwrite");
      const store = tx.objectStore("clips");
      const req = store.get(clip.id);
      let saved = false;
      tx.oncomplete = () => resolve(saved);
      tx.onabort = () => reject(tx.error ?? new Error("動画断片の保存が取り消されました"));
      req.onsuccess = () => {
        const current = req.result as StoredClip | undefined;
        if (!current || current.videoId !== clip.videoId || !clip.clipVideoBlob?.size) return;
        store.put({ ...current, clipVideoBlob: clip.clipVideoBlob, clipVideoOffsetSec: clip.clipVideoOffsetSec });
        saved = true;
      };
    });
  } finally {
    db.close();
  }
}

export async function saveDirectoryHandle(dirHandle: FileSystemDirectoryHandle): Promise<void> {
  const db = await openDb();
  try {
    await txPut(db, "meta", { key: "lastDirHandle", value: dirHandle });
  } finally {
    db.close();
  }
}

export async function loadDirectoryHandle(): Promise<FileSystemDirectoryHandle | null> {
  const db = await openDb();
  try {
    return await new Promise<FileSystemDirectoryHandle | null>((resolve) => {
      const tx = db.transaction("meta", "readonly");
      const req = tx.objectStore("meta").get("lastDirHandle");
      req.onsuccess = () => resolve((req.result?.value as FileSystemDirectoryHandle) || null);
      req.onerror = () => resolve(null);
    });
  } finally {
    db.close();
  }
}

/** 旧バージョンで IndexedDB にコピー保存されていた重い動画Blobだけを削除してMac容量を即座に解放する */
export async function stripLegacyVideoBlobs(): Promise<number> {
  const db = await openDb();
  try {
    const rawVideos = await txGetAll<StoredVideo>(db, "videos");
    let freedBytes = 0;
    for (const v of rawVideos) {
      if (v.file) {
        freedBytes += v.file.size;
        const cleaned: StoredVideo = {
          id: v.id,
          handle: v.handle,
          name: v.name,
          durationSec: v.durationSec,
          fingerprint: v.fingerprint,
          dateLabel: v.dateLabel, autoNormalPending: v.autoNormalPending,
        };
        await txPut(db, "videos", cleaned);
      }
    }
    return freedBytes;
  } finally {
    db.close();
  }
}

export async function saveVideoAndClips(video: SourceVideo, clips: VoiceClip[]): Promise<void> {
  const db = await openDb();
  try {
    const records = clips.map(toStoredClip);
    await new Promise<void>((resolve, reject) => {
      const tx = db.transaction(["videos", "clips"], "readwrite");
      tx.oncomplete = () => resolve();
      tx.onabort = () => reject(tx.error ?? new Error("保存処理が取り消されました"));
      try {
        // Retain a source reference, never a new copy of the whole original.
        tx.objectStore("videos").put({
          id: video.id, handle: video.handle, name: video.name,
          durationSec: video.durationSec, dateLabel: video.dateLabel, fingerprint: video.fingerprint,
          autoNormalPending: video.autoNormalPending,
        } satisfies StoredVideo);
        const store = tx.objectStore("clips");
        for (const c of records) store.put(c);
      } catch (err) {
        tx.abort();
        reject(err);
      }
    });
  } finally {
    db.close();
  }
}

export async function saveClipUpdate(clip: VoiceClip): Promise<void> {
  const db = await openDb();
  try {
    await txPut(db, "clips", toStoredClip(clip));
  } finally {
    db.close();
  }
}

export async function saveSongRecord(song: ComposedSong): Promise<void> {
  const wavBlob = await fetch(song.wavUrl).then((r) => r.blob());
  const mp4Blob = song.mp4Url ? await fetch(song.mp4Url).then((r) => r.blob()) : null;
  const db = await openDb();
  try {
    const ss: StoredSong = {
      id: song.id,
      title: song.title,
      mode: song.mode,
      beatStyle: song.beatStyle,
      mvLayout: song.mvLayout,
      playOrder: song.playOrder,
      videoFit: song.videoFit,
      mvQuality: song.mvQuality,
      bpm: song.bpm,
      durationSec: song.durationSec,
      usedClipIds: song.usedClipIds,
      timeline: song.timeline,
      wavBlob,
      mp4Blob,
      createdAt: song.createdAt,
    };
    await txPut(db, "songs", ss);
  } finally {
    db.close();
  }
}

export async function deleteSongRecord(songId: string): Promise<void> {
  const db = await openDb();
  try {
    await txDelete(db, "songs", songId);
  } finally {
    db.close();
  }
}

export async function clearAllLocalData(): Promise<void> {
  const db = await openDb();
  try {
    const stores = ["videos", "clips", "songs", "meta"];
    await new Promise<void>((resolve, reject) => {
      const tx = db.transaction(stores, "readwrite");
      tx.oncomplete = () => resolve();
      tx.onabort = () => reject(tx.error ?? new Error("削除処理が取り消されました"));
      for (const store of stores) tx.objectStore(store).clear();
    });
  } finally {
    db.close();
  }
}

export async function loadAllLocalData(): Promise<{
  videos: SourceVideo[];
  clips: VoiceClip[];
  songs: ComposedSong[];
  legacyBlobBytes: number;
  needsVideoPermission: boolean;
  dirHandle: FileSystemDirectoryHandle | null;
}> {
  const db = await openDb();
  let rawVideos: StoredVideo[];
  let rawClips: StoredClip[];
  let rawSongs: StoredSong[];
  try {
    [rawVideos, rawClips, rawSongs] = await Promise.all([
      txGetAll<StoredVideo>(db, "videos"),
      txGetAll<StoredClip>(db, "clips"),
      txGetAll<StoredSong>(db, "songs"),
    ]);
  } finally {
    db.close();
  }
  const dirHandle = await loadDirectoryHandle();

  let legacyBlobBytes = 0;
  let needsVideoPermission = false;

  const videos: SourceVideo[] = [];
  for (const v of rawVideos) {
    if (v.file) legacyBlobBytes += v.file.size;
    if (v.handle) needsVideoPermission = true;
    videos.push({
      id: v.id,
      handle: v.handle,
      name: v.name,
      objectUrl: "",
      durationSec: v.durationSec,
        fingerprint: v.fingerprint,
      dateLabel: v.dateLabel,
      autoNormalPending: v.autoNormalPending,
    });
  }

  const clips: VoiceClip[] = rawClips.map((c) => {
    const pcm = new Float32Array(c.pcm);
    return {
      id: c.id,
      videoId: c.videoId,
      videoName: c.videoName,
      dateLabel: c.dateLabel,
      startSec: c.startSec,
      endSec: c.endSec,
      durationSec: c.durationSec,
      trimOffsetSec: c.trimOffsetSec,
      category: c.category,
      speakerType: c.speakerType || "unknown",
      score: c.score,
      status: c.status,
      confirmed: c.confirmed,
      manuallyEdited: c.manuallyEdited,
      pcm,
      sampleRate: c.sampleRate,
      wavUrl: encodeMonoWavUrl(pcm, c.sampleRate),
      clipVideoBlob: c.clipVideoBlob,
      clipVideoUrl: c.clipVideoBlob ? URL.createObjectURL(c.clipVideoBlob) : undefined,
      clipVideoOffsetSec: c.clipVideoOffsetSec,
    };
  });

  const songs: ComposedSong[] = rawSongs
    .sort((a, b) => b.createdAt - a.createdAt)
    .map((s) => ({
      id: s.id,
      title: s.title,
      mode: s.mode,
      beatStyle: s.beatStyle,
      mvLayout: s.mvLayout,
      playOrder: s.playOrder,
      videoFit: s.videoFit,
      mvQuality: s.mvQuality,
      bpm: s.bpm,
      durationSec: s.durationSec,
      usedClipIds: s.usedClipIds,
      timeline: s.timeline,
      audioBuffer: null as unknown as AudioBuffer, // 再生・保存は wavUrl / mp4Url を使用
      wavUrl: URL.createObjectURL(s.wavBlob),
      mp4Url: s.mp4Blob ? URL.createObjectURL(s.mp4Blob) : null,
      mvFileExtension: s.mp4Blob?.type.split(";")[0] === "video/webm" ? "webm" : "mp4",
      createdAt: s.createdAt,
    }));

  return { videos, clips, songs, legacyBlobBytes, needsVideoPermission, dirHandle };
}


/** Read only the one retained original requested by the caller. */
export async function readLegacyOriginal(id: string): Promise<File | undefined> {
  const db = await openDb();
  try {
    const video = await new Promise<StoredVideo | undefined>((resolve, reject) => {
      const req = db.transaction("videos").objectStore("videos").get(id);
      req.onsuccess = () => resolve(req.result);
      req.onerror = () => reject(req.error);
    });
    const blob = video?.file;
    if (!blob?.size) return undefined;
    return blob instanceof File ? blob : new File([blob], video!.name, { type: blob.type || "video/mp4" });
  } finally {
    db.close();
  }
}
