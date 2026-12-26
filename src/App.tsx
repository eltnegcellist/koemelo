import { canRetryCompositionAssets, CompositionAssetError } from "./audio/compositionAssets";
import { newestFirst, collectCameraFiles, isVideo, openVideoFile, prepareImport, type ImportItem } from "./utils/importQueue";
import React, { useEffect, useRef, useState } from "react";
import {
  Disc3, Music2, Mic2, Video, History, Plus, SlidersHorizontal,
  Download,
  FolderOpen,
  Lock,
  Play,
  Settings,
  Share2,
  Sparkles,
  Square,
  ThumbsDown,
  ThumbsUp,
  Trash2,
  Upload,
  X,
} from "lucide-react";
import { readLegacyOriginal } from "./storage/localDb";
import { fullSourceFingerprint, matchesSourceFingerprint, sourceFingerprint, v2SourceFingerprint } from "./utils/sourceFingerprint";
import { DemoShowcase } from "./components/DemoShowcase";
import type {
  ComposedSong,
  ComposeMode,
  MvLayout,
  MvQuality,
  PlayOrder,
  SourceVideo,
  VideoFit,
  VoiceCategory,
  VoiceClip,
  VoiceScope,
  VoiceVariety,
} from "./types";
import { extractBabyVoicesFromVideo, warmYamnet } from "./audio/extractor";
import {
  BAND_PRESETS,
  composeBabyRapInBrowser,
  composeMelodySongInBrowser,
  SELECTABLE_NURSERY_MELODIES,
  RAP_PATTERNS,
  RAP_STYLES,
} from "./audio/composer";
import { buildMvInBrowser, resolveMvSources } from "./video/mvEncoder";
import { trimClipVideosForMobile } from "./video/clipVideoTrimmer";
import { acquireWakeLock, isIosDevice, isMobileDevice } from "./utils/device";
import {
  clearAllLocalData,
  deleteSongRecord,
  saveClipSnippet,
  loadAllLocalData,
  saveClipUpdate,
  saveDirectoryHandle,
  saveSongRecord,
  saveVideoAndClips,
  stripLegacyVideoBlobs,
} from "./storage/localDb";

import "./album.css";
type TabKey = "album" | "ingest" | "compose" | "curate";
const FIRST_MV_VOICE_GOAL = 5;
const FIRST_MV_COLLECTION_SHARE = 65;
const isApprovedBabyVoice = (clip: VoiceClip) => clip.status === "approved" && clip.speakerType === "baby";

const CAT_LABELS: Record<VoiceCategory, string> = {
  laugh: "笑い声",
  babble: "おしゃべり",
  cry: "泣き声",
};

export default function App() {
  const isMobile = isMobileDevice();
  const isIos = isIosDevice();
  const isAndroid = typeof navigator !== "undefined" && /Android/i.test(navigator.userAgent);
  const [tab, setTab] = useState<TabKey>("ingest");
  const [videos, setVideos] = useState<SourceVideo[]>([]);
  const [clips, setClips] = useState<VoiceClip[]>([]);
  const latestClips = useRef(clips);
  useEffect(() => { latestClips.current = clips; }, [clips]);
  const [songs, setSongs] = useState<ComposedSong[]>([]);
  const [error, setError] = useState<string | null>(null);
  const [info, setInfo] = useState<string | null>(null);
  const [storageReady, setStorageReady] = useState(false);
  const [legacyBlobBytes, setLegacyBlobBytes] = useState(0);
  const [needsVideoPermission, setNeedsVideoPermission] = useState(false);
  const [savedDirHandle, setSavedDirHandle] = useState<FileSystemDirectoryHandle | null>(null);

  // Ingest state
  const [dragging, setDragging] = useState(false);
  const pauseRequested = useRef(false);
  const resumeJob = useRef<(() => void) | null>(null);
  const [pauseState, setPauseState] = useState<"running" | "pending" | "paused">("running");
  const resumeQueue = () => {
    pauseRequested.current = false;
    resumeJob.current?.();
    resumeJob.current = null;
    setPauseState("running");
  };
  const checkpoint = async () => {
    if (!pauseRequested.current) return;
    setPauseState("paused");
    await new Promise<void>(resolve => { resumeJob.current = resolve; });
  };
  const [extracting, setExtracting] = useState(false);
  const [extractProgress, setExtractProgress] = useState<{
    pct: number;
    msg: string;
    processed?: number;
    total?: number;
    mode?: "fast" | "normal";
    foundVoices?: number;
  } | null>(null);

  const [settingsOpen, setSettingsOpen] = useState(false);
  const [confirmResetChecked, setConfirmResetChecked] = useState(false);
  const fileInputRef = useRef<HTMLInputElement>(null);
  const storageInputRef = useRef<HTMLInputElement>(null);
  const [cameraStatus, setCameraStatus] = useState("");
  const [initialProgress, setInitialProgress] = useState(0);
  const activeBatch = useRef(0);
  const autoEligible = useRef(false);
  const timing = useRef<{ songId?: string; start: number; marks: Record<string, number> } | null>(null);
  const [exportStats, setExportStats] = useState<{ songId: string; label: string } | null>(null);
  const [metrics, setMetrics] = useState<Record<string, number>>({});
  const mark = (key: string) => {
    const sample = timing.current;
    if (!sample || key in sample.marks) return;
    sample.marks[key] = Math.round(performance.now() - sample.start);
    setMetrics({ ...sample.marks });
  };
  const folderInputRef = useRef<HTMLInputElement>(null);
  const pendingLimit = useRef(0);
  const remainingRecentItemsRef = useRef<ImportItem[]>([]);
  const [remainingRecentCount, setRemainingRecentCount] = useState(0);
  const [allFolderVideosImported, setAllFolderVideosImported] = useState(false);
  const [limit,setLimit] = useState(() => {
    try { const n = Number(localStorage.getItem("babybeat.recent")); return [10,30,50,100].includes(n) ? n : 30; }
    catch { return 30; }
  });
  const [albumSelection, selectSong] = useState<string | null>(null);

  const pickerLockRef = useRef(false);
  const activeInputCloseRef = useRef<(() => void) | null>(null);
  const [pickerBusy, setPickerBusy] = useState(false);

  const acquirePicker = () => {
    if (pickerLockRef.current || extracting || composingRef.current) return null;
    // The ref is set before calling a native API, including if two buttons are
    // tapped in the same event turn (before React disables them).
    pickerLockRef.current = true;
    setPickerBusy(true);
    return () => {
      pickerLockRef.current = false;
      setPickerBusy(false);
    };
  };

  const showPickerError = (kind: "ファイル" | "フォルダ", error: unknown) => {
    const { name, message } = (error ?? {}) as { name?: string; message?: string };
    if (name === "AbortError") return; // The user cancelled the chooser.
    if (name === "NotAllowedError" && /file picker (?:is )?already active/i.test(message ?? String(error))) {
      setError("動画やフォルダの選択画面がすでに開いています。先に開いている画面を閉じてから、選択ボタンを一度だけ押してください。フォルダが開けないときは、動画ファイルをまとめて選べます。");
      return;
    }
    setError(isAndroid
      ? `${kind}を開けませんでした。「端末のファイルから複数選択」で DCIM → Camera を開いてください。`
      : `${kind}読み込みエラー: ${String(error)}`);
  };

  const openInputPicker = (
    input: HTMLInputElement | null,
    release: () => void,
    kind: "ファイル" | "フォルダ",
  ) => {
    if (!input) { release(); return; }
    let lostFocus = false;
    let closed = false;
    let frame = 0;
    const onBlur = () => { lostFocus = true; };
    const onReturn = () => {
      if (!lostFocus || document.visibilityState === "hidden" || !document.hasFocus()) return;
      // Fallback for pickers that omit cancel: only unlock after the browser
      // actually gets focus back, allowing change/cancel to arrive first.
      cancelAnimationFrame(frame);
      frame = requestAnimationFrame(() => {
        if (document.visibilityState !== "hidden" && document.hasFocus()) close();
      });
    };
    const onVisibility = () => {
      if (document.visibilityState === "hidden") onBlur();
      else onReturn();
    };
    const close = () => {
      if (closed) return;
      closed = true;
      if (activeInputCloseRef.current === close) activeInputCloseRef.current = null;
      cancelAnimationFrame(frame);
      input.removeEventListener("change", close);
      input.removeEventListener("cancel", close);
      window.removeEventListener("blur", onBlur);
      window.removeEventListener("focus", onReturn);
      document.removeEventListener("visibilitychange", onVisibility);
      release();
    };
    activeInputCloseRef.current = close;
    input.addEventListener("change", close);
    input.addEventListener("cancel", close);
    window.addEventListener("blur", onBlur);
    window.addEventListener("focus", onReturn);
    document.addEventListener("visibilitychange", onVisibility);
    try { input.click(); }
    catch (error) { close(); showPickerError(kind, error); }
  };

  const pickFromStorage = () => {
    const release = acquirePicker();
    if (release) openInputPicker(storageInputRef.current, release, "ファイル");
  };

  const handlePickFiles = async () => {
    const release = acquirePicker();
    if (!release) return;
    const w = window as unknown as {
      showOpenFilePicker?: (opts: unknown) => Promise<FileSystemFileHandle[]>;
    };
    if (typeof w.showOpenFilePicker !== "function") {
      openInputPicker(fileInputRef.current, release, "ファイル");
      return;
    }
    let items: ImportItem[] = [];
    try {
      const handles = await w.showOpenFilePicker({
        multiple: true,
        types: [{ description: "動画ファイル", accept: { "video/*": [".mp4", ".mov", ".m4v", ".webm"] } }],
      });
      items = handles.map(handle => ({ handle }));
    } catch (error) {
      items = [];
      showPickerError("ファイル", error);
    } finally {
      release();
    }
    if (items.length) await handleFileArray(items);
  };

  const handlePickFolder = async (saved?: FileSystemDirectoryHandle, recent = 0) => {
    const release = acquirePicker();
    if (!release) return;
    // Chrome / Edge: retain source handles without copying the original.
    const w = window as unknown as {
      showDirectoryPicker?: () => Promise<FileSystemDirectoryHandle>;
    };
    if (!saved && typeof w.showDirectoryPicker !== "function") {
      // Safari / Firefox fallback: the native input still requires a user click.
      pendingLimit.current = recent;
      const input = folderInputRef.current;
      input?.setAttribute("webkitdirectory", "");
      input?.setAttribute("directory", "");
      if (input) input.webkitdirectory = true;
      openInputPicker(input, release, "フォルダ");
      return;
    }
    const errors: string[] = [];
    let collected: ImportItem[] = [];
    let started = performance.now();
    try {
      const dir = saved ?? await w.showDirectoryPicker!();
      if (saved) {
        const permission = await (saved as FileSystemDirectoryHandle & {
          requestPermission?(opts: {mode: "read"}): Promise<string>
        }).requestPermission?.({mode: "read"});
        if (permission && permission !== "granted") throw new Error("フォルダを選び直してください。");
      }
      started = performance.now();
      setCameraStatus("フォルダの動画を確認中…");
      collected = await collectCameraFiles(dir, errors);
      if (recent) collected = await newestFirst(collected, errors, setCameraStatus);
      if (collected.length) {
        setSavedDirHandle(dir);
        saveDirectoryHandle(dir).catch(() => {});
      } else setError(errors[0] ?? (isAndroid
        ? "動画が見つかりません。Android端末の DCIM → Camera を開いて動画を複数選択してください。"
        : "動画が見つかりません。動画ファイルの入ったフォルダを選び直すか、「動画を選ぶ」から選択してください。"));
    } catch (error) {
      showPickerError("フォルダ", error);
    } finally {
      setCameraStatus("");
      release();
    }
    if (collected.length) await handleFileArray(collected, errors, started, recent, true);
  };

  // Compose state
  const [composeMode, setComposeMode] = useState<ComposeMode>("melody");
  const [customSettings, setCustomSettings] = useState(false);
  const [melodyId, setMelodyId] = useState("auto");
  const [bandId, setBandId] = useState("auto");
  const [rapStyleId, setRapStyleId] = useState("auto");
  const [rapPatternId, setRapPatternId] = useState("auto");
  const [mvLayout, setMvLayout] = useState<MvLayout>("single");
  const [voiceScope, setVoiceScope] = useState<VoiceScope>("baby_only");
  const [voiceVariety, setVoiceVariety] = useState<VoiceVariety>("many");
  const [playOrder, setPlayOrder] = useState<PlayOrder>("random");
  const [videoFit, setVideoFit] = useState<VideoFit>(() => (isMobileDevice() ? "crop" : "fit"));
  const [mvQuality, setMvQuality] = useState<MvQuality>(() => {
    try {
      const saved = localStorage.getItem("babybeat.mvQuality");
      if (saved === "standard" || saved === "high") return saved;
      const legacy = localStorage.getItem("babybeat.fastMode");
      if (legacy === "1") return "standard";
      if (legacy === "0") return "high";
    } catch { /* Storage may be disabled. */ }
    return isMobileDevice() ? "standard" : "high";
  });
  useEffect(() => {
    try { localStorage.setItem("babybeat.mvQuality", mvQuality); } catch { /* Optional preference. */ }
  }, [mvQuality]);
  const [composing, setComposing] = useState(false);
  const [autoComposing, setAutoComposing] = useState(false);
  const [composeStatus, setComposeStatus] = useState<{ pct: number; msg: string } | null>(null);
  const [justCreatedSong, setJustCreatedSong] = useState<ComposedSong | null>(null);
  const [autoPlaySpotlight, setAutoPlaySpotlight] = useState(false);

  const [pendingAutoCompose, setPendingAutoCompose] = useState(false);
  const autoComposedRef = useRef(false);
  const [firstImportActive, setFirstImportActive] = useState(false);
  const [firstResult, setFirstResult] = useState<"checked" | "failed" | null>(null);
  const [firstMvFailed, setFirstMvFailed] = useState(false);
  const [firstAssetFailure, setFirstAssetFailure] = useState(false);
  const [autoResumeFirstSong, setAutoResumeFirstSong] = useState(false);
  const automaticResumeUsed = useRef(false);
  const [connectionRevision, updateConnection] = useState(0);
  useEffect(() => {
    const onAvailable = () => updateConnection(rev => rev + 1);
    window.addEventListener("online", onAvailable);
    document.addEventListener("visibilitychange", onAvailable);
    return () => {
      window.removeEventListener("online", onAvailable);
      document.removeEventListener("visibilitychange", onAvailable);
    };
  }, []);
  const [failedFirstMvProgress, setFailedFirstMvProgress] = useState(0);
  const [scrollToSongId, setScrollToSongId] = useState<string | null>(null);
  const completedMvRef = useRef<HTMLVideoElement>(null);

  useEffect(() => {
    if (!scrollToSongId || tab !== "album" || justCreatedSong?.id !== scrollToSongId) return;
    const frame = requestAnimationFrame(() => {
      const player = completedMvRef.current;
      if (!player) return;
      // The page can be coming from another tab. Wait until the actual player
      // has committed, then scroll once; resumed imports cannot move it again.
      player.scrollIntoView({ block: "start", behavior: "instant" });
      setScrollToSongId(null);
    });
    return () => cancelAnimationFrame(frame);
  }, [tab, justCreatedSong?.id, scrollToSongId]);
  const composingRef = useRef(false);
  const encodingMvRef = useRef(false);
  const composeWaitersRef = useRef<(() => void)[]>([]);
  type BackgroundTrimEntry =
    | { kind: "trim"; videoUrl: string; sourceFile?: File; clips: VoiceClip[]; quality: MvQuality; releaseUrl?: boolean }
    | { kind: "skip" | "importFailed" };
  type BackgroundTrimProgress = {
    total: number;
    processed: number;
    saved: number;
    saveFailed: number;
    skipped: number;
    importFailed: number;
  };

  const [savingSnippets, setSavingSnippets] = useState(false);
  const [bgTrimProgress, setBgTrimProgress] = useState<BackgroundTrimProgress | null>(null);
  const bgTrimQueueRef = useRef<BackgroundTrimEntry[][]>([]);
  const bgTrimRunningRef = useRef(false);
  const bgTrimEpochRef = useRef(0);
  const bgTrimSaveRef = useRef<Promise<void> | null>(null);
  const extractingRef = useRef(false);
  const extractWaitersRef = useRef<(() => void)[]>([]);

  const releaseExtractPause = () => {
    extractingRef.current = false;
    const waiters = extractWaitersRef.current.splice(0);
    for (const wake of waiters) wake();
  };

  const waitWhileExtracting = async () => {
    if (!extractingRef.current) return;
    await new Promise<void>((resolve) => {
      extractWaitersRef.current.push(resolve);
    });
  };

  const runMobileBackgroundTrimQueue = async () => {
    if (bgTrimRunningRef.current) return;
    bgTrimRunningRef.current = true;
    setSavingSnippets(true);
    try {
      while (bgTrimQueueRef.current.length > 0) {
        const batch = bgTrimQueueRef.current.shift()!;
        const epoch = bgTrimEpochRef.current;
        const progress: BackgroundTrimProgress = {
          total: batch.length, processed: 0, saved: 0, saveFailed: 0, skipped: 0, importFailed: 0,
        };
        setBgTrimProgress({ ...progress });
        for (const job of batch) {
          if (epoch !== bgTrimEpochRef.current) break;
          if (job.kind === "trim") {
            const waitIfPaused = async () => {
              while ((composingRef.current || extractingRef.current) && epoch === bgTrimEpochRef.current) {
                if (extractingRef.current) await waitWhileExtracting();
                else await waitWhileComposing(false);
              }
              if (epoch !== bgTrimEpochRef.current) throw new Error("Background video save cancelled");
            };
            const saved = new Set<string>();
            try {
              await waitIfPaused();
              await trimClipVideosForMobile(job.videoUrl, job.clips, undefined, {
                fastMode: job.quality === "standard", sourceFile: job.sourceFile,
                waitIfPaused,
                onClipReady: async (updated) => {
                  if (epoch !== bgTrimEpochRef.current) {
                    if (updated.clipVideoUrl) URL.revokeObjectURL(updated.clipVideoUrl);
                    return;
                  }
                  const saving = saveClipSnippet(updated);
                  bgTrimSaveRef.current = saving.then(() => undefined, () => undefined);
                  const currentSave = bgTrimSaveRef.current;
                  try {
                    if (!await saving) {
                      if (updated.clipVideoUrl) URL.revokeObjectURL(updated.clipVideoUrl);
                      return;
                    }
                    saved.add(updated.id);
                  } catch (err) {
                    console.warn("IDB save clip snippet failed:", err);
                    if (updated.clipVideoUrl) URL.revokeObjectURL(updated.clipVideoUrl);
                    return;
                  } finally {
                    if (bgTrimSaveRef.current === currentSave) bgTrimSaveRef.current = null;
                  }
                  if (epoch !== bgTrimEpochRef.current) {
                    if (updated.clipVideoUrl) URL.revokeObjectURL(updated.clipVideoUrl);
                    return;
                  }
                  setClips((prev) =>
                    prev.map((c) => c.id === updated.id ? {
                      ...c,
                      clipVideoBlob: updated.clipVideoBlob,
                      clipVideoUrl: updated.clipVideoUrl,
                      clipVideoOffsetSec: updated.clipVideoOffsetSec,
                    } : c)
                  );
                },
              });
            } catch (err) {
              if (epoch === bgTrimEpochRef.current) console.warn("Background video save failed:", err);
            } finally {
              if (job.releaseUrl) URL.revokeObjectURL(job.videoUrl);
            }
            if (epoch !== bgTrimEpochRef.current) break;
            if (saved.size === job.clips.length) progress.saved++;
            else progress.saveFailed++;
          } else if (job.kind === "importFailed") {
            progress.importFailed++;
          } else {
            progress.skipped++;
          }
          progress.processed++;
          setBgTrimProgress({ ...progress });
        }
      }
    } finally {
      bgTrimRunningRef.current = false;
      setSavingSnippets(false);
    }
  };

  const releaseComposePause = () => {
    encodingMvRef.current = false;
    composingRef.current = false;
    const waiters = composeWaitersRef.current.splice(0);
    for (const wake of waiters) wake();
  };

  const waitWhileComposing = async (showImportStatus = true) => {
    if (!composingRef.current) return;
    if (showImportStatus) setExtractProgress((prev) =>
      prev ? { ...prev, msg: "曲・MV作成を優先中（完了後に動画取り込みを自動再開します）" } : prev
    );
    await new Promise<void>((resolve) => {
      composeWaitersRef.current.push(resolve);
    });
  };

  // Curate (opt-out)
  const [filterStatus, setFilterStatus] = useState<"approved" | "rejected">("approved");
  const [filterSpeaker, setFilterSpeaker] = useState<"baby" | "family" | "unknown">("baby");
  const [previewingId, setPreviewingId] = useState<string | null>(null);
  const previewAudioRef = useRef<HTMLAudioElement | null>(null);

  // 起動時にブラウザ内 IndexedDB から動画参照・声・曲＆MVを自動復元
  useEffect(() => {
    let alive = true;
    loadAllLocalData()
      .then(({ videos: v, clips: c, songs: s, legacyBlobBytes: lBytes, needsVideoPermission: needsPerm, dirHandle }) => {
        if (!alive) return;
        if (v.length) setVideos(v);
        if (c.length) setClips(c);
        if (s.length) setTab("album");
        else if (c.some(isApprovedBabyVoice)) setTab("compose");
        if (s.length) setSongs(s);
        setLegacyBlobBytes(lBytes);
        setNeedsVideoPermission(needsPerm);
        setSavedDirHandle(dirHandle);
      })
      .catch((err) => {
        console.warn("IndexedDB load failed:", err);
      })
      .finally(() => { if (alive) setStorageReady(true); });
    return () => {
      alive = false;
    };
  }, []);

  /** Restore permission only. Do not hydrate or read originals here. */
  const ensureVideoAccess = async () => {
    if (!savedDirHandle || !needsVideoPermission) return;
    try {
      const perm = await (
        savedDirHandle as unknown as { requestPermission?: (opts: { mode: string }) => Promise<string> }
      ).requestPermission?.({ mode: "read" });
      if (perm === "granted") setNeedsVideoPermission(false);
    } catch {
      // Saved video snippets can still be used without folder access.
    }
  };

  async function openSourceForUse(v: SourceVideo): Promise<SourceVideo> {
    // A persisted blob or a manually supplied File is an immutable snapshot.
    // A live handle is always checked again, never cached by timestamp or size.
    if (!v.handle && v.file && v.objectUrl) return v;
    const stored = await readLegacyOriginal(v.id);
    if (stored) return { ...v, file: stored, objectUrl: URL.createObjectURL(stored) };
    if (!v.handle || !v.fingerprint) throw new Error("元動画を個別に再接続してください。");
    const file = await openVideoFile(v.handle);
    if (!(await matchesSourceFingerprint(file, v.fingerprint))) throw new Error("元動画と一致しません。");
    return { ...v, file, objectUrl: URL.createObjectURL(file) };
  }

  const handleStripLegacyBlobs = async () => {
    if (extracting || composing) return;
    if (!window.confirm("ブラウザ内にコピー保存されていた旧方式の動画本体だけを削除して、Macの空き容量を解放しますか？（抽出済みの声や作った曲は消えません）")) {
      return;
    }
    const freed = await stripLegacyVideoBlobs();
    setLegacyBlobBytes(0);
    const gb = (freed / (1024 * 1024 * 1024)).toFixed(2);
    const mb = Math.round(freed / (1024 * 1024));
    setInfo(`旧方式の動画コピー（約 ${freed > 1e9 ? `${gb} GB` : `${mb} MB`}）を解放しました！今後は動画本体をコピーせず参照だけで動作します。`);
  };

  const approvedClips = clips.filter((c) => c.status === "approved");
  const babyApprovedCount = approvedClips.filter(isApprovedBabyVoice).length;
  const firstMvPending = songs.length === 0 && (
    babyApprovedCount === 0 || firstImportActive || firstMvFailed ||
    pendingAutoCompose || autoComposing
  );
  // A running intake batch outlives the first composition. Once a song exists
  // (including on restore), never let that batch resurrect the onboarding UI.
  const showFirstMvProgress = firstMvPending && (firstMvFailed || pendingAutoCompose || firstImportActive ||
    autoComposing || (tab === "ingest" && !extracting && !composing));
  const fileCountLabel = extractProgress?.total
    ? `${extractProgress.processed ?? 0}/${extractProgress.total}本 処理済み`
    : undefined;
  const extractPercent = extractProgress?.total
    ? Math.floor((extractProgress.processed ?? 0) * 100 / extractProgress.total)
    : extractProgress?.pct ?? 0;
  const importPhaseLabel = extractProgress?.mode === "fast" ? "高速取り込み"
    : extractProgress?.mode === "normal" ? "通常取り込み" : "動画を取り込み中";
  const firstVoiceProgress = Math.min(FIRST_MV_VOICE_GOAL, babyApprovedCount);
  const firstMvProgress = composeStatus
    ? FIRST_MV_COLLECTION_SHARE + Math.round(composeStatus.pct * (99 - FIRST_MV_COLLECTION_SHARE) / 100)
    : firstMvFailed ? failedFirstMvProgress : Math.max(firstImportActive ? initialProgress : 0, Math.floor(firstVoiceProgress / FIRST_MV_VOICE_GOAL * FIRST_MV_COLLECTION_SHARE));
  const firstMvLabel = firstMvFailed ? (firstAssetFailure
    ? autoResumeFirstSong ? "この画面を開き、通信が戻ると作曲を一度だけ再試行します。" : "取り込んだ声は保存済みです。"
    : "最初のMVを作れませんでした。もう一度試せます。")
    : composeStatus?.msg ?? (pendingAutoCompose ? "最初の一曲を作る準備中…" : "子どもの声を集める");
  const matchesComposeScope = (c: VoiceClip) =>
    c.status === "approved" && (c.speakerType === "baby" ||
      (customSettings && voiceScope === "with_family" && c.speakerType === "family"));
  const retryFirstMv = () => {
    if (babyApprovedCount === 0 || extracting || composingRef.current) return;
    setFirstMvFailed(false);
    setFirstAssetFailure(false);
    setAutoResumeFirstSong(false);
    automaticResumeUsed.current = true;
    composingRef.current = true;
    setPendingAutoCompose(true);
  };
  const scopedApprovedCount = clips.filter(matchesComposeScope).length;
  const canUse2x2 = scopedApprovedCount >= 4;
  const effectiveMvLayout: MvLayout = mvLayout === "grid_2x2" && canUse2x2 ? "grid_2x2" : "single";
  const featured = songs.find(s => s.id === albumSelection) ?? songs[0];
  const pastSongs = songs.filter(s => s.id !== featured?.id);

  const handleFiles = async (fileList: FileList | null, recent = 0) => {
    activeInputCloseRef.current?.();
    if (!fileList || fileList.length === 0) return;
    const files = Array.from(fileList)
      .filter(isVideo)
      .map((file) => ({ file }));
    if (files.length === 0) {
      setError("動画ファイル（MP4 / MOV / WebM）を選択してください。");
      return;
    }
    if (!recent) return handleFileArray(files);
    const release = acquirePicker();
    if (!release) return;
    const errors: string[] = [];
    let ordered: ImportItem[];
    setCameraStatus(`新しい動画を確認中… (${files.length}本)`);
    try { ordered = await newestFirst(files, errors, setCameraStatus); }
    finally { release(); setCameraStatus(""); }
    if (!ordered.length) return setError(errors[0] || "動画を確認できませんでした。");
    await handleFileArray(ordered, errors, performance.now(), recent, true);
  };

  const handleFileArray = async (items: ImportItem[], errors: string[] = [], started = performance.now(), recent = 0, fromFolder = false) => {
    if (items.length === 0 || extractingRef.current || composingRef.current || pickerLockRef.current) return;

    const firstImport = songs.length === 0 && babyApprovedCount === 0;
    const target = Math.min(recent || items.length, items.length);
    const batch = ++activeBatch.current;
    autoEligible.current = firstImport;
    timing.current = { start: started, marks: {} };
    setMetrics({});
    setExportStats(null);
    setInitialProgress(0);
    if (firstImport) {
      void warmYamnet().then(() => {
        if (batch === activeBatch.current) setInitialProgress(v => Math.max(1, v));
      }).catch(() => {}); // the extractor retries failed initialization
    }
    setFirstResult(null);
    setFirstImportActive(firstImport);
    setFirstMvFailed(false);
    setFirstAssetFailure(false);
    setAutoResumeFirstSong(false);
    automaticResumeUsed.current = false;
    setError(null);
    setInfo(null);
    extractingRef.current = true;
    setExtracting(true);
    setExtractProgress({
      pct: 2,
      msg: `${recent ? "最大" : "全"} ${target}本 の動画を取り込み準備中...`,
      processed: 0,
      total: target,
      mode: "normal",
      foundVoices: 0,
    });
    if (typeof window !== "undefined") {
      window.scrollTo({ top: 0, behavior: "smooth" });
    }
    let babiesFound = 0, familyFound = 0;
    let succeeded = 0, failed = 0, skipped = 0, reconnected = 0;
    const perfTotals = { fingerprintMs: 0, openMs: 0, audioReadMs: 0, yamnetMs: 0, ubenwaMs: 0, ubenwaCalls: 0, saveMs: 0 };
    const failureDetails = [...errors];
    const backgroundBatch = Array.from({ length: isMobile ? items.length : 0 },
      (): BackgroundTrimEntry => ({ kind: "skip" }));
    if (!bgTrimRunningRef.current) setBgTrimProgress(null);
    let autoMoved = false;
    const knownSources = new Map(videos.filter((v) => v.fingerprint).map((v) => [v.fingerprint!, v]));
    const knownSizes = new Set<number>();
    for (const v of videos) {
      const size = Number(v.fingerprint?.split(":")[1]);
      if (Number.isFinite(size) && size > 0) knownSizes.add(size);
    }


    let next: ReturnType<typeof prepareImport> | undefined;
    const createFirst = async () => {
      await checkpoint();
      if (document.hidden) await new Promise<void>(resolve => {
        const onReturn = () => {
          if (document.hidden) return;
          document.removeEventListener("visibilitychange", onReturn);
          resolve();
        };
        document.addEventListener("visibilitychange", onReturn);
      });
      autoMoved = true;
      autoEligible.current = false;
      composingRef.current = true;
      setPendingAutoCompose(true);
      await waitWhileComposing(false);
    };
    try {
      let i = 0;
      for (; i < items.length && succeeded < target; i++) {
        const count = recent ? succeeded : i;
        const alreadyDone = skipped + reconnected;
        const checkingOnly = Boolean(recent && succeeded === 0 && alreadyDone > 0);
        const progressProcessed = checkingOnly ? i : count;
        const progressTotal = checkingOnly ? items.length : target;
        await checkpoint();
        await waitWhileComposing();
        const { file, handle } = items[i];
        const name = file?.name ?? handle?.name ?? "動画";
        const basePct = Math.round((progressProcessed / Math.max(1, progressTotal)) * 100);
        setExtractProgress({
          pct: Math.max(2, basePct),
          msg: checkingOnly
            ? `確認中 (${i + 1}/${items.length}本 · 取り込み済み ${alreadyDone}本スキップ) ${name}`
            : `[${count + 1}/${target}] ${name} を読み込み・重複確認中…`,
          processed: progressProcessed,
          total: progressTotal,
          mode: "normal",
          foundVoices: babiesFound + familyFound,
        });
        try {
          const fpStart = performance.now();
          const prepared = await (next ?? prepareImport(items[i], knownSizes));
          perfTotals.fingerprintMs += performance.now() - fpStart;
          next = undefined;
          if (prepared.kind === "ignore") continue;
          if (prepared.kind === "error") throw prepared.error;
          const { file: f, fingerprint, prefetched } = prepared;
          setInitialProgress(2);
          let existing = knownSources.get(fingerprint);
          if (!existing) {
            if (videos.some((v) => v.fingerprint?.startsWith(`v2:${f.size}:`))) {
              existing = knownSources.get(await v2SourceFingerprint(f));
            }
            if (!existing && videos.some((v) => v.fingerprint?.startsWith(`v1:${f.size}:`))) {
              existing = knownSources.get(await fullSourceFingerprint(f));
            }
          }
          if (existing) {
            if (!existing.file || !existing.objectUrl) {
              const next = await bindSource(existing, f, fingerprint, handle);
              knownSources.set(fingerprint, next);
              reconnected++;
            } else {
              skipped++;
            }
            continue;
          }
          if (i + 1 < items.length && succeeded + 1 < target) next = prepareImport(items[i + 1], knownSizes);
          const { video, clips: extractedClips, breakdown } = await extractBabyVoicesFromVideo(
            f,
            (msg) => {
              setExtractProgress({
                pct: Math.min(98, basePct + Math.round(45 / target)),
                msg: `[${count + 1}/${target}] ${msg}`,
                processed: count,
                total: target,
                mode: "normal",
                foundVoices: babiesFound + familyFound,
              });
            },
            undefined,
            handle,
            undefined,
            prefetched
          );
          perfTotals.openMs += breakdown.openMs;
          perfTotals.audioReadMs += breakdown.audioReadMs;
          perfTotals.yamnetMs += breakdown.yamnetMs;
          perfTotals.ubenwaMs += breakdown.ubenwaMs;
          perfTotals.ubenwaCalls += breakdown.ubenwaCalls;
          // 1パスで完結させ、声の抽出結果を即座に保存＆作曲可能にする（2周目の通常取り込みは廃止）。
          // スマホ用の永続動画断片切り出しは取り込み完了後に裏で1回だけ非同期保存する。
          const newClips = extractedClips;
          video.fingerprint = fingerprint;
          const saveStart = performance.now();
          try {
            await saveVideoAndClips(video, newClips);
          } catch (error) {
            if (video.objectUrl) URL.revokeObjectURL(video.objectUrl);
            for (const clip of newClips) URL.revokeObjectURL(clip.wavUrl);
            throw error;
          }
          perfTotals.saveMs += performance.now() - saveStart;
          setVideos((prev) => [...prev, video]);
          setClips((prev) => [...prev, ...newClips]);
          knownSources.set(fingerprint, video);
          knownSizes.add(f.size);
          // 取り込み後に裏で1回だけスマホ用動画断片を永続保存（取り込み中・曲作成中は一時停止）
          if (isMobile && newClips.length > 0 && video.objectUrl) {
            backgroundBatch[i] = { kind: "trim", videoUrl: video.objectUrl, sourceFile: video.file, clips: newClips, quality: mvQuality };
          }
          succeeded++;
          babiesFound += newClips.filter((c) => c.status === "approved" && c.speakerType === "baby").length;
          familyFound += newClips.filter((c) => c.status === "approved" && c.speakerType === "family").length;

          setExtractProgress({
            pct: Math.min(99, Math.round(((count + 1) / target) * 100)),
            msg: `[${count + 1}/${target}] ${f.name} 完了（声 ${babiesFound + familyFound}件 発見）`,
            processed: recent ? succeeded : i + 1,
            total: target,
            mode: "normal",
            foundVoices: babiesFound + familyFound,
          });

          // 1パス完結のため、取り込み中の個別切り出しキュー投入は行わず、取り込み完了後にまとめて裏保存する
          if (recent) backgroundBatch.length = succeeded + skipped + reconnected + failed;
          if (firstImport && !autoMoved && !autoComposedRef.current &&
              babyApprovedCount + babiesFound >= FIRST_MV_VOICE_GOAL) {
            mark("5件保存");
            await createFirst();
          }
        } catch (e) {
          failed++;
          if (isMobile) backgroundBatch[i] = { kind: "importFailed" };
          console.error(e);
          failureDetails.push(`${name}: ${e instanceof Error ? e.message : String(e)}`);
        } finally {
          // Include skips, reconnects and failures. Successful imports publish
          // their completion earlier so a pause for composition keeps the count.
          const checkedCount = i + 1;
          const onlySkippedSoFar = Boolean(recent && succeeded === 0 && (skipped + reconnected) > 0);
          setExtractProgress((prev) => prev ? {
            ...prev,
            processed: onlySkippedSoFar ? checkedCount : (recent ? succeeded : checkedCount),
            total: onlySkippedSoFar ? items.length : target,
          } : prev);
        }
        // バックグラウンド処理中もUI操作を滑らかに保つため1フレーム譲る
        await new Promise((r) => setTimeout(r, 0));
      }
      if (recent) {
        if (isMobile) backgroundBatch.length = i;
        const left = i < items.length ? items.slice(i) : [];
        remainingRecentItemsRef.current = left;
        setRemainingRecentCount(left.length);
        setAllFolderVideosImported(left.length === 0 && failed === 0 && (succeeded + skipped + reconnected) > 0);
      } else if (fromFolder) {
        remainingRecentItemsRef.current = [];
        setRemainingRecentCount(0);
        if (failed === 0 && (succeeded + skipped + reconnected) > 0) setAllFolderVideosImported(true);
      }
      if (firstImport && !autoMoved && !autoComposedRef.current && babiesFound > 0) await createFirst();
      if (!succeeded && !reconnected && !skipped && !failed) {
        setError(isAndroid
          ? "動画がありません。Android端末の DCIM → Camera の動画を選択してください。"
          : "動画がありません。動画ファイル（MP4 / MOV）を選択してください。");
      }
      if (firstImport && !autoMoved && babyApprovedCount + babiesFound === 0) {
        if (succeeded || reconnected || skipped) setFirstResult("checked");
        else if (failureDetails.length) setFirstResult("failed");
      }
      if (failureDetails.length) {
        const remaining = Math.max(0, failureDetails.length - 5);
        setError(`読み込めなかった動画: ${failureDetails.slice(0, 5).join(" / ")}${remaining ? ` / ほか${remaining}本` : ""}`);
      }
      const details = [
        succeeded && `${succeeded}本を取り込みました`, babiesFound && `子どもの声 ${babiesFound}件`,
        familyFound && `家族の声 ${familyFound}件`, reconnected && `${reconnected}本を再接続`,
        skipped && `${skipped}本は取り込み済み`, failed && `${failed}本は読み込み失敗`
      ].filter(Boolean).join(" · ");
      const allAlreadyImported = !succeeded && !failed && (skipped + reconnected) > 0;
      const doneProcessed = allAlreadyImported ? (skipped + reconnected) : (recent ? succeeded : items.length);
      const doneTotal = allAlreadyImported ? (skipped + reconnected) : (recent ? Math.max(succeeded, 1) : target);
      setExtractProgress({
        pct: 100,
        msg: allAlreadyImported ? "すべての動画は取り込み済みでした。" : "取り込み処理が終了しました。",
        processed: doneProcessed,
        total: doneTotal,
        mode: "normal",
        foundVoices: babiesFound + familyFound,
      });
      setMetrics((prev) => ({
        ...prev,
        "指紋チェック": perfTotals.fingerprintMs,
        "MP4解析": perfTotals.openMs,
        "音声読込・変換": perfTotals.audioReadMs,
        "YAMNet解析": perfTotals.yamnetMs,
        [`Ubenwa判定(${perfTotals.ubenwaCalls}回)`]: perfTotals.ubenwaMs,
        "DB保存": perfTotals.saveMs,
      }));
      const perfSummary = succeeded > 0
        ? `（内訳: 読込 ${(perfTotals.audioReadMs / 1000).toFixed(1)}s / YAMNet ${(perfTotals.yamnetMs / 1000).toFixed(1)}s / Ubenwa ${(perfTotals.ubenwaMs / 1000).toFixed(1)}s / 指紋 ${(perfTotals.fingerprintMs / 1000).toFixed(1)}s）`
        : "";
      // A later background import completion must not overwrite the result of
      // the first MV (or reselect the composer and shift its player).
      if (!firstImport || !autoMoved) {
        setInfo(allAlreadyImported
          ? `新しい動画はありません（全${skipped + reconnected}本は取り込み済みです）。`
          : details + (perfSummary ? " " + perfSummary : ""));
      }
    } finally {
      resumeQueue();
      releaseExtractPause();
      setExtracting(false);
      setFirstImportActive(false);
      setTimeout(() => { if (activeBatch.current === batch) setExtractProgress(null); }, 4000);
      if (backgroundBatch.some((entry) => entry.kind === "trim")) {
        bgTrimQueueRef.current.push(backgroundBatch);
        void runMobileBackgroundTrimQueue();
      }
    }
  };

  async function bindSource(v: SourceVideo, file: File, fingerprint: string, handle?: FileSystemFileHandle) {
    const nextHandle = handle ?? v.handle;
    const needsPersist = v.fingerprint !== fingerprint || (Boolean(handle) && handle !== v.handle);
    const next = { ...v, file, fingerprint, handle: nextHandle, objectUrl: "" };
    if (needsPersist) await saveVideoAndClips(next, []);
    next.objectUrl = URL.createObjectURL(file);
    setVideos((prev) => prev.map((source) => source.id === v.id ? next : source));
    return next;
  }

  const reconnectOne = async (v: SourceVideo, file?: File) => {
    if (!file || extracting || composing) return;
    setExtracting(true);
    setError(null);
    setInfo(null);
    try {
      if (!file.size) throw new Error("動画データが空でした。");
      const fingerprint = await sourceFingerprint(file);
      const stored = await readLegacyOriginal(v.id);
      const expected = v.fingerprint ?? (stored ? await sourceFingerprint(stored) : undefined);
      if (!expected) {
        throw new Error("以前の記録には元動画の照合情報がありません。既存の声は残したまま、元動画を新規に取り込んでください。");
      }
      if (!(await matchesSourceFingerprint(file, expected))) throw new Error("選んだファイルは元の動画と一致しません。");
      // A retained legacy blob already provides this exact original; never overwrite it.
      if (!stored) await bindSource(v, file, fingerprint);
      setInfo(stored ? `${v.name} は保存済みの元動画と一致しました。` : `${v.name} を再接続しました。抽出済みの声はそのままです。`);
    } catch (err) {
      setError(err instanceof Error ? err.message : String(err));
    } finally {
      releaseExtractPause();
      setExtracting(false);
    }
  };

  const handleCompose = async (isAuto = false) => {
    if (approvedClips.length === 0) {
      setError("使える子どもの声がありません。先に「取り込み」から動画を追加してください。");
      return;
    }
    // クリック直後のユーザー操作コンテキスト内で自動再接続を実行（別ボタン不要！）
    if (composingRef.current && !isAuto) return;
    setError(null);
    if (!isAuto) {
      setInfo(null);
      setFirstMvFailed(false);
    }
    const requested = performance.now();
    composingRef.current = true;
    setComposing(true);
    setAutoComposing(isAuto);
    setComposeStatus({ pct: 5, msg: "作曲中…" });
    if (typeof window !== "undefined") {
      window.scrollTo({ top: 0, behavior: "smooth" });
    }
    let jobProgress = 5;
    const updateComposeProgress = (pct: number, msg: string) => {
      jobProgress = Math.max(jobProgress, pct);
      setComposeStatus({ pct: jobProgress, msg });
    };

    try {
      await ensureVideoAccess();
      const composeClips = isAuto ? approvedClips.filter(isApprovedBabyVoice) : approvedClips;
      const mvLayoutToUse: MvLayout = composeMode === "baby_rap" || isMobile ? "single" : customSettings ? effectiveMvLayout : "single";
      const videoFitToUse: VideoFit = customSettings ? videoFit : isMobile ? "crop" : "fit";
      const composeStarted = performance.now();
      const song =
        composeMode === "baby_rap"
          ? await composeBabyRapInBrowser(composeClips, songs, {
              styleId: customSettings ? rapStyleId : "auto",
              patternId: customSettings ? rapPatternId : "auto",
              mvLayout: mvLayoutToUse,
              voiceScope: !isAuto && customSettings ? voiceScope : "baby_only",
              voiceVariety: customSettings ? voiceVariety : "many",
              playOrder: "random",
              videoFit: videoFitToUse,
              fastMode: mvQuality === "standard",
            })
          : await composeMelodySongInBrowser(composeClips, songs, {
              melodyId: customSettings ? melodyId : "auto",
              bandId: customSettings ? bandId : "auto",
              mvLayout: mvLayoutToUse,
              voiceScope: !isAuto && customSettings ? voiceScope : "baby_only",
              voiceVariety: customSettings ? voiceVariety : "many",
              playOrder: customSettings ? playOrder : "random",
              videoFit: videoFitToUse,
              fastMode: mvQuality === "standard",
            });
      song.mvQuality = mvQuality;

      const composed = performance.now();
      updateComposeProgress(15, "思い出MVをブラウザ内で書き出し中...");
      const opened: SourceVideo[] = [];
      try {
        const readyVideos: SourceVideo[] = [];
        const required = new Set(song.timeline.map((ev) => ev.videoId));
        // The File object captured and fingerprinted at import is a snapshot.
        // A replaced file invalidates that snapshot. Only newly opened handles
        // need a full fingerprint; never trust a new File by name or timestamp.
        const needed = videos.filter(v => required.has(v.id));
        const resolved = new Map<string, SourceVideo>();
        let cursor = 0;
        const prepare = async () => {
          while (cursor < needed.length) {
            const v = needed[cursor++];
            if (v.file && v.objectUrl && v.handle) {
              try {
                if ((await v.file.slice(0, 1).arrayBuffer()).byteLength) {
                  resolved.set(v.id, v);
                  continue;
                }
              } catch { /* changed or inaccessible snapshot: verify the handle */ }
            }
          try {
            const ready = await openSourceForUse(v);
            if (ready !== v) opened.push(ready);
            resolved.set(v.id, ready);
          } catch {
            // Use a saved snippet for the same clip, never a different original.
          }
          }
        };
        await Promise.all([prepare(), prepare()]);
        for (const v of needed) {
          const source = resolved.get(v.id);
          if (source) readyVideos.push(source);
        }
        // Resolve every used clip separately: partial original-video access must not
        // unnecessarily hide the saved snippets, or pair a voice with another video.
        // A background save can finish during audio rendering. Never wait for pending jobs.
        const usedClips = new Set(song.timeline.map(ev => ev.clipId));
        const availableClips = () => latestClips.current.filter(c => usedClips.has(c.id));
        const { song: songForMv, videos: mvVideos } = resolveMvSources(song, readyVideos, availableClips());
        if (mvVideos.length > 0) {
          encodingMvRef.current = true;
          const encodeStarted = performance.now();
          const mvExport = await buildMvInBrowser(songForMv, mvVideos, (pct, label) => {
            updateComposeProgress(Math.min(99, 15 + Math.round(pct * 0.84)), label);
          }, availableClips);
          const seconds = (ms: number) => (ms / 1000).toFixed(1);
          setExportStats({
            songId: song.id,
            label: `完成まで ${seconds(performance.now() - requested)}秒 ｜ ${mvExport.method} ｜ 開始待ち ${seconds(composeStarted - requested)}秒・作曲 ${seconds(composed - composeStarted)}秒・素材準備 ${seconds(encodeStarted - composed)}秒・書き出し ${seconds(performance.now() - encodeStarted)}秒`,
          });
          song.mp4Url = mvExport.url;
          song.mvFileExtension = mvExport.extension;
        } else {
          setInfo("音声の作曲は完了しました（元動画が未接続のためMV書き出しはスキップされました）");
        }
      } catch (mvErr) {
        console.warn("MV encoding failed, audio only:", mvErr);
        setInfo(`音声の作曲は完了しました（MV書き出しのみスキップ: ${String(mvErr)}）`);
      } finally {
        for (const source of opened) URL.revokeObjectURL(source.objectUrl);
      }

      if (isAuto && timing.current) timing.current.songId = song.id;
      setSongs((prev) => [song, ...prev]);
      setJustCreatedSong(song);
      setAutoPlaySpotlight(true);

      selectSong(null);
      setTab("album");
      if (song.mp4Url) setScrollToSongId(song.id);
      if (isAuto && song.mp4Url) {
        setInfo("最初の1曲（思い出MV）が完成しました！");
      }
      saveSongRecord(song).catch((err) => console.warn("IDB save song failed:", err));
    } catch (e) {
      const assetFailure = e instanceof CompositionAssetError;
      if (isAuto) {
        autoComposedRef.current = false;
        setFailedFirstMvProgress(FIRST_MV_COLLECTION_SHARE + Math.round(jobProgress * (99 - FIRST_MV_COLLECTION_SHARE) / 100));
        setFirstMvFailed(true);
        setFirstAssetFailure(assetFailure);
        if (assetFailure && e.transient && !canRetryCompositionAssets() && !automaticResumeUsed.current) {
          setAutoResumeFirstSong(true);
        }
      }
      console.warn("Composition failed:", e);
      setError(assetFailure
        ? "伴奏用の音源を読み込めませんでした。取り込んだ声は残っています。通信を確認して作曲を再試行してください。"
        : "曲を作れませんでした。取り込んだ声は残っています。もう一度お試しください。");
    } finally {
      setComposing(false);
      setAutoComposing(false);
      setComposeStatus(null);
      releaseComposePause();
    }
  };

  // 初回取り込みでMVを作れる状態になったら、取り込み画面のまま自動で最初の1曲を先行作成し、完成後に作曲画面へ切り替える
  useEffect(() => {
    if (!pendingAutoCompose) return;
    if (composing) return;
    setPendingAutoCompose(false);
    if (songs.length > 0 || autoComposedRef.current || babyApprovedCount === 0) {
      releaseComposePause();
      return;
    }
    autoComposedRef.current = true;
    void handleCompose(true);
  }, [pendingAutoCompose, composing, babyApprovedCount, songs.length]);

  // Only a first song interrupted while offline/hidden gets one deferred
  // retry. Do not leave import paused or loop on error.
  useEffect(() => {
    if (!autoResumeFirstSong || !canRetryCompositionAssets() || extracting ||
        composingRef.current || pickerLockRef.current || composing || pendingAutoCompose ||
        songs.length || !babyApprovedCount) return;
    automaticResumeUsed.current = true;
    setAutoResumeFirstSong(false);
    setFirstAssetFailure(false);
    setFirstMvFailed(false);
    composingRef.current = true;
    setPendingAutoCompose(true);
  }, [autoResumeFirstSong, connectionRevision, extracting, composing, pendingAutoCompose,
    pickerBusy, songs.length, babyApprovedCount]);

  const togglePreview = async (clip: VoiceClip) => {
    if (previewingId === clip.id) {
      previewAudioRef.current?.pause();
      setPreviewingId(null);
      return;
    }
    if (!previewAudioRef.current) previewAudioRef.current = new Audio();
    previewAudioRef.current.src = clip.wavUrl;
    previewAudioRef.current.onended = () => setPreviewingId(null);
    previewAudioRef.current.play().catch(() => {});
    setPreviewingId(clip.id);
  };

  const toggleClipStatus = (id: string) => {
    setClips((prev) =>
      prev.map((c) => {
        if (c.id !== id) return c;
        const next: VoiceClip = {
          ...c,
          status: c.status === "approved" ? "rejected" : "approved",
          confirmed: c.status === "approved" ? false : c.confirmed,
          manuallyEdited: true,
        };
        saveClipUpdate(next).catch(() => {});
        return next;
      })
    );
  };

  const toggleClipConfirmed = (id: string) => {
    setClips((prev) =>
      prev.map((c) => {
        if (c.id !== id) return c;
        const next: VoiceClip = { ...c, confirmed: !c.confirmed };
        saveClipUpdate(next).catch(() => {});
        return next;
      })
    );
  };

  const updateClipCategory = (id: string, category: VoiceCategory) => {
    setClips((prev) =>
      prev.map((c) => {
        if (c.id !== id) return c;
        const next: VoiceClip = { ...c, category, manuallyEdited: true };
        saveClipUpdate(next).catch(() => {});
        return next;
      })
    );
  };

  const updateClipSpeaker = (id: string, speakerType: "baby" | "family") => {
    setClips((prev) =>
      prev.map((c) => {
        if (c.id !== id) return c;
        const next: VoiceClip = { ...c, speakerType, manuallyEdited: true };
        saveClipUpdate(next).catch(() => {});
        return next;
      })
    );
  };

  const [sharingMv, setSharingMv] = useState(false);
  const [saveMenuOpen, setSaveMenuOpen] = useState(false);
  const [usedVoicesOpen, setUsedVoicesOpen] = useState(false);
  const [playedUsedVoiceIds, setPlayedUsedVoiceIds] = useState<string[]>([]);
  const [usedVoiceVideo, setUsedVoiceVideo] = useState<{
    clipId: string;
    url: string;
    startSec: number;
    revoke: boolean;
    ready: boolean;
  } | null>(null);
  const usedVoiceVideoRef = useRef<HTMLVideoElement | null>(null);
  const usedVoiceSyncTimerRef = useRef<number | null>(null);
  const usedVoiceSeekCleanupRef = useRef<(() => void) | null>(null);
  const usedVoiceRequestIdRef = useRef(0);
  const clearUsedVoiceSyncTimer = () => {
    if (usedVoiceSyncTimerRef.current !== null) {
      window.clearTimeout(usedVoiceSyncTimerRef.current);
      usedVoiceSyncTimerRef.current = null;
    }
    usedVoiceSeekCleanupRef.current?.();
    usedVoiceSeekCleanupRef.current = null;
  };
  const clearUsedVoiceVideo = () => {
    clearUsedVoiceSyncTimer();
    setUsedVoiceVideo((prev) => {
      if (prev?.revoke) URL.revokeObjectURL(prev.url);
      return null;
    });
  };
  const closeUsedVoices = () => {
    usedVoiceRequestIdRef.current++;
    setUsedVoicesOpen(false);
    setPlayedUsedVoiceIds([]);
    previewAudioRef.current?.pause();
    setPreviewingId(null);
    clearUsedVoiceVideo();
  };
  const startUsedVoicePlayback = (clipId: string, reqId: number, videoEl?: HTMLVideoElement | null) => {
    if (reqId !== usedVoiceRequestIdRef.current) return;
    clearUsedVoiceSyncTimer();
    setUsedVoiceVideo((prev) => (prev && prev.clipId === clipId ? { ...prev, ready: true } : prev));
    if (videoEl) {
      videoEl.play().catch(() => {});
    }
    const audio = previewAudioRef.current;
    if (audio && audio.paused) {
      audio.currentTime = 0;
      audio.play().catch(() => {});
    }
  };
  const toggleUsedVoicePreview = async (clip: VoiceClip) => {
    setPlayedUsedVoiceIds((prev) => (prev.includes(clip.id) ? prev : [...prev, clip.id]));
    if (previewingId === clip.id) {
      usedVoiceRequestIdRef.current++;
      clearUsedVoiceSyncTimer();
      previewAudioRef.current?.pause();
      usedVoiceVideoRef.current?.pause();
      setPreviewingId(null);
      return;
    }
    const reqId = ++usedVoiceRequestIdRef.current;
    clearUsedVoiceSyncTimer();
    if (!previewAudioRef.current) previewAudioRef.current = new Audio();
    previewAudioRef.current.pause();
    previewAudioRef.current.src = clip.wavUrl;
    previewAudioRef.current.currentTime = 0;
    previewAudioRef.current.onended = () => {
      if (reqId !== usedVoiceRequestIdRef.current) return;
      usedVoiceVideoRef.current?.pause();
      setPreviewingId(null);
    };
    setPreviewingId(clip.id);

    // すでに同じクリップの映像が開いている場合は即座に頭出しして同時再生
    if (usedVoiceVideo?.clipId === clip.id && usedVoiceVideoRef.current) {
      const el = usedVoiceVideoRef.current;
      const dur = Number.isFinite(el.duration) && el.duration > 0.1 ? el.duration : 10;
      const target = Math.max(0, Math.min(dur - 0.08, usedVoiceVideo.startSec));
      if (Math.abs(el.currentTime - target) < 0.05 && el.readyState >= 2) {
        startUsedVoicePlayback(clip.id, reqId, el);
      } else {
        const onSeeked = () => {
          usedVoiceSeekCleanupRef.current = null;
          startUsedVoicePlayback(clip.id, reqId, el);
        };
        el.addEventListener("seeked", onSeeked, { once: true });
        usedVoiceSeekCleanupRef.current = () => el.removeEventListener("seeked", onSeeked);
        el.currentTime = target;
        usedVoiceSyncTimerRef.current = window.setTimeout(() => {
          startUsedVoicePlayback(clip.id, reqId, el);
        }, 1000);
      }
      return;
    }

    clearUsedVoiceVideo();
    let videoInfo: { url: string; startSec: number; revoke: boolean } | null = null;
    if (clip.clipVideoUrl) {
      const startSec = Math.max(0, clip.startSec - (clip.clipVideoOffsetSec ?? clip.startSec));
      videoInfo = { url: clip.clipVideoUrl, startSec, revoke: false };
    } else {
      const source = videos.find((v) => v.id === clip.videoId);
      if (source?.objectUrl) {
        videoInfo = { url: source.objectUrl, startSec: clip.startSec, revoke: false };
      } else if (source) {
        try {
          await ensureVideoAccess();
          const opened = await openSourceForUse(source);
          if (opened.objectUrl) {
            videoInfo = { url: opened.objectUrl, startSec: clip.startSec, revoke: opened !== source };
          }
        } catch {
          // 映像が未接続でも音声試聴にフォールバック
        }
      }
    }

    // 非同期処理中に別の声へ切り替わった／モーダルを閉じた場合は破棄してリークを防ぐ
    if (reqId !== usedVoiceRequestIdRef.current) {
      if (videoInfo?.revoke) URL.revokeObjectURL(videoInfo.url);
      return;
    }

    if (videoInfo) {
      setUsedVoiceVideo({ clipId: clip.id, ...videoInfo, ready: false });
      // 万が一シークイベントが発火しない場合でも1.2秒後には確実に再生開始する
      usedVoiceSyncTimerRef.current = window.setTimeout(() => {
        startUsedVoicePlayback(clip.id, reqId, usedVoiceVideoRef.current);
      }, 1200);
    } else {
      previewAudioRef.current.play().catch(() => {});
    }
  };
  useEffect(() => {
    setSaveMenuOpen(false);
    closeUsedVoices();
  }, [featured?.id, tab]);
  const canShareVideo = typeof navigator !== "undefined" && typeof navigator.share === "function" && typeof navigator.canShare === "function";
  const handleShareMv = async (song: ComposedSong) => {
    if (!song.mp4Url || sharingMv) return;
    setSharingMv(true);
    try {
      const ext = song.mvFileExtension ?? "mp4";
      const mime = ext === "webm" ? "video/webm" : "video/mp4";
      const blob = await (await fetch(song.mp4Url)).blob();
      const safeName = (song.title || song.id).replace(/[\\/:*?"<>|]/g, "_").slice(0, 60);
      const file = new File([blob], `${safeName}.${ext}`, { type: mime });
      if (!navigator.canShare?.({ files: [file] })) {
        setInfo("このブラウザは動画の直接共有に対応していないため、「保存する」から動画を保存して共有してください。");
        return;
      }
      await navigator.share({
        files: [file],
        title: song.title || "コエメロ 思い出MV",
        text: "子どもの声でつくった思い出MVです",
      });
    } catch (err) {
      if (err instanceof DOMException && err.name === "AbortError") return;
      setInfo("共有を開けませんでした。「保存する」から動画を保存して送信してください。");
    } finally {
      setSharingMv(false);
    }
  };

  const deleteSong = (id: string) => {
    if (!window.confirm("この曲とMVをアルバムから削除しますか？")) return;
    const removed = songs.find((s) => s.id === id);
    if (songs.length === 1) setTab(babyApprovedCount > 0 ? "compose" : "ingest");
    setSongs((prev) => prev.filter((s) => s.id !== id));
    if (justCreatedSong?.id === id) setJustCreatedSong(null);
    if (removed) {
      if (removed.wavUrl) URL.revokeObjectURL(removed.wavUrl);
      if (removed.mp4Url) URL.revokeObjectURL(removed.mp4Url);
    }

    deleteSongRecord(id).catch(() => {});
  };

  const handleResetAllData = async () => {
    if (extracting || composing) return;
    if (!window.confirm("ブラウザ内に保存されている動画・声・曲をすべて削除しますか？")) return;
    bgTrimEpochRef.current++;
    for (const batch of bgTrimQueueRef.current) for (const job of batch) {
      if (job.kind === "trim" && job.releaseUrl) URL.revokeObjectURL(job.videoUrl);
    }
    bgTrimQueueRef.current = [];
    remainingRecentItemsRef.current = [];
    setRemainingRecentCount(0);
    setAllFolderVideosImported(false);
    setBgTrimProgress(null);
    try {
      // Let an already-started fragment write settle before clearing the store.
      setExtracting(true);
      await bgTrimSaveRef.current?.catch(() => {});
      await clearAllLocalData();
    } catch (err) {
      console.warn("IndexedDB reset failed:", err);
      setError("保存データを削除できませんでした。もう一度お試しください。");
      return;
    } finally {
      releaseExtractPause();
      setExtracting(false);
    }
    setLegacyBlobBytes(0);
    setNeedsVideoPermission(false);
    setFirstResult(null);
    setSavedDirHandle(null);
    timing.current = null;
    setMetrics({});
    setExportStats(null);
    setExtractProgress(null);
    activeBatch.current++;
    autoEligible.current = false;
    setError(null);
    setVideos([]);
    setClips([]);
    setSongs([]);
    setJustCreatedSong(null);

    setPendingAutoCompose(false);
    setFirstMvFailed(false);
    setFirstAssetFailure(false);
    setAutoResumeFirstSong(false);
    automaticResumeUsed.current = false;
    setScrollToSongId(null);
    autoComposedRef.current = false;
    setConfirmResetChecked(false);
    setSettingsOpen(false);
    setTab("ingest");
    setInfo("ブラウザ内の保存データをすべてクリアしました。");
  };

  const switchTab = (next: TabKey) => {
    if (info === "最初の1曲（思い出MV）が完成しました！") setInfo(null);
    setScrollToSongId(null);
    setAutoPlaySpotlight(false);

    if (next !== "curate") { previewAudioRef.current?.pause(); setPreviewingId(null); }
    setTab(next);
    window.scrollTo(0,0);
  };

  // The first card also holds the pickers. Only the active job needs a meter.
  const showFirstMeter = firstImportActive || composing || pendingAutoCompose || firstMvFailed;
  const settledResult = !showFirstMeter && babyApprovedCount === 0 ? firstResult : null;
  const emptyResult = settledResult === "checked";
  const failedImport = settledResult === "failed";

  const usableClips = clips.filter(c => c.status === "approved");
  const savedSnippets = usableClips.filter(c => c.clipVideoBlob?.size).length;
  const showKeepOpen = extracting || composing || pendingAutoCompose || savingSnippets;

  const [elapsed, setElapsed] = useState(0);
  const stage = composing || pendingAutoCompose ? "作曲とMVの書き出し" : extracting ? importPhaseLabel :
    savingSnippets ? "映像を保存中" : "";
  useEffect(() => {
    if (!stage || pauseState === "paused") return;
    const started = performance.now();
    setElapsed(0);
    const timer = window.setInterval(() => setElapsed(Math.floor((performance.now() - started)/1000)), 1000);
    return () => clearInterval(timer);
  }, [stage, pauseState]);
  useEffect(() => { if (!stage) setElapsed(0); }, [stage]);
  useEffect(() => {
    if (!saveMenuOpen) return;
    const previous = document.activeElement as HTMLElement | null;
    const dialog = document.querySelector<HTMLDialogElement>(".studio dialog.save-dialog");
    dialog?.showModal();
    return () => { dialog?.close(); previous?.focus(); };
  }, [saveMenuOpen]);
  useEffect(() => {
    if (!usedVoicesOpen) return;
    const previous = document.activeElement as HTMLElement | null;
    const dialog = document.querySelector<HTMLDialogElement>(".studio dialog.voices-dialog");
    dialog?.showModal();
    return () => { dialog?.close(); previous?.focus(); };
  }, [usedVoicesOpen]);
  useEffect(() => {
    if (!settingsOpen) return;
    const previous = document.activeElement as HTMLElement | null;
    const dialog = document.querySelector<HTMLDialogElement>(".studio dialog.settings-dialog");
    dialog?.showModal();
    return () => { dialog?.close(); previous?.focus(); };
  }, [settingsOpen]);
  const canPause = !composing && !pendingAutoCompose && extracting;
  const jobRunning = showKeepOpen && pauseState !== "paused";
  useEffect(() => {
    if (!jobRunning) return;
    let disposed = false;
    let unlock: (() => void) | null = null;
    const refresh = async () => {
      if (document.hidden) return;
      const release = await acquireWakeLock();
      if (disposed || document.hidden) release?.();
      else { unlock?.(); unlock = release; }
    };
    document.addEventListener("visibilitychange", refresh);
    void refresh();
    return () => {
      disposed = true;
      document.removeEventListener("visibilitychange", refresh);
      unlock?.();
    };
  }, [jobRunning]);
  const waitPanel = showKeepOpen && <aside className="session">
    <div className="session-head">
      <strong>{pauseState === "paused" ? "一時停止中" : pauseState === "pending" ? "この動画の後に停止します" : stage || "次の処理を準備中"}</strong>
      <time>{Math.floor(elapsed / 60)}分{String(elapsed % 60).padStart(2,"0")}秒 経過</time>
    </div>
    {(composing || pendingAutoCompose) && !showFirstMvProgress && (
      <>
        <div className="importing-bar-track" data-testid="compose-progress" role="progressbar"
          aria-label="作曲とMVの書き出し" aria-valuemin={0} aria-valuemax={100}
          aria-valuenow={composeStatus?.pct ?? 5} aria-valuetext={composeStatus?.msg ?? "作曲の準備中…"}>
          <div className="importing-bar-fill" style={{ width: `${composeStatus?.pct ?? 5}%` }} />
        </div>
        <div className="session-head">
          <span>{composeStatus?.msg ?? "作曲の準備中…"}</span>
          <strong>{composeStatus?.pct ?? 5}%</strong>
        </div>
      </>
    )}
    {extracting && !showFirstMvProgress && !composing && !pendingAutoCompose && extractProgress &&
      <div className="importing-bar-track" data-testid="video-import-progress" role="progressbar"
        aria-label={importPhaseLabel} aria-valuemin={0} aria-valuemax={100}
        aria-valuenow={extractPercent} aria-valuetext={fileCountLabel}>
        <div className="importing-bar-fill" style={{width: extractPercent+"%"}}/>
      </div>}
    {canPause && <div className="session-head">
      <span>{fileCountLabel}{extracting && !showFirstMvProgress ? " · "+extractPercent+"%" : ""}</span>
      <button className="btn" data-testid="pause-queue" onClick={()=>{
        if (pauseRequested.current) resumeQueue();
        else { pauseRequested.current = true; setPauseState("pending"); }
      }}>{pauseState === "paused" ? "再開する" : pauseState === "pending" ? "停止を取り消す" : "一時停止"}</button>
    </div>}
    {(tab !== "compose" && tab !== "curate" || !canPause || pauseState !== "running") && <><p>{pauseState === "paused" ? "このタブを残して、戻ったら「再開する」を押してください。開始済みの保存は続きます。" :
      composing || pendingAutoCompose ? "完成までこの画面を開いたままにしてください。" :
      "動画ごとに結果を保存します。別のアプリを開くと処理が止まることがあります。"}</p>
    <small>ページを閉じたり、再読み込みしたりしないでください。</small></>}
  </aside>;
  if (!storageReady) return <main className="app-shell" role="status">保存済みの内容を確認中…</main>;

  const busy = extracting || composing || pickerBusy || pendingAutoCompose;
  const canFolder = typeof (window as any).showDirectoryPicker === "function" || "webkitdirectory" in HTMLInputElement.prototype;
  const actions = isIos ? <div className="choices">
    <button className="btn btn-primary latest" data-testid="first-mv-select-videos" disabled={busy}
      onClick={()=>void handlePickFiles()}>
      <Video size={21}/>{emptyResult ? "写真ライブラリから動画を追加" : failedImport ? "動画を選び直す" : "写真ライブラリから動画を選ぶ"}
    </button>
    <span className="hint">写真アプリから子ども・赤ちゃんの動画をまとめて選択できます</span>
    {canFolder && <div className="choice-row">
      <button className="btn" data-testid="first-mv-select-folder" disabled={busy} onClick={()=>void handlePickFolder()}>
        <FolderOpen size={19}/>ファイルアプリのフォルダから選ぶ
      </button>
    </div>}
    {cameraStatus && <span role="status">{cameraStatus}</span>}
  </div> : <div className="choices">
    {canFolder && (remainingRecentCount > 0 ? (
      <button className="btn btn-primary latest" disabled={busy} data-testid="recent-videos"
        onClick={() => {
          const rest = remainingRecentItemsRef.current;
          if (rest.length > 0) void handleFileArray(rest, [], performance.now(), limit, true);
          else void handlePickFolder(savedDirHandle ?? undefined, limit);
        }}>
        <History size={21}/>{remainingRecentCount >= limit ? `次の${limit}本を取り込む` : `残りの${remainingRecentCount}本を取り込む`}
      </button>
    ) : (
      <button className="btn btn-primary latest" disabled={busy} data-testid="recent-videos"
        onClick={()=>void handlePickFolder(savedDirHandle ?? undefined,limit)}>
        <History size={21}/>{allFolderVideosImported
          ? `新しい動画を確認する（最大${limit}本）`
          : videos.length > 0
            ? `新しい動画を取り込む（最大${limit}本）`
            : `最新${limit}本を取り込む`}
      </button>
    ))}
    {canFolder && <span className="hint">{remainingRecentCount > 0
      ? `同じフォルダの残り ${remainingRecentCount}本 から続けて取り込みます（再選択不要）`
      : allFolderVideosImported
        ? `このフォルダの動画はすべて取り込み済みです（保存済み ${videos.length}本）。新しく撮影した動画があるときに確認できます`
        : savedDirHandle
          ? `「${savedDirHandle.name}」から取り込み済みを除いて追加`
          : videos.length > 0
            ? isAndroid
              ? `取り込み済み ${videos.length}本は自動でスキップします。新しい動画を追加するときにフォルダ（DCIM → Camera）を選択してください`
              : `取り込み済み ${videos.length}本は自動でスキップします。新しい動画を追加したいときにフォルダを選択してください`
            : isAndroid
              ? `初回はカメラのフォルダ（Android: DCIM → Camera）を選択。※「多数のファイルをアップロード」と出ても外部送信ゼロ・端末内で最新${limit}本だけ読み込みます`
              : "初回は動画の入ったフォルダを選択（写真・Googleドライブ・iCloudなど）"}</span>}
    <div className="choice-row">
      {canFolder && <button className="btn" data-testid="first-mv-select-folder" disabled={busy} onClick={()=>void handlePickFolder()}><FolderOpen size={19}/>フォルダから選ぶ</button>}
      <button className="btn" data-testid="first-mv-select-videos" disabled={busy} onClick={()=>void handlePickFiles()}><Video size={19}/>{emptyResult ? "子どもの動画を追加する" : failedImport ? "動画を選び直す" : "動画を選ぶ"}</button>
    </div>
    {cameraStatus && <span role="status">{cameraStatus}</span>}
    {isAndroid && <button className="text-link" disabled={busy} onClick={pickFromStorage}><span>端末のファイルから複数選択</span></button>}
    {savedDirHandle && <button className="text-link" disabled={busy} onClick={()=>void handlePickFolder(savedDirHandle)}>前回のフォルダから追加（重複を除く）</button>}
  </div>;
  const quality = <details className="quality">
    <summary><SlidersHorizontal size={16}/>取り込み・画質設定　{mvQuality === "standard" ? "標準画質" : "高画質"} · {limit}本</summary>
    <div className="options">
      <label>最新動画の上限 <select className="select-box" value={limit} disabled={busy} onChange={e=>{
        setLimit(Number(e.target.value)); try { localStorage.setItem("babybeat.recent",e.target.value); } catch {}
      }}>{[10,30,50,100].map(n=><option key={n} value={n}>{n}本</option>)}</select></label>
      <p className="subtle">カメラのファイル名から日時を読み取り、分からない場合は更新日時で並べます。すべて取り込むには「フォルダから選ぶ」を使います。</p>
            <div className="seg-group" title="標準画質は480×480・15fps（スマホ向け）、高画質は960×960・24fps（PC向け）で書き出します">
              <button
                type="button"
                className={`seg-btn ${mvQuality === "standard" ? "active" : ""}`}
                onClick={() => setMvQuality("standard")}
                disabled={extracting || composing}
              >
                ⚡ 標準画質（軽量）
              </button>
              <button
                type="button"
                className={`seg-btn ${mvQuality === "high" ? "active" : ""}`}
                onClick={() => setMvQuality("high")}
                disabled={extracting || composing}
              >
                🎬 高画質（PC向け）
              </button>
            </div>

      <p className="subtle">{mvQuality === "standard" ? "480×480・15fps で軽快に書き出します（スマホにおすすめ）。" : "高解像度・24fps でくっきり書き出します（PCのデフォルト設定）。"}</p>
    </div>
  </details>;
  const cover = <div className={showFirstMeter && !firstMvFailed ? "sleeve spinning" : "sleeve"} aria-hidden="true"><i/><img src="/album-cover.svg" alt=""/></div>;
  const nav = ([["album","アルバム",Disc3],["ingest","取り込み",FolderOpen],["compose","曲をつくる",Music2],["curate","声の整理",Mic2]] as const);
  const hasLibrary = !!(songs.length || clips.length || videos.length);
  return ( <div className={'app-shell studio '+(hasLibrary?'library ':'')+tab}>
    <header className="mast">
      <button className="brand-home" onClick={()=>switchTab(songs.length?"album":"ingest")}><i aria-hidden="true"><Music2 size={18}/></i><span>コエ<em>メロ</em></span></button>
      <span className="local"><Lock size={14}/>端末内で作成</span>
      <button className="prefs" onClick={()=>{setConfirmResetChecked(false);setSettingsOpen(true)}} aria-label="設定を開く"><Settings size={21}/></button>
    </header>
    {hasLibrary && <nav className="dock" aria-label="メイン">{nav.map(([key,label,Icon])=>
      <button className={'nav-tab '+(tab===key?'active':'')} key={key} aria-current={tab===key?"page":undefined} onClick={()=>switchTab(key)}><Icon size={21}/>{label}</button>
    )}</nav>}
    <main className="workspace">
    {error && <div role="alert" className="alert-banner alert-error">{error}</div>}
    {tab === "album" && featured && <section className="record">
      <div className="feature">
                {featured.mp4Url ? (
                  <video
                    key={`mv-${featured.id}`}
                    ref={completedMvRef}
                    onCanPlay={() => timing.current?.songId === featured.id && mark("MV再生可能")}
                    onPlaying={() => timing.current?.songId === featured.id && mark("MV再生開始")}
                    data-testid="completed-mv-player"
                    className="mv-video"
                    playsInline
                    controls
                    autoPlay={autoPlaySpotlight}
                    onPlay={() => setAutoPlaySpotlight(false)}
                    src={featured.mp4Url}
                  />
                ) : (
                  <audio
                    key={`aud-${featured.id}`}
                    className="audio-el"
                    controls
                    autoPlay={autoPlaySpotlight}
                    onPlay={() => setAutoPlaySpotlight(false)}
                    src={featured.wavUrl}
                  />
                )}

      </div>
      <div className="caption">
        <span className="eyebrow">{featured.mode === "baby_rap" ? "キッズラップ" : "童謡"}　·　{Math.round(featured.durationSec)}秒</span>
        <h1>{featured.title}</h1>
        <div className="subtle caption-meta">
          <span>{featured.createdAt ? new Date(featured.createdAt).toLocaleDateString("ja-JP") : "作成した曲"}</span>
          <span aria-hidden="true">·</span>
          <button
            type="button"
            className="voice-count-btn"
            onClick={() => {
              completedMvRef.current?.pause();
              setUsedVoicesOpen(true);
            }}
          >
            <Mic2 size={14}/>声 {(featured.usedClipIds ?? []).length}件を確認
          </button>
        </div>
        <div className="save-actions">
          {featured.mp4Url && canShareVideo && (
            <button
              type="button"
              className="btn btn-primary"
              disabled={sharingMv}
              onClick={() => { setSaveMenuOpen(false); void handleShareMv(featured); }}
            >
              <Share2 size={18}/>{sharingMv ? "準備中…" : "シェアする"}
            </button>
          )}
          {featured.mp4Url ? (
            <button
              type="button"
              className={canShareVideo ? "btn" : "btn btn-primary"}
              aria-expanded={saveMenuOpen}
              onClick={() => setSaveMenuOpen((prev) => !prev)}
            >
              <Download size={18}/>保存する
            </button>
          ) : (
            <a className="btn btn-primary" download={featured.id + ".wav"} href={featured.wavUrl}>
              <Download size={18}/>保存する
            </a>
          )}
        </div>
        {saveMenuOpen && featured.mp4Url && (
          <dialog
            className="modal-backdrop save-dialog"
            onCancel={() => setSaveMenuOpen(false)}
            onClick={() => setSaveMenuOpen(false)}
            role="dialog"
            aria-modal="true"
            aria-label="保存形式を選ぶ"
          >
            <div className="modal-card save-modal-card" onClick={(e) => e.stopPropagation()}>
              <div className="modal-head">
                <h2 className="panel-title">保存形式を選ぶ</h2>
                <button
                  type="button"
                  className="btn"
                  style={{ padding: "5px 8px" }}
                  onClick={() => setSaveMenuOpen(false)}
                  aria-label="閉じる"
                >
                  <X size={15} />
                </button>
              </div>
              <p className="subtle" style={{ marginBottom: 14 }}>
                動画（MV）か音声のどちらで保存するか選んでください。
              </p>
              <div className="save-modal-actions">
                <a
                  className="btn btn-primary"
                  download={featured.id + "." + (featured.mvFileExtension ?? "mp4")}
                  href={featured.mp4Url}
                  onClick={() => setSaveMenuOpen(false)}
                >
                  <Video size={18}/>動画を保存（{(featured.mvFileExtension ?? "mp4").toUpperCase()}）
                </a>
                <a
                  className="btn"
                  download={featured.id + ".wav"}
                  href={featured.wavUrl}
                  onClick={() => setSaveMenuOpen(false)}
                >
                  <Music2 size={18}/>音声を保存（WAV）
                </a>
              </div>
            </div>
          </dialog>
        )}
        {usedVoicesOpen && (() => {
          const ids = Array.from(new Set(
            featured.usedClipIds?.length
              ? featured.usedClipIds
              : (featured.timeline ?? []).map((e) => e.clipId)
          ));
          const clipMap = new Map(clips.map((c) => [c.id, c]));
          const usedClips = ids.map((id) => clipMap.get(id)).filter((c): c is VoiceClip => Boolean(c));
          return (
            <dialog
              className="modal-backdrop voices-dialog"
              onCancel={closeUsedVoices}
              onClick={closeUsedVoices}
              role="dialog"
              aria-modal="true"
              aria-label="この曲で使った声"
            >
              <div className="modal-card used-voices-card" onClick={(e) => e.stopPropagation()}>
                <div className="modal-head">
                  <h2 className="panel-title">この曲で使った声（{usedClips.length}件）</h2>
                  <button
                    type="button"
                    className="btn"
                    style={{ padding: "5px 8px" }}
                    onClick={closeUsedVoices}
                    aria-label="閉じる"
                  >
                    <X size={15} />
                  </button>
                </div>
                <p className="subtle" style={{ marginBottom: 12 }}>
                  再生すると映像と声を確認できます。「使わない」にすると、次に曲をつくるときから除外されます。
                </p>
                {usedClips.length === 0 ? (
                  <p className="subtle">この曲の声データは現在ブラウザ内に残っていません。</p>
                ) : (
                  <ul className="used-voices-list">
                    {usedClips.map((c) => {
                      const playing = previewingId === c.id;
                      const rejected = c.status === "rejected";
                      const confirmedPlayback = playedUsedVoiceIds.includes(c.id);
                      const activeVideo = usedVoiceVideo?.clipId === c.id ? usedVoiceVideo : null;
                      return (
                        <li key={c.id} className={rejected ? "used-voice-item rejected" : "used-voice-item"}>
                          <div className="used-voice-row">
                            <button
                              type="button"
                              className={`mini-play used-voice-play ${playing ? "playing" : ""}`}
                              onClick={() => void toggleUsedVoicePreview(c)}
                              aria-label={playing ? "試聴を停止" : "映像と声を再生"}
                            >
                              {playing ? <Square size={16} /> : <Play size={18} />}
                            </button>
                            <div className="used-voice-info">
                              <strong>{c.videoName}</strong>
                              <small>
                                {c.startSec.toFixed(1)}秒〜 · {c.durationSec.toFixed(1)}秒 · {CAT_LABELS[c.category]}
                                {rejected ? " · 次回から除外" : ""}
                              </small>
                            </div>
                            {rejected ? (
                              <button
                                type="button"
                                className="btn btn-ok used-voice-toggle"
                                onClick={() => toggleClipStatus(c.id)}
                              >
                                <ThumbsUp size={13} />戻す
                              </button>
                            ) : confirmedPlayback ? (
                              <button
                                type="button"
                                className="btn btn-no used-voice-toggle"
                                onClick={() => toggleClipStatus(c.id)}
                              >
                                <ThumbsDown size={13} />使わない
                              </button>
                            ) : null}
                          </div>
                          {activeVideo && (
                            <div className="used-voice-preview">
                              {!activeVideo.ready && <span className="used-voice-loading">映像を準備中…</span>}
                              <video
                                key={activeVideo.url + ":" + activeVideo.startSec}
                                ref={usedVoiceVideoRef}
                                className={activeVideo.ready ? "used-voice-video ready" : "used-voice-video"}
                                src={activeVideo.url}
                                muted
                                playsInline
                                preload="auto"
                                onLoadedMetadata={(e) => {
                                  const el = e.currentTarget;
                                  const dur = Number.isFinite(el.duration) && el.duration > 0.1 ? el.duration : 10;
                                  const target = Math.max(0, Math.min(dur - 0.08, activeVideo.startSec));
                                  if (target <= 0.02) {
                                    if (el.readyState >= 2) startUsedVoicePlayback(c.id, usedVoiceRequestIdRef.current, el);
                                  } else {
                                    el.currentTime = target;
                                  }
                                }}
                                onSeeked={(e) => {
                                  if (previewingId === c.id && !activeVideo.ready) {
                                    startUsedVoicePlayback(c.id, usedVoiceRequestIdRef.current, e.currentTarget);
                                  }
                                }}
                                onLoadedData={(e) => {
                                  if (previewingId === c.id && !activeVideo.ready && activeVideo.startSec <= 0.02) {
                                    startUsedVoicePlayback(c.id, usedVoiceRequestIdRef.current, e.currentTarget);
                                  }
                                }}
                                onError={() => {
                                  if (previewingId === c.id && !activeVideo.ready) {
                                    startUsedVoicePlayback(c.id, usedVoiceRequestIdRef.current);
                                  }
                                }}
                              />
                            </div>
                          )}
                        </li>
                      );
                    })}
                  </ul>
                )}
              </div>
            </dialog>
          );
        })()}
        <button className="btn again" onClick={()=>switchTab("compose")}><Plus size={18}/>もう1曲つくる</button>
        <details><summary>作品の詳細</summary>
          <p className="subtle">
            {featured.mode === "baby_rap" ? "キッズラップ" : "童謡"}
            　·　BPM {featured.bpm}
            　·　{Math.round(featured.durationSec)}秒
            　·　{(featured.mvQuality ? featured.mvQuality === "standard" : Boolean(featured.fastMode)) ? "標準画質" : "高画質"}
            　·　{featured.mvLayout === "grid_2x2" ? "2×2分割" : "1画面"}
            　·　声 {(featured.usedClipIds ?? []).length}件
            {featured.createdAt ? `　·　${new Date(featured.createdAt).toLocaleString("ja-JP", { year: "numeric", month: "2-digit", day: "2-digit", hour: "2-digit", minute: "2-digit" })}` : ""}
          </p>
          {exportStats?.songId === featured.id && <p className="subtle" data-testid="export-stats">{exportStats.label}</p>}
          <button type="button" className="text-link delete" onClick={()=>deleteSong(featured.id)}>この作品を削除</button>
        </details>
      </div>
    </section>}
    {tab === "album" && !featured && <div className="panel"><h2>最初の1曲を作りましょう</h2><button className="btn btn-primary" onClick={()=>switchTab("ingest")}>動画を取り込む</button></div>}
    {info && <div className="alert-banner alert-info"><span>{info}</span><button aria-label="お知らせを閉じる" onClick={()=>setInfo(null)}><X size={16}/></button></div>}
    {!(tab==="ingest" && showFirstMvProgress) && !(tab==="compose" && (composing || pendingAutoCompose) && !showFirstMvProgress) && waitPanel}
    {!extracting && !composing && !firstMvPending && extractProgress?.pct === 100 && fileCountLabel &&
      <div className="session" role="progressbar" aria-label={importPhaseLabel} aria-valuemin={0} aria-valuemax={100}
          aria-valuetext={fileCountLabel} aria-valuenow={100}>
        <strong>{fileCountLabel}</strong>
        <div className="importing-bar-track"><div className="importing-bar-fill" style={{width:"100%"}}/></div>
      </div>}
    {tab === "album" && pastSongs.length > 0 && <section className="tracks">
      <h2>アルバム <small>{songs.length}曲</small></h2>
      {pastSongs.map(song=><button className="track" key={song.id} onClick={()=>{selectSong(song.id);setAutoPlaySpotlight(true);window.scrollTo(0,0)}}>
        <Disc3 size={32}/><span>{song.title}<small>{new Date(song.createdAt).toLocaleDateString("ja-JP")}　·　{Math.round(song.durationSec)}秒</small></span><Play size={18}/>
      </button>)}
    </section>}

    <div className={dragging?"drag-zone over":"drag-zone"} onDragOver={e=>{e.preventDefault();setDragging(true)}} onDragLeave={()=>setDragging(false)}
      onDrop={e=>{e.preventDefault();setDragging(false);if(!busy && tab==="ingest") void handleFiles(e.dataTransfer.files)}}>
    {showFirstMvProgress && tab==="ingest" && <section className="welcome first-mv-card">
      {cover}
      <div className="welcome-copy">
          <div className="importing-live-head">
            <div style={{ flex: 1, minWidth: 0 }}>
              <span className="importing-live-badge">まずは一曲作ってみよう</span>
              <h2 className="importing-live-title" role="status">
                {failedImport ? "動画を取り込めませんでした"
                  : emptyResult ? "子どもの声が見つかりませんでした"
                  : showFirstMeter ? firstMvFailed ? "作成を再試行できます" : composing ? "思い出MVを作成中" : "声を探しています" : <>子ども・赤ちゃんの声で、<br/>世界にひとつの曲を。</>}
              </h2>
            </div>
            {showFirstMeter && <div className="importing-live-pct">{firstMvProgress}%</div>}
          </div>
          {showFirstMeter && <>
            <div className="importing-bar-track" data-testid="first-mv-progress" role="progressbar"
              aria-label="まずは一曲作ってみようができるまで" aria-valuemin={0} aria-valuemax={100}
              aria-valuenow={firstMvProgress} aria-valuetext={firstMvLabel}>
              <div className="importing-bar-fill" style={{ width: `${firstMvProgress}%` }} />
            </div>
            <div className="importing-live-meta">
              <span role="status">{firstMvLabel}</span>
              <strong>子どもの声 {firstVoiceProgress}/{FIRST_MV_VOICE_GOAL}件</strong>
            </div>
          </>}
          {failedImport ? (
            <p className="subtle">上のエラー内容を確認し、端末に保存した動画を選び直してください。</p>
          ) : emptyResult ? (
            <p className="subtle">子どもや赤ちゃんが笑ったり、おしゃべりしたりしている動画を追加してください。</p>
          ) : firstAssetFailure && extracting ? (
            <p className="subtle">動画の処理が終わると、この画面から作曲を再試行できます。動画の選び直しは不要です。</p>
          ) : !firstMvFailed && !composing && !pendingAutoCompose && (
            <p className="subtle">
              笑い声やおしゃべり{FIRST_MV_VOICE_GOAL}件で自動作成。<br/>全動画を確認したら1〜4件でも作ります。
            </p>
          )}


        {waitPanel}
        {!extracting && !composing && !pendingAutoCompose &&
          (babyApprovedCount===0 || (babyApprovedCount<FIRST_MV_VOICE_GOAL && !firstMvFailed)) && actions}
          {firstMvPending && !extracting && !composing && !pendingAutoCompose &&
            (babyApprovedCount >= FIRST_MV_VOICE_GOAL || (babyApprovedCount > 0 && firstMvFailed)) && (
            <button className="btn btn-primary first-mv-action" onClick={retryFirstMv}>
              {firstMvFailed ? "最初のMVを再作成" : "最初のMVをつくる"}
            </button>
          )}

        {!showFirstMeter && quality}
      </div>
    </section>}
    {tab==="ingest" && !firstMvPending && !extracting && <section className="panel add-videos">
      <h2>動画を追加</h2><p className="subtle">取り込み済みの動画は自動でスキップします。</p>
      {songs.length === 0 && babyApprovedCount > 0 && (
        <div style={{ marginBottom: 12 }}>
          <button className="btn btn-primary" onClick={() => switchTab("compose")}>
            <Music2 size={18} /> 取り込み済みの声（{babyApprovedCount}件）から曲をつくる
          </button>
        </div>
      )}
      {actions}{quality}
    </section>}
            <input type="file" hidden multiple ref={storageInputRef} onChange={e => {
              activeInputCloseRef.current?.();
              void handleFiles(e.target.files);
              e.target.value = "";
            }} />
            <input
              ref={fileInputRef}
              type="file"
              accept="video/*"
              multiple
              style={{ display: "none" }}
              onChange={(e) => {
                activeInputCloseRef.current?.();
                void handleFiles(e.target.files);
                e.target.value = "";
              }}
            />
            <input
              ref={folderInputRef}
              type="file"
              multiple
              style={{ display: "none" }}
              onChange={(e) => {
                activeInputCloseRef.current?.();
                const limitToUse = pendingLimit.current;
                pendingLimit.current = 0;
                void handleFiles(e.target.files, limitToUse);
                e.target.value = "";
              }}
            />

    </div>
    {tab==="ingest" && <>
      {videos.length>0 && <details className="panel source-list" open={!!emptyResult}>
       <summary>取り込み済みの動画　{videos.length}本</summary>
          <ul className="sources">
                {videos.map((v) => (
                  <li key={v.id}><Video size={18}/><div>{v.name}<small>{v.dateLabel}</small></div>
                    {!v.file && (
                      <label className="source-reconnect" style={{ cursor: extracting || composing ? "default" : "pointer", marginLeft: 6 }}>
                        元動画を再接続
                        <input type="file" accept="video/*,.mp4,.mov,.webm,.m4v"
                          aria-label={`${v.name} の元動画を再接続`} disabled={extracting || composing}
                          style={{ width: 1, height: 1, position: "absolute", opacity: 0 }}
                          onChange={(e) => { void reconnectOne(v, e.target.files?.[0]); e.target.value = ""; }} />
                      </label>
                    )}
                  </li>
                ))}
          </ul>
      </details>}
      <details className="guide"><summary>取り込みのヒント</summary>
        <DemoShowcase isMobile={isMobile}/>
      </details>
    </>}
      {/* TAB 2: 曲をつくる */}
      {tab === "compose" && (composing || pendingAutoCompose) && !showFirstMvProgress && (() => {
        const composePct = composeStatus?.pct ?? 5;
        const composeStep = composePct < 15 ? 0 : composePct < 22 ? 1 : 2;
        const steps = ["作曲", "素材準備", "MV書き出し"];
        return (
          <section className="panel compose-stage" aria-live="polite">
            <div className="sleeve spinning compose-sleeve" aria-hidden="true"><i/><img src="/album-cover.svg" alt=""/></div>
            <div className="compose-stage-top">
              <span className="eyebrow">{composeMode === "baby_rap" ? "キッズラップ" : "童謡"}を作成中</span>
              <time className="compose-elapsed">{Math.floor(elapsed / 60)}分{String(elapsed % 60).padStart(2, "0")}秒 経過</time>
            </div>
            <h2 className="compose-stage-title">思い出MVをつくっています</h2>
            <div className="importing-bar-track compose-bar" data-testid="compose-progress" role="progressbar"
              aria-label="作曲とMVの書き出し" aria-valuemin={0} aria-valuemax={100}
              aria-valuenow={composePct} aria-valuetext={composeStatus?.msg ?? "作曲の準備中…"}>
              <div className="importing-bar-fill" style={{ width: `${composePct}%` }} />
            </div>
            <div className="compose-stage-meta">
              <span>{composeStatus?.msg ?? "作曲の準備中…"}</span>
              <strong>{composePct}%</strong>
            </div>
            <ol className="compose-steps" aria-label="作成の進み具合">
              {steps.map((label, idx) => (
                <li key={label} className={idx < composeStep ? "done" : idx === composeStep ? "active" : ""}>
                  {idx + 1}. {label}
                </li>
              ))}
            </ol>
            <p className="subtle compose-stage-note">
              完成までこの画面を開いたままにしてください。<br/>ページを閉じたり、再読み込みしたりしないでください。
            </p>
          </section>
        );
      })()}
      {tab === "compose" && !composing && !pendingAutoCompose && (
        <>
          <section className="panel">
            <span className="eyebrow">曲をつくる</span>
            <h2 className="section-heading">どんな曲にする？</h2>
            <div className="mode-cards">
              <button
                type="button"
                className={`mode-card ${composeMode === "melody" ? "active" : ""}`}
                onClick={() => {
                  setComposeMode("melody");
                  setMvLayout("single");
                  setVoiceVariety("many");
                }}
              >
                <div className="mode-card-icon" aria-hidden="true"><Music2/></div>
                <div className="mode-card-body">
                  <div className="mode-card-head">
                    <span className="mode-card-title">童謡</span>
                    {composeMode === "melody" && <span className="mode-card-badge">選択中</span>}
                  </div>
                  <p className="mode-card-desc">
                    なじみのあるメロディを子どもの声で。
                  </p>
                </div>
              </button>

              <button
                type="button"
                className={`mode-card ${composeMode === "baby_rap" ? "active" : ""}`}
                onClick={() => {
                  setComposeMode("baby_rap");
                  setMvLayout("single");
                  setVoiceVariety("many");
                }}
              >
                <div className="mode-card-icon" aria-hidden="true"><Mic2/></div>
                <div className="mode-card-body">
                  <div className="mode-card-head">
                    <span className="mode-card-title">キッズラップ</span>
                    {composeMode === "baby_rap" && <span className="mode-card-badge">選択中</span>}
                  </div>
                  <p className="mode-card-desc">
                    おしゃべりをリズムに合わせて刻みます。
                  </p>
                </div>
              </button>
            </div>

            <div className="row" style={{ justifyContent: "space-between", alignItems: "center", marginBottom: customSettings ? 16 : 6, flexWrap: "wrap", gap: 10 }}>
              <div className="seg-group" style={{ width: "auto", marginBottom: 0 }}>
                <button
                  className={`seg-btn ${!customSettings ? "active" : ""}`}
                  style={{ padding: "7px 16px" }}
                  onClick={() => setCustomSettings(false)}
                >
                  おまかせ
                </button>
                <button
                  className={`seg-btn ${customSettings ? "active" : ""}`}
                  style={{ padding: "7px 16px" }}
                  onClick={() => setCustomSettings(true)}
                >
                  個別設定
                </button>
              </div>
              {!customSettings && (
                <button
                  className="btn btn-primary"
                  style={{ padding: "11px 28px", fontSize: "0.95rem" }}
                  onClick={() => void handleCompose()}
                  disabled={composing || pendingAutoCompose || scopedApprovedCount === 0}
                >
                  {composing ? "曲と思い出MVを作成中..." : `${composeMode === "melody" ? "童謡" : "キッズラップ"}をつくる`}
                </button>
              )}
            </div>

            {customSettings && (
              composeMode === "melody" ? (
                <div className="arrangement">
                  <label>童謡
                    <select className="select-box" value={melodyId} onChange={e=>setMelodyId(e.target.value)}>
                      {SELECTABLE_NURSERY_MELODIES.map(m=><option key={m.id} value={m.id}>{m.name}</option>)}
                    </select>
                  </label>
                  <label>伴奏スタイル
                    <select className="select-box" value={bandId} onChange={e=>setBandId(e.target.value)}>
                      {BAND_PRESETS.map(b=><option key={b.id} value={b.id}>{b.name}</option>)}
                    </select>
                  </label>
                  {bandId === "sparkle" && <p className="subtle">ピアノと弦楽器に、オルゴールがきらりと響くアレンジです。</p>}
                </div>
              ) : (
                <div style={{ paddingTop: 14, borderTop: "1px solid var(--border)", marginBottom: 10 }}>
                  <p className="section-label">ビートパターン</p>
                  <div className="pill-grid">
                    {RAP_PATTERNS.map((p) => (
                      <button
                        key={p.id}
                        className={`pick-pill ${rapPatternId === p.id ? "selected" : ""}`}
                        onClick={() => setRapPatternId(p.id)}
                      >
                        {p.name}
                      </button>
                    ))}
                  </div>
                </div>
              )
            )}

            {customSettings && (
            <div className="row" style={{ justifyContent: "space-between", marginTop: 12, flexWrap: "wrap", gap: 10 }}>
              <div className="row" style={{ gap: 10, flexWrap: "wrap" }}>
                {composeMode !== "baby_rap" && (
                <label className="row" style={{ fontSize: "0.82rem", color: "var(--muted)", gap: 6 }}>
                  <span>並べ方</span>
                  <select
                    className="select-box"
                    value={playOrder}
                    onChange={(e) => setPlayOrder(e.target.value as PlayOrder)}
                  >
                    <option value="random">ランダム（おまかせ）</option>
                    <option value="chronological">成長順（撮影日が古い順）</option>
                  </select>
                </label>
                )}
                <label className="row" style={{ fontSize: "0.82rem", color: "var(--muted)", gap: 6 }}>
                  <span>声の対象</span>
                  <select
                    className="select-box"
                    value={voiceScope}
                    onChange={(e) => setVoiceScope(e.target.value as VoiceScope)}
                  >
                    <option value="baby_only">子どもの声だけ</option>
                    <option value="with_family">親・家族の声もいっしょ</option>
                  </select>
                </label>
                {composeMode !== "baby_rap" && !isMobile && (
                <label className="row" style={{ fontSize: "0.82rem", color: "var(--muted)", gap: 6 }}>
                  <span>MV画面</span>
                  <select
                    className="select-box"
                    value={effectiveMvLayout}
                    onChange={(e) => setMvLayout(e.target.value as MvLayout)}
                  >
                    <option value="single">1画面</option>
                    <option value="grid_2x2" disabled={!canUse2x2}>
                      {canUse2x2 ? "2×2（4分割・4音源）" : `2×2（4音源以上必要・現在${scopedApprovedCount}件）`}
                    </option>
                  </select>
                </label>
                )}
                <label className="row" style={{ fontSize: "0.82rem", color: "var(--muted)", gap: 6 }}>
                  <span>映像サイズ</span>
                  <select
                    className="select-box"
                    value={videoFit}
                    onChange={(e) => setVideoFit(e.target.value as VideoFit)}
                  >
                    <option value="fit">全体表示（切らない）</option>
                    <option value="crop">正方形クロップ（画面いっぱい）</option>
                  </select>
                </label>
                {composeMode !== "baby_rap" && (
                <label className="row" style={{ fontSize: "0.82rem", color: "var(--muted)", gap: 6 }}>
                  <span>声の使い方</span>
                  <select
                    className="select-box"
                    value={voiceVariety}
                    onChange={(e) => setVoiceVariety(e.target.value as VoiceVariety)}
                  >
                    {effectiveMvLayout === "grid_2x2" ? (
                      <>
                        <option value="many">色んな声をたくさん使う</option>
                        <option value="focused">4音源に固定する（ちらつき防止）</option>
                      </>
                    ) : (
                      <>
                        <option value="many">色んな声をたくさん使う</option>
                        <option value="focused">厳選した声をくり返す（4音源）</option>
                      </>
                    )}
                  </select>
                </label>
                )}
              </div>

              <button
                className="btn btn-primary"
                style={{ padding: "11px 28px", fontSize: "0.95rem" }}
                onClick={() => void handleCompose()}
                disabled={composing || pendingAutoCompose || scopedApprovedCount === 0}
              >
                {composing ? "曲と思い出MVを作成中..." : `${composeMode === "melody" ? "童謡" : "キッズラップ"}をつくる`}
              </button>
            </div>
            )}

            {composeStatus && !showFirstMvProgress && (
              <div style={{ marginTop: 12 }}>
                <div className="row" style={{ justifyContent: "space-between", fontSize: "0.82rem", marginBottom: 4 }}>
                  <span>{composeStatus.msg}</span>
                  <strong>{composeStatus.pct}%</strong>
                </div>
                <div style={{ height: 6, background: "var(--surface-muted)", borderRadius: 99, overflow: "hidden" }}>
                  <div style={{ width: `${composeStatus.pct}%`, height: "100%", background: "var(--accent)", transition: "width 0.15s" }} />
                </div>
              </div>
            )}


          <p className="subtle">採用中の声 {approvedClips.length}件　<button className="text-link" onClick={()=>switchTab("curate")}>声の整理</button></p>
          {approvedClips.length > 0 && !scopedApprovedCount && <p role="status">子どもの声がありません。個別設定で「親・家族の声もいっしょ」を選ぶか、動画を追加してください。</p>}
          {!approvedClips.length && <button className="btn" onClick={()=>switchTab("ingest")}>動画を取り込む</button>}
          </section>
        </>
      )}
      {/* TAB 3: 声の整理（任意・オプトアウト） */}
      {tab === "curate" && (
        <section className="panel">
          <div className="panel-head" style={{ marginBottom: 12, flexWrap: "wrap", gap: 8 }}>
            <h2 className="panel-title">声の整理</h2>
            <div className="row" style={{ gap: 8, flexWrap: "wrap" }}>
              <div className="seg-group">
                <button className={`seg-btn ${filterSpeaker === "baby" ? "active" : ""}`} onClick={() => setFilterSpeaker("baby")}>
                  子どもの声 ({clips.filter((c) => c.status === filterStatus && c.speakerType === "baby").length})
                </button>
                <button className={`seg-btn ${filterSpeaker === "family" ? "active" : ""}`} onClick={() => setFilterSpeaker("family")}>
                  親・家族の声 ({clips.filter((c) => c.status === filterStatus && c.speakerType === "family").length})
                </button>
                {clips.some((c) => c.speakerType === "unknown" || !c.speakerType) && (
                  <button className={`seg-btn ${filterSpeaker === "unknown" ? "active" : ""}`} onClick={() => setFilterSpeaker("unknown")}>
                    旧・未分類 ({clips.filter((c) => c.status === filterStatus && (c.speakerType === "unknown" || !c.speakerType)).length})
                  </button>
                )}
              </div>
              <div className="seg-group">
                <button className={`seg-btn ${filterStatus === "approved" ? "active" : ""}`} onClick={() => setFilterStatus("approved")}>
                  採用中 ({approvedClips.length})
                </button>
                <button className={`seg-btn ${filterStatus === "rejected" ? "active" : ""}`} onClick={() => setFilterStatus("rejected")}>
                  除外 ({clips.length - approvedClips.length})
                </button>
              </div>
            </div>
          </div>
          <p className="subtle" style={{ marginBottom: 14 }}>
            声は自動で採用されます。使わない声は「除外」へ。後で戻せます。
          </p>
          {!clips.some(c => c.status === filterStatus && (c.speakerType || "unknown") === filterSpeaker) &&
            <p className="empty-voices">{filterStatus === "rejected" ? "除外した声はありません。" : "この分類にはまだ声がありません。"}</p>}
          <div className="asset-grid">
            {clips
              .filter((c) => c.status === filterStatus && (c.speakerType || "unknown") === filterSpeaker)
              .sort((a, b) => Number(Boolean(a.confirmed)) - Number(Boolean(b.confirmed)))
              .map((c) => {
                const playing = previewingId === c.id;
                const isConfirmed = Boolean(c.confirmed);
                return (
                  <div
                    key={c.id}
                    className="asset-card"
                    style={isConfirmed && c.status === "approved" ? { borderColor: "var(--green)", background: "var(--green-soft)" } : undefined}
                  >
                    <div className="row" style={{ justifyContent: "space-between", marginBottom: 8 }}>
                      <div className="row" style={{ gap: 6 }}>
                        <button
                          className={`mini-play ${playing ? "playing" : ""}`}
                          onClick={() => void togglePreview(c)}
                          aria-label={playing ? "試聴を停止" : "声を試聴"}
                          title="再生"
                        >
                          {playing ? <Square size={10} /> : <Play size={10} />}
                        </button>
                        <select
                          className="select-box"
                          style={{ fontSize: "0.75rem", padding: "2px 6px" }}
                          value={c.speakerType || "unknown"}
                          onChange={(e) => updateClipSpeaker(c.id, e.target.value as "baby" | "family")}
                          title="話者を変更"
                        >
                          <option value="baby">子ども</option>
                          <option value="family">家族</option>
                          {(c.speakerType === "unknown" || !c.speakerType) && <option value="unknown">旧・未分類</option>}
                        </select>

                      </div>
                      <select
                        className="select-box"
                        aria-label="声の種類" value={c.category}
                        onChange={(e) => updateClipCategory(c.id, e.target.value as VoiceCategory)}
                      >
                        {Object.entries(CAT_LABELS).map(([k, v]) => (
                          <option key={k} value={k}>
                            {v}
                          </option>
                        ))}
                      </select>
                    </div>
                    <div style={{ fontSize: "0.82rem", fontWeight: 600, marginBottom: 4, overflow: "hidden", textOverflow: "ellipsis", whiteSpace: "nowrap" }}>
                      {c.videoName}
                    </div>
                    <div className="asset-meta" style={{ marginBottom: 10 }}>
                      {c.startSec.toFixed(1)}秒から · {c.durationSec.toFixed(1)}秒
                    </div>
                    {c.status === "approved" ? (
                      <div className="row" style={{ gap: 6 }}>
                        <button
                          className={`btn btn-ok ${isConfirmed ? "active" : ""}`}
                          style={{ flex: 1, justifyContent: "center" }}
                          onClick={() => toggleClipConfirmed(c.id)}
                          title={isConfirmed ? "確認済みを解除して上へ戻す" : "確認済みにして下へ移動"}
                        >
                          <ThumbsUp size={13} /> {isConfirmed ? "確認済み" : "確認"}
                        </button>
                        <button
                          className="btn btn-no"
                          style={{ flex: 1, justifyContent: "center" }}
                          onClick={() => toggleClipStatus(c.id)}
                        >
                          <ThumbsDown size={13} /> 除外
                        </button>
                      </div>
                    ) : (
                      <button
                        className="btn btn-ok"
                        style={{ width: "100%", justifyContent: "center" }}
                        onClick={() => toggleClipStatus(c.id)}
                      >
                        <ThumbsUp size={13} /> 採用に戻す
                      </button>
                    )}
                  </div>
                );
              })}
          </div>
        </section>
      )}

      <div className="background-status">
      {/* スマホ版バックグラウンド動画断片永続保存のさりげないステータス */}
      {savingSnippets && !bgTrimProgress && usableClips.length > 0 && (
        <div className="panel" role="status">再作曲用の動画断片 {savedSnippets}/{usableClips.length}件 保存済み</div>
      )}
      {bgTrimProgress && !extracting && !composing && !pendingAutoCompose && (
        <div className="panel" role="status" style={{ padding: "8px 14px", marginBottom: 12, fontSize: "0.78rem", color: "var(--muted)" }}>
          動画断片の保存処理：{bgTrimProgress.processed}/{bgTrimProgress.total}本
          {bgTrimProgress.processed === bgTrimProgress.total ? " 完了" : "（保存中）"}
          {" · 保存済み "}{bgTrimProgress.saved}本
          {bgTrimProgress.skipped > 0 && ` · 保存不要 ${bgTrimProgress.skipped}本`}
          {bgTrimProgress.importFailed > 0 && ` · 取り込み失敗 ${bgTrimProgress.importFailed}本`}
          {bgTrimProgress.saveFailed > 0 && ` · 保存未完了 ${bgTrimProgress.saveFailed}本`}
        </div>
      )}
      </div>
      {tab==="ingest" && <>
      {/* 旧動画キャッシュ解放 / フォルダ再接続バナー */}
      {legacyBlobBytes > 0 && (
        <div className="panel" style={{ padding: "10px 16px", marginBottom: 12, display: "flex", justifyContent: "space-between", alignItems: "center", gap: 10, flexWrap: "wrap", borderColor: "var(--accent)" }}>
          <span style={{ fontSize: "0.84rem" }}>
            旧方式の動画コピー（約{" "}
            <strong>
              {legacyBlobBytes > 1e9
                ? `${(legacyBlobBytes / (1024 * 1024 * 1024)).toFixed(2)} GB`
                : `${Math.round(legacyBlobBytes / (1024 * 1024))} MB`}
            </strong>
            ）がブラウザ内に残っています。声や曲を残したまま Mac の空き容量を解放できます。
          </span>
          <button className="btn btn-primary" style={{ fontSize: "0.8rem", padding: "6px 12px" }} onClick={handleStripLegacyBlobs}>
            重い動画コピーを今すぐ解放
          </button>
        </div>
      )}

      </>}
    </main>

      {/* 設定モーダル（全データ消去などの危険操作を隔離） */}
      {settingsOpen && (
        <dialog onCancel={()=>setSettingsOpen(false)}
          className="modal-backdrop settings-dialog"
          onClick={() => setSettingsOpen(false)}
          role="dialog"
          aria-modal="true"
          aria-label="設定"
        >
          <div className="modal-card" onClick={(e) => e.stopPropagation()}>
            <div className="modal-head">
              <h2 className="panel-title">設定</h2>
              <button
                type="button"
                className="btn"
                style={{ padding: "5px 8px" }}
                onClick={() => setSettingsOpen(false)}
                aria-label="閉じる"
              >
                <X size={15} />
              </button>
            </div>

            {quality}
            <div className="settings-section">
              <div className="section-label">このブラウザ内の保存状況</div>
              <p className="subtle">
                動画 {videos.length}本　·　声 {clips.length}件　·　曲 {songs.length}曲
              </p>
            </div>

          {Object.keys(metrics).length > 0 && <details className="subtle">
            <summary>今回の取り込み時間（選択後から）</summary>
            {Object.entries(metrics).map(([key, ms]) => <div key={key}>{key}　{(ms / 1000).toFixed(2)}秒</div>)}
          </details>}
            <a className="text-link" href="/licenses/mv.txt" target="_blank" rel="noreferrer">動画書き出しのライセンス</a>
            <details className="danger-zone"><summary>保存データを削除</summary>
              <p className="subtle" style={{ marginBottom: 10 }}>
                このブラウザ内に保存されている「抽出済みの声」「声の仕分け」「作った曲・MV」をすべて削除します。
                （※端末フォルダにある元の動画ファイル本体は削除されません）
              </p>
              <label className="danger-check">
                <input
                  type="checkbox"
                  checked={confirmResetChecked}
                  onChange={(e) => setConfirmResetChecked(e.target.checked)}
                  disabled={extracting}
                />
                <span>保存済みの声・曲をすべて削除することを理解しました</span>
              </label>
              <button
                type="button"
                className="btn btn-no active"
                style={{ width: "100%", marginTop: 10 }}
                disabled={!confirmResetChecked || busy || savingSnippets}
                onClick={handleResetAllData}
              >
                <Trash2 size={14} /> 全データを消去する
              </button>
            </details>
          </div>
        </dialog>
      )}
    </div>
  );
}
