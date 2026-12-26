import { setRecordedWebmDuration } from "./webmDuration";

import { ArrayBufferTarget, Muxer } from "mp4-muxer";
import type { VideoSample } from "mediabunny";
type CellSource = HTMLVideoElement | HTMLCanvasElement | VideoSample;
import type { TimelineEvent, ComposedSong, MvFileExtension, SourceVideo, VoiceClip } from "../types";
import { isMobileDevice } from "../utils/device";

interface MvExport {
  url: string;
  extension: MvFileExtension;
  method: string;
}

interface Rect {
  x: number;
  y: number;
  w: number;
  h: number;
}

function getFixedGridRects(size = 960): Rect[] {
  const u = size / 2; // 480 (2x2 = 4スロット)
  return [
    { x: 0, y: 0, w: u, h: u }, // slot 0: 左上
    { x: u, y: 0, w: u, h: u }, // slot 1: 右上
    { x: 0, y: u, w: u, h: u }, // slot 2: 左下
    { x: u, y: u, w: u, h: u }, // slot 3: 右下
  ];
}

function isVideoDrawable(v: HTMLVideoElement | null | undefined): v is HTMLVideoElement {
  return Boolean(v && v.readyState >= 2 && v.videoWidth > 0 && v.videoHeight > 0);
}

function releaseVideoElement(v: HTMLVideoElement | null | undefined) {
  if (!v) return;
  try {
    v.pause();
    v.removeAttribute("src");
    v.load();
  } catch {
    // ignore
  }
}

function loadVideoElement(url: string): Promise<HTMLVideoElement> {
  return new Promise((resolve, reject) => {
    const v = document.createElement("video");
    v.muted = true;
    v.playsInline = true;
    v.setAttribute("playsinline", "");
    v.setAttribute("webkit-playsinline", "");
    v.preload = "auto";
    v.crossOrigin = "anonymous";
    let done = false;
    const onReady = () => {
      if (done) return;
      done = true;
      cleanup();
      resolve(v);
    };
    const onErr = () => {
      if (done) return;
      done = true;
      cleanup();
      reject(new Error("動画の読み込みに失敗しました"));
    };
    const cleanup = () => {
      v.removeEventListener("loadeddata", onReady);
      v.removeEventListener("canplay", onReady);
      v.removeEventListener("error", onErr);
    };
    v.addEventListener("loadeddata", onReady);
    v.addEventListener("canplay", onReady);
    v.addEventListener("error", onErr);
    v.src = url;
    v.load();
  });
}

function switchVideoSource(v: HTMLVideoElement, url: string): Promise<void> {
  if (v.src === url && isVideoDrawable(v)) return Promise.resolve();
  return new Promise((resolve) => {
    let done = false;
    const finish = () => {
      if (done) return;
      done = true;
      v.removeEventListener("loadeddata", finish);
      v.removeEventListener("canplay", finish);
      v.removeEventListener("error", finish);
      resolve();
    };
    v.addEventListener("loadeddata", finish, { once: true });
    v.addEventListener("canplay", finish, { once: true });
    v.addEventListener("error", finish, { once: true });
    setTimeout(finish, 1500);
    v.src = url;
    v.load();
  });
}

/**
 * 短い動画や動画末尾付近の声で末尾を超えても最後の1フレームでフリーズしないよう、
 * 動画の有効範囲内を前方向ループさせて滑らかに動かし続ける（fastMp4の単調増加デコードも維持）。
 */
function wrapForwardTime(sec: number, durationSec: number | undefined, anchorStart = 0): number {
  const dur = Number.isFinite(durationSec) && (durationSec ?? 0) > 0.25 ? durationSec! : 10;
  const maxSec = Math.max(0.12, dur - 0.12);
  if (sec <= maxSec) return Math.max(0, sec);
  const loopStart = Math.max(0, Math.min(anchorStart, maxSec - Math.min(maxSec, 1.2)));
  const span = Math.max(0.12, maxSec - loopStart);
  return loopStart + ((sec - loopStart) % span);
}

function seekVideo(v: HTMLVideoElement, sec: number, timeoutMs = 450): Promise<void> {
  const dur = Number.isFinite(v.duration) && v.duration > 0.2 ? v.duration : 10;
  const clamped = Math.max(0, Math.min(dur - 0.08, sec));
  if (Math.abs(v.currentTime - clamped) < 0.015 && isVideoDrawable(v)) {
    return Promise.resolve();
  }
  return new Promise((resolve) => {
    let done = false;
    const finish = () => {
      if (done) return;
      done = true;
      v.removeEventListener("seeked", finish);
      resolve();
    };
    v.addEventListener("seeked", finish, { once: true });
    setTimeout(finish, timeoutMs);
    try {
      v.currentTime = clamped;
    } catch {
      finish();
    }
  });
}

/** ぼかし背景＋ノーカット全体表示で1セルを描画（顔切れゼロ・暗転なし！音MAD時は左右反転＋バウンスズーム対応） */
function drawVideoCell(
  ctx: CanvasRenderingContext2D,
  v: CellSource,
  rect: Rect,
  opts: { highlight?: boolean; dateLabel?: string; borderOnly?: boolean; flipX?: boolean; zoom?: number; fastBg?: boolean; crop?: boolean } = {}
): boolean {
  // デコード未完了フレームでの黒画面（#10131c）フラッシュを完全防止！
  if (v instanceof HTMLVideoElement && !isVideoDrawable(v)) return false;
  const vw = v instanceof HTMLVideoElement ? v.videoWidth : v instanceof HTMLCanvasElement ? v.width : v.displayWidth;
  const vh = v instanceof HTMLVideoElement ? v.videoHeight : v instanceof HTMLCanvasElement ? v.height : v.displayHeight;
  if (!vw || !vh) return false;
  const draw = (x: number, y: number, w: number, h: number) => {
    if ("draw" in v) v.draw(ctx, x, y, w, h);
    else ctx.drawImage(v, x, y, w, h);
  };
  const zoom = opts.zoom && opts.zoom > 1 ? opts.zoom : 1;
  ctx.save();
  ctx.beginPath();
  ctx.rect(rect.x, rect.y, rect.w, rect.h);
  ctx.clip();

  // 背景クリア（デコード済みフレームがある時だけ塗るので黒画面が出ない）
  ctx.fillStyle = "#10131c";
  ctx.fillRect(rect.x, rect.y, rect.w, rect.h);

  // 映像描画用トランスフォーム（音MAD時の左右反転＋一瞬ズームバウンス）
  ctx.save();
  const cx = rect.x + rect.w / 2;
  const cy = rect.y + rect.h / 2;
  ctx.translate(cx, cy);
  ctx.scale(opts.flipX ? -zoom : zoom, zoom);
  ctx.translate(-cx, -cy);

  if (opts.crop) {
    // 画面いっぱいの正方形クロップ（縦長動画は頭が切れにくいよう少し上寄り45%でクロップ）
    const scaleCover = Math.max(rect.w / vw, rect.h / vh);
    const dw = vw * scaleCover;
    const dh = vh * scaleCover;
    const dx = rect.x + (rect.w - dw) / 2;
    const dy = vh > vw ? rect.y + (rect.h - dh) * 0.45 : rect.y + (rect.h - dh) / 2;
    draw(dx, dy, dw, dh);
  } else {
    // 全体表示（切らない）：背景フィット＋前景ノーカット
    const scaleBg = Math.max(rect.w / vw, rect.h / vh);
    const bw = vw * scaleBg;
    const bh = vh * scaleBg;
    if (opts.fastBg) {
      ctx.globalAlpha = 0.30;
      draw(rect.x + (rect.w - bw) / 2, rect.y + (rect.h - bh) / 2, bw, bh);
      ctx.globalAlpha = 1.0;
    } else {
      ctx.filter = "blur(14px) brightness(0.88)";
      draw(rect.x + (rect.w - bw) / 2, rect.y + (rect.h - bh) / 2, bw, bh);
      ctx.filter = "none";
    }
    const scaleFg = Math.min(rect.w / vw, rect.h / vh);
    const fw = vw * scaleFg;
    const fh = vh * scaleFg;
    draw(rect.x + (rect.w - fw) / 2, rect.y + (rect.h - fh) / 2, fw, fh);
  }
  ctx.restore();

  // 3. 枠線（発声中のみくっきり白いハイライト枠）
  if (opts.highlight) {
    ctx.strokeStyle = "rgba(255, 255, 255, 0.96)";
    ctx.lineWidth = 8;
    ctx.strokeRect(rect.x + 4, rect.y + 4, rect.w - 8, rect.h - 8);
  } else if (opts.borderOnly) {
    ctx.strokeStyle = "rgba(0, 0, 0, 0.35)";
    ctx.lineWidth = 2;
    ctx.strokeRect(rect.x + 1, rect.y + 1, rect.w - 2, rect.h - 2);
  }

  // 4. 撮影日テロップ（1画面表示時のみ右下）
  if (opts.dateLabel) {
    const fontSize = rect.w <= 600 ? 18 : 24;
    ctx.font = `600 ${fontSize}px -apple-system, BlinkMacSystemFont, Helvetica, Arial, sans-serif`;
    const metrics = ctx.measureText(opts.dateLabel);
    const padX = 10;
    const boxW = metrics.width + padX * 2;
    const boxH = fontSize + 14;
    const bx = rect.x + rect.w - boxW - 18;
    const by = rect.y + rect.h - boxH - 16;
    ctx.fillStyle = "rgba(0, 0, 0, 0.44)";
    ctx.beginPath();
    ctx.roundRect(bx, by, boxW, boxH, 8);
    ctx.fill();
    ctx.fillStyle = "rgba(255, 255, 255, 0.94)";
    ctx.fillText(opts.dateLabel, bx + padX, by + fontSize + 4);
  }

  ctx.restore();
  return true;
}

/** WebCodecs (H.264 + AAC) がこのブラウザで完全に動作するか検証（iOS Safari の AAC 未対応を検知） */
async function canUseWebCodecsMp4(size: number, fps: number, sampleRate: number): Promise<boolean> {
  if (typeof VideoEncoder === "undefined" || typeof AudioEncoder === "undefined") return false;
  try {
    const vSup = await VideoEncoder.isConfigSupported({
      codec: "avc1.420028",
      width: size,
      height: size,
      bitrate: 2_500_000,
      framerate: fps,
    });
    if (!vSup.supported) return false;
    const aSup = await AudioEncoder.isConfigSupported({
      codec: "mp4a.40.2",
      numberOfChannels: 2,
      sampleRate,
      bitrate: 128_000,
    });
    return Boolean(aSup.supported);
  } catch {
    return false;
  }
}

/**
 * iPhone (iOS Safari) 等で WebCodecs AudioEncoder が使えない場合の MediaRecorder フォールバック。
 * 単一 <video> + 1画面 Canvas + AudioContext Stream で確実に MP4/WebM の思い出MVを書き出す。
 */
async function buildMvWithMediaRecorder(
  song: ComposedSong,
  videos: SourceVideo[],
  size: number,
  onProgress?: (pct: number, label: string) => void
): Promise<MvExport> {
  if (typeof MediaRecorder === "undefined") {
    throw new Error("このブラウザは動画書き出し（WebCodecs / MediaRecorder）に対応していません。");
  }
  const mimeCandidates = [
    "video/mp4;codecs=avc1.42E01E,mp4a.40.2",
    "video/mp4",
    "video/webm;codecs=vp8,opus",
    "video/webm",
  ];
  let mimeType = "";
  for (const m of mimeCandidates) {
    try {
      if (MediaRecorder.isTypeSupported(m)) {
        mimeType = m;
        break;
      }
    } catch {
      // ignore
    }
  }

  onProgress?.(5, "スマホ向けMV書き出しを準備中...");
  const videoById = new Map(videos.map((v) => [v.id, v]));
  const sortedTl = [...song.timeline].sort((a, b) => a.tSec - b.tSec);
  const nonMelSorted = sortedTl.filter((e) => e.kind !== "melody_voice");
  const lastVoiceEv = sortedTl.at(-1) ?? null;

  // iOS Safari は同時ロード可能な <video> 数が厳しいため、単一 <video> 要素を切り替えて使用
  const mainVel = await loadVideoElement(videos[0].objectUrl);
  mainVel.setAttribute("webkit-playsinline", "");

  const canvas = document.createElement("canvas");
  canvas.width = size;
  canvas.height = size;
  const ctx = canvas.getContext("2d")!;
  if (typeof canvas.captureStream !== "function") {
    throw new Error("このブラウザは Canvas 動画録画に対応していません。");
  }

  const audioCtx = new AudioContext({ sampleRate: song.audioBuffer.sampleRate });
  const dest = audioCtx.createMediaStreamDestination();
  const srcNode = audioCtx.createBufferSource();
  srcNode.buffer = song.audioBuffer;
  srcNode.connect(dest);

  const videoStream = canvas.captureStream(24);
  const combinedStream = new MediaStream([
    ...videoStream.getVideoTracks(),
    ...dest.stream.getAudioTracks(),
  ]);

  const recOpts: MediaRecorderOptions = {
    videoBitsPerSecond: song.fastMode ? 1_000_000 : 2_200_000,
    audioBitsPerSecond: 128_000,
  };
  if (mimeType) recOpts.mimeType = mimeType;
  const recorder = new MediaRecorder(combinedStream, recOpts);
  const chunks: Blob[] = [];
  recorder.ondataavailable = (ev) => {
    if (ev.data && ev.data.size > 0) chunks.push(ev.data);
  };

  const recDone = new Promise<Blob>((resolve, reject) => {
    recorder.onstop = () => {
      // The UA chooses the container when no candidate is accepted.
      const actualMime = chunks[0]?.type || recorder.mimeType || mimeType;
      const container = actualMime.split(";")[0].trim().toLowerCase();
      if (chunks.length === 0 || (container !== "video/mp4" && container !== "video/webm")) {
        reject(new Error("対応する形式のMVデータを取得できませんでした"));
        return;
      }
      resolve(new Blob(chunks, { type: container }));
    };
    recorder.onerror = () => reject(new Error("スマホ向けMV録画に失敗しました"));
  });

  let currentVideoId = videos[0].id;
  let lastSeekAt = -999;
  const isRapBounce = song.mode === "baby_rap";

  const drawAt = async (t: number) => {
    const activeEvs = sortedTl.filter((ev) => ev.tSec <= t && t <= ev.tSec + ev.durSec);
    const nonMelEvs = activeEvs.filter((ev) => ev.kind !== "melody_voice");
    // The fallback has only one decoder (no simultaneous PiP). When only
    // melody is sounding, it still must show that voice's clip, not a backdrop.
    const mainEv = nonMelEvs[nonMelEvs.length - 1] ?? activeEvs.at(-1);
    let recentEv: (typeof nonMelSorted)[number] | undefined;
    if (!mainEv) {
      for (let i = nonMelSorted.length - 1; i >= 0; i--) {
        const ev = nonMelSorted[i];
        if (ev.tSec <= t) {
          if (t - (ev.tSec + ev.durSec) <= 1.4) recentEv = ev;
          break;
        }
      }
    }
    const shownEv = mainEv || recentEv || (lastVoiceEv && t >= lastVoiceEv.tSec ? lastVoiceEv : undefined);
    let sv: SourceVideo;
    let targetSec: number;
    if (shownEv) {
      sv = videoById.get(shownEv.videoId) || videos[0];
      targetSec = wrapForwardTime(shownEv.sourceStartSec + Math.max(0, t - shownEv.tSec), sv.durationSec, shownEv.sourceStartSec);
    } else {
      const cutIdx = Math.floor(t / 2.5);
      sv = videos[cutIdx % videos.length];
      const base = (cutIdx * 1.1) % Math.max(0.5, (sv.durationSec || 4) - 1.0);
      targetSec = wrapForwardTime(base + (t % 2.5), sv.durationSec, 0);
    }

    if (sv.id !== currentVideoId && sv.objectUrl) {
      currentVideoId = sv.id;
      await switchVideoSource(mainVel, sv.objectUrl);
      await seekVideo(mainVel, targetSec, 800);
      await mainVel.play().catch(() => {});
      lastSeekAt = t;
    } else if (Math.abs(mainVel.currentTime - targetSec) > 0.7 && t - lastSeekAt > 0.55) {
      await seekVideo(mainVel, targetSec, 600);
      if (mainVel.paused) await mainVel.play().catch(() => {});
      lastSeekAt = t;
    } else if (mainVel.paused) {
      await mainVel.play().catch(() => {});
    }

    const mainElapsed = mainEv ? Math.max(0, t - mainEv.tSec) : 99;
    // デコード済みフレームがある時だけ描画（切替直後の黒画面を完全防止！）
    const useCrop = song.videoFit ? song.videoFit === "crop" : true;
    drawVideoCell(ctx, mainVel, { x: 0, y: 0, w: size, h: size }, {
      dateLabel: sv.dateLabel,
      flipX: isRapBounce && shownEv ? (shownEv.hitIndex ?? 0) % 2 === 1 : false,
      zoom: isRapBounce && mainEv ? 1 + 0.045 * Math.exp(-mainElapsed * 14) : 1,
      fastBg: true,
      crop: useCrop,
    });
  };

  ctx.fillStyle = "#10131c";
  ctx.fillRect(0, 0, size, size);
  await drawAt(0);
  await mainVel.play().catch(() => {});
  if (audioCtx.state === "suspended") await audioCtx.resume().catch(() => {});
  recorder.start(250);
  srcNode.start(0);
  const startWall = performance.now();

  try {
    await new Promise<void>((resolve) => {
      let busy = false;
      const timer = window.setInterval(() => {
        const elapsed = (performance.now() - startWall) / 1000;
        const pct = Math.min(96, 8 + Math.round((elapsed / Math.max(1, song.durationSec)) * 88));
        onProgress?.(pct, `互換録画中…（${Math.min(Math.round(elapsed), Math.round(song.durationSec))}秒 / ${Math.round(song.durationSec)}秒）`);
        if (elapsed >= song.durationSec + 0.15) {
          window.clearInterval(timer);
          resolve();
          return;
        }
        if (!busy) {
          busy = true;
          drawAt(elapsed).finally(() => {
            busy = false;
          });
        }
      }, 42);
    });
  } finally {
    try { srcNode.stop(); } catch { /* ignore */ }
    if (recorder.state !== "inactive") recorder.stop();
    combinedStream.getTracks().forEach((tr) => tr.stop());
    mainVel.pause();
    mainVel.removeAttribute("src");
    mainVel.load();
    await audioCtx.close().catch(() => {});
  }

  onProgress?.(98, "MVファイルを仕上げ中...");
  const blob = await setRecordedWebmDuration(await recDone, song.durationSec);
  onProgress?.(100, "思い出MVが完成しました！");
  return { url: URL.createObjectURL(blob), method: "互換録画（実時間）", extension: blob.type === "video/webm" ? "webm" : "mp4" };
}

/** Restore each selected voice's corresponding video when only some originals remain accessible. */
export function resolveMvSources(song: ComposedSong, originals: SourceVideo[], clips: VoiceClip[]) {
  const available = new Map(originals.filter((v) => v.objectUrl).map((v) => [v.id, v]));
  const clipsById = new Map(clips.map((clip) => [clip.id, clip]));
  const timeline = song.timeline.map((ev) => {
    if (available.has(ev.videoId)) return ev;
    const clip = clipsById.get(ev.clipId);
    if (!clip?.clipVideoUrl) return ev; // buildMvInBrowser will reject instead of showing an unrelated video.
    const videoId = `clipvid_${clip.id}`;
    if (!available.has(videoId)) {
      available.set(videoId, {
        id: videoId,
        name: clip.videoName,
        objectUrl: clip.clipVideoUrl,
        durationSec: Math.min(3.6, Math.max(2.0, clip.durationSec + 1.4)),
        dateLabel: clip.dateLabel,
      });
    }
    const offset = clip.clipVideoOffsetSec ?? clip.startSec;
    return { ...ev, videoId, sourceStartSec: Math.max(0, Number((ev.sourceStartSec - offset).toFixed(3))) };
  });
  return { song: { ...song, timeline }, videos: [...available.values()] };
}

/** WebCodecs (H.264 + AAC) + mp4-muxer（非対応端末は自動で MediaRecorder へフォールバック）で思い出MVを生成 */
export async function buildMvInBrowser(
  song: ComposedSong,
  videos: SourceVideo[],
  onProgress?: (pct: number, label: string) => void,
  savedClips?: () => VoiceClip[],
): Promise<MvExport> {
  if (!videos.length) {
    throw new Error("元動画が見つかりません。");
  }

  const availableIds = new Set(videos.filter((v) => v.objectUrl).map((v) => v.id));
  if (song.timeline.some((ev) => !availableIds.has(ev.videoId))) {
    throw new Error("使用した声の元動画の一部が未接続です。動画を再接続して、もう一度お試しください。");
  }

  const mobile = isMobileDevice();
  const isStandard = song.mvQuality ? song.mvQuality === "standard" : Boolean(song.fastMode);
  const fast = isStandard;
  const useCrop = song.videoFit ? song.videoFit === "crop" : mobile;
  // 標準画質（スマホデフォルト）: 480×480・15fps、高画質（PCデフォルト）: 960×960・24fps（スマホ高画質時は720×720）
  const SIZE = isStandard ? 480 : mobile ? 720 : 960;
  const FPS = isStandard ? 15 : 24;

  const totalFrames = Math.max(1, Math.round(song.durationSec * FPS));
  const videoById = new Map(videos.map((v) => [v.id, v]));

  onProgress?.(2, "動画を準備中...");

  // 1. レイアウトに応じたスロット割り当て（1画面 または 2x2=4スロット）
  const isFixedGrid = song.mvLayout === "grid_2x2";
  const gridRects = isFixedGrid ? getFixedGridRects(SIZE) : [];
  const nSlots = gridRects.length;

  interface SlotSource {
    video: SourceVideo;
    baseStart: number;
    clipId: string;
    lastActiveSec: number;
  }
  const slotSources: SlotSource[] = [];
  const clipToSlot = new Map<string, number>();

  if (nSlots > 0) {
    const slotMap = new Map<number, SlotSource>();
    // 先に明示的な slotIndex 指定（例: 後半メロディ主役のど真ん中 slot 0）を優先確保
    for (const ev of song.timeline) {
      if (ev.slotIndex === undefined) continue;
      const v = videoById.get(ev.videoId) || videos[0];
      const sIdx = ev.slotIndex % nSlots;
      clipToSlot.set(ev.clipId, sIdx);
      if (!slotMap.has(sIdx)) {
        slotMap.set(sIdx, { video: v, baseStart: ev.sourceStartSec, clipId: ev.clipId, lastActiveSec: -10 });
      }
    }
    let autoSlot = 0;
    for (const ev of song.timeline) {
      if (ev.slotIndex !== undefined) continue;
      if (clipToSlot.has(ev.clipId)) continue;
      while (autoSlot < nSlots && slotMap.has(autoSlot)) autoSlot++;
      if (autoSlot >= nSlots) break;
      const v = videoById.get(ev.videoId) || videos[0];
      const sIdx = autoSlot++;
      clipToSlot.set(ev.clipId, sIdx);
      slotMap.set(sIdx, { video: v, baseStart: ev.sourceStartSec, clipId: ev.clipId, lastActiveSec: -10 });
    }
    const existing = Array.from(slotMap.values());
    for (let i = 0; i < nSlots; i++) {
      const found = slotMap.get(i);
      if (found) slotSources.push(found);
      else if (existing.length > 0) {
        // 4音源ベビーラップなど9個未満の場合は、既存の出演クリップを均等に配置（ちらつきゼロ）
        const reuse = existing[i % existing.length];
        slotSources.push({ ...reuse, lastActiveSec: -10 });
      } else {
        const fb = videos[i % videos.length];
        slotSources.push({ video: fb, baseStart: 0.5 + (i * 0.7) % Math.max(1, fb.durationSec - 2), clipId: "", lastActiveSec: -10 });
      }
    }
  }

  // スロットごとに独立した <video> 要素を作成（シーク競合防止）
  const slotVideoEls: HTMLVideoElement[] = [];
  const singleVideoPool = new Map<string, HTMLVideoElement>();
  let bgPool: SourceVideo[] = [];
  let bgVideoEl: HTMLVideoElement | null = null;

  // 1画面モード用: 後半サビの赤ちゃんメロディがある場合は右上PiP枠専用の <video> を用意（シーク競合・ちらつきゼロ！）
  const melodyVoiceEvs = song.timeline.filter((ev) => ev.kind === "melody_voice").sort((a, b) => a.tSec - b.tSec);
  const melodySpanStart = melodyVoiceEvs.length ? melodyVoiceEvs[0].tSec : -1;
  const melodySpanEnd = melodyVoiceEvs.length
    ? melodyVoiceEvs[melodyVoiceEvs.length - 1].tSec + melodyVoiceEvs[melodyVoiceEvs.length - 1].durSec
    : -1;
  let pipVideoEl: HTMLVideoElement | null = null;

  if (!isFixedGrid) {
    // 曲ごとにランダムなシードで、撮影日(dateLabel)が被らないように全228本から幅広く背景プールを構築！
    // さらに声シーンで使われている動画は後回しにして、別日・別シーンがどんどん登場するようにする
    let rngState = (song.createdAt ^ 0x9e3779b9) >>> 0;
    const nextRand = () => {
      rngState = (rngState + 0x6d2b79f5) >>> 0;
      let t = Math.imul(rngState ^ (rngState >>> 15), 1 | rngState);
      t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
      return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
    };
    const shuffleArr = <T,>(arr: T[]): T[] => {
      const a = [...arr];
      for (let i = a.length - 1; i > 0; i--) {
        const j = Math.floor(nextRand() * (i + 1));
        [a[i], a[j]] = [a[j], a[i]];
      }
      return a;
    };

    const timelineVidIds = new Set(song.timeline.map((e) => e.videoId));
    const playableVideos = videos.filter((v) => !!v.objectUrl);
    const freshVids = shuffleArr(playableVideos.filter((v) => !timelineVidIds.has(v.id)));
    const usedVids = shuffleArr(playableVideos.filter((v) => timelineVidIds.has(v.id)));

    const isChrono = song.playOrder === "chronological";

    if (isChrono) {
      // 成長順モード: 日付不明動画(dateLabel="")が最後尾に紛れ込んで小さい時の映像が出るのを防ぐため、日付あり動画を優先！
      const datedPlayable = playableVideos.filter((v) => !!v.dateLabel);
      const sourceForChrono = datedPlayable.length >= 3 ? datedPlayable : playableVideos;
      const sortedAll = [...sourceForChrono].sort((a, b) => {
        const da = a.dateLabel || "9999.99.99";
        const db = b.dateLabel || "9999.99.99";
        return da !== db ? da.localeCompare(db) : a.name.localeCompare(b.name);
      });
      // 日付ごとの代表1本を古い順に並べる（同じ日の連写を間引いて成長の変化を見やすくする）
      const seenDates = new Set<string>();
      const onePerDate: SourceVideo[] = [];
      for (const v of sortedAll) {
        const key = v.dateLabel || v.id;
        if (!seenDates.has(key)) {
          seenDates.add(key);
          onePerDate.push(v);
        }
      }
      bgPool = onePerDate.length >= 6 ? onePerDate : sortedAll;
    } else {
      // ランダムモード: 同じ撮影日ばかり続かないよう、日付ごとにグループ化して1ラウンド1本ずつ交互に選ぶ！
      const buildDateDiversified = (list: SourceVideo[]): SourceVideo[] => {
        const byDate = new Map<string, SourceVideo[]>();
        for (const v of list) {
          const key = v.dateLabel || v.id;
          const arr = byDate.get(key) || [];
          arr.push(v);
          byDate.set(key, arr);
        }
        const dateKeys = shuffleArr(Array.from(byDate.keys()));
        const out: SourceVideo[] = [];
        let round = 0;
        while (out.length < list.length) {
          let added = false;
          for (const k of dateKeys) {
            const arr = byDate.get(k)!;
            if (round < arr.length) {
              out.push(arr[round]);
              added = true;
            }
          }
          if (!added) break;
          round++;
        }
        return out;
      };

      bgPool = [...buildDateDiversified(freshVids), ...buildDateDiversified(usedVids)];
    }
  }
  const sortedTl = [...song.timeline].sort((a, b) => a.tSec - b.tSec);
  const nonMelSorted = sortedTl.filter((e) => e.kind !== "melody_voice");
  const lastVoiceEv = nonMelSorted.length ? nonMelSorted[nonMelSorted.length - 1] : null;
  let maxChronoDate = ""; // 成長順モードで日付が一度も戻らないようにする単調透かし
  let heldSungEv: TimelineEvent | undefined; // 童謡の音符(sung_phrase)ごとのパカパカ切替とデコーダ再起動を防ぐショットホールド
  let heldSungStart = -10;
  const SUNG_MIN_SHOT_SEC = 2.0;
  const planFrame = (t: number, activeEvs: TimelineEvent[]) => {
    const nonMelEvs = activeEvs.filter((ev) => ev.kind !== "melody_voice");
    let mainEv = nonMelEvs[nonMelEvs.length - 1];
    if (mainEv?.kind === "sung_phrase") {
      if (heldSungEv && t - heldSungStart < SUNG_MIN_SHOT_SEC) {
        const heldVid = videoById.get(heldSungEv.videoId);
        const heldMaxDur = heldVid?.durationSec ? Math.max(0.5, heldVid.durationSec - heldSungEv.sourceStartSec - 0.15) : SUNG_MIN_SHOT_SEC;
        if (t - heldSungStart < heldMaxDur) {
          mainEv = heldSungEv;
        } else {
          heldSungEv = mainEv;
          heldSungStart = t;
        }
      } else {
        heldSungEv = mainEv;
        heldSungStart = t;
      }
    } else if (mainEv) {
      heldSungEv = undefined;
    }
    // 声と声の短い隙間（1.4秒以内）で背景動画が一瞬フラッシュする「パカパカ点滅」を防ぐため、直前の声動画をそのまま滑らかに保持！
    let recentEv: (typeof nonMelSorted)[number] | undefined;
    if (!mainEv) {
      if (heldSungEv && t - heldSungStart < SUNG_MIN_SHOT_SEC) {
        const heldVid = videoById.get(heldSungEv.videoId);
        const heldMaxDur = heldVid?.durationSec ? Math.max(0.5, heldVid.durationSec - heldSungEv.sourceStartSec - 0.15) : SUNG_MIN_SHOT_SEC;
        if (t - heldSungStart < heldMaxDur) recentEv = heldSungEv;
      }
      if (!recentEv) {
        for (let i = nonMelSorted.length - 1; i >= 0; i--) {
          const ev = nonMelSorted[i];
          if (ev.tSec <= t) {
            if (t - (ev.tSec + ev.durSec) <= 1.4) recentEv = ev;
            break;
          }
        }
      }
    }
    const shownEv = mainEv || recentEv;
    let sv: SourceVideo;
    let targetSec: number;
    let useBgEl = false;
    if (shownEv) {
      sv = videoById.get(shownEv.videoId) || videos[0];
      const anchorSec = shownEv === heldSungEv ? heldSungStart : shownEv.tSec;
      const rawTarget = shownEv.sourceStartSec + Math.max(0, t - anchorSec);
      targetSec = wrapForwardTime(rawTarget, sv.durationSec, shownEv.sourceStartSec);
      if (sv.dateLabel && sv.dateLabel > maxChronoDate) maxChronoDate = sv.dateLabel;
    } else if (lastVoiceEv && t >= lastVoiceEv.tSec) {
      // 曲のラスト: 最後の長い声の余韻（フェードアウト終了）まで同じ映像を動き続けさせて自然にしめる！
      sv = videoById.get(lastVoiceEv.videoId) || videos[0];
      const rawTarget = lastVoiceEv.sourceStartSec + Math.max(0, t - lastVoiceEv.tSec);
      targetSec = wrapForwardTime(rawTarget, sv.durationSec, lastVoiceEv.sourceStartSec);
    } else {
      // 伴奏区間: 成長順なら「直前までに表示した日付以上〜次の声の日付以下」の範囲から単調に選び、絶対に日付が戻らないようにする！
      const nextEv = nonMelSorted.find((e) => e.tSec > t);
      const basePool = bgPool.length ? bgPool : videos;
      const cutIdx = Math.floor(t / 2.5);
      if (song.playOrder === "chronological") {
        const nextEvVid = nextEv ? videoById.get(nextEv.videoId) : undefined;
        const upperDate = nextEvVid?.dateLabel || "9999.99.99";
        const lowerDate = maxChronoDate || "0000.00.00";
        const inRange = basePool.filter(
          (v) => v.dateLabel && v.dateLabel >= lowerDate && v.dateLabel <= upperDate
        );
        const candidatePool = inRange.length
          ? inRange
          : basePool.filter((v) => !v.dateLabel || v.dateLabel >= lowerDate);
        const safePool = candidatePool.length ? candidatePool : [basePool[basePool.length - 1]];
        const totalCuts = Math.max(1, Math.ceil(song.durationSec / 2.5));
        const progress = Math.min(1, cutIdx / Math.max(1, totalCuts - 1));
        const idx = Math.min(safePool.length - 1, Math.floor(progress * safePool.length));
        sv = safePool[idx];
        if (sv.dateLabel && sv.dateLabel > maxChronoDate) maxChronoDate = sv.dateLabel;
      } else {
        const others = basePool.filter((v) => v.id !== nextEv?.videoId);
        const pool = others.length ? others : basePool;
        sv = pool[cutIdx % pool.length];
      }
      const maxStart = Math.max(0.2, (sv.durationSec || 6) - 2.6);
      const baseOffset = (sv.durationSec && sv.durationSec <= 2.8) ? 0 : (cutIdx * 1.37) % maxStart;
      targetSec = wrapForwardTime(baseOffset + (t % 2.5), sv.durationSec, 0);
      useBgEl = true;
    }
    return {sv, targetSec, useBgEl, mainEv, shownEv};
  };
  const isOtomatSong = song.timeline.some(
    (ev) => ev.kind === "otomat_hit" || ev.kind === "otomat_phrase" || ev.kind === "otomat_drop" || ev.kind === "otomat_scratch"
  );
  const beatStyle = song.beatStyle || "otomat_beat";
  const otomatPadClips: string[] = [];
  if (isOtomatSong) {
    for (const ev of sortedTl) {
      if ((ev.kind === "otomat_hit" || ev.kind === "otomat_phrase" || ev.kind === "otomat_scratch") && !otomatPadClips.includes(ev.clipId)) {
        otomatPadClips.push(ev.clipId);
      }
    }
    for (const ev of sortedTl) {
      if (!otomatPadClips.includes(ev.clipId)) otomatPadClips.push(ev.clipId);
      if (otomatPadClips.length >= 4) break;
    }
  }
  const clipLoops = new Map<string, { frames: HTMLCanvasElement[]; lastSourceSec: number }>();
  const MAX_LOOP_FRAMES = 12;
  const captureClipFrame = (clipId: string, sourceSec: number, vel: CellSource) => {
    let entry = clipLoops.get(clipId);
    if (!entry) {
      entry = { frames: [], lastSourceSec: -99 };
      clipLoops.set(clipId, entry);
    }
    if (entry.frames.length >= MAX_LOOP_FRAMES) return;
    if (entry.frames.length > 0 && Math.abs(sourceSec - entry.lastSourceSec) < 0.055) return;
    const snapSize = Math.min(280, Math.max(160, Math.round(SIZE / 2)));
    const snap = document.createElement("canvas");
    snap.width = snapSize;
    snap.height = snapSize;
    const sctx = snap.getContext("2d", { alpha: false });
    if (!sctx) return;
    if (!drawVideoCell(sctx, vel, { x: 0, y: 0, w: snapSize, h: snapSize }, { fastBg: true, crop: true })) return;
    entry.frames.push(snap);
    entry.lastSourceSec = sourceSec;
  };
  const getLoopFrame = (clipId: string, t: number, phaseOffset: number, fallback: CellSource): CellSource => {
    const frames = clipLoops.get(clipId)?.frames;
    if (!frames || frames.length === 0) return fallback;
    if (frames.length === 1) return frames[0];
    // 滑らかに往復（ピンポン再生）させて、鳴っていないマスも生き生きと動かし続ける！
    const span = (frames.length - 1) * 2;
    const step = Math.floor(t * 12 + phaseOffset) % span;
    const idx = step < frames.length ? step : span - step;
    return frames[idx];
  };
  const getReverseFrame = (clipId: string, elapsed: number, fallback: CellSource): CellSource => {
    const frames = clipLoops.get(clipId)?.frames;
    if (!frames || frames.length <= 1) return fallback;
    const step = Math.floor(elapsed * 24) % frames.length;
    return frames[frames.length - 1 - step];
  };
  const drawSpeedLines = (ctx: CanvasRenderingContext2D, alpha: number, color = "255, 255, 255") => {
    if (alpha <= 0.02) return;
    ctx.save();
    const cx = SIZE / 2;
    const cy = SIZE / 2;
    const outerR = SIZE * 0.78;
    const innerR = SIZE * 0.36;
    ctx.fillStyle = `rgba(${color}, ${alpha.toFixed(3)})`;
    const rays = 24;
    for (let i = 0; i < rays; i++) {
      const a = (i / rays) * Math.PI * 2;
      const spread = i % 2 === 0 ? 0.042 : 0.024;
      const rIn = innerR + (i % 3) * (SIZE * 0.045);
      ctx.beginPath();
      ctx.moveTo(cx + Math.cos(a) * rIn, cy + Math.sin(a) * rIn);
      ctx.lineTo(cx + Math.cos(a - spread) * outerR, cy + Math.sin(a - spread) * outerR);
      ctx.lineTo(cx + Math.cos(a + spread) * outerR, cy + Math.sin(a + spread) * outerR);
      ctx.closePath();
      ctx.fill();
    }
    ctx.restore();
  };
  const paintMain = (ctx: CanvasRenderingContext2D, vel: CellSource, t: number, sv: SourceVideo,
    mainEv?: TimelineEvent, shownEv?: TimelineEvent) => {
    const isRapBounce = song.mode === "baby_rap";
    const mainElapsed = mainEv ? Math.max(0, t - mainEv.tSec) : 99;
    const isOtomatScratch = mainEv?.kind === "otomat_scratch";
    const isOtomatPhrase = mainEv?.kind === "otomat_phrase";
    const isOtomatHit = mainEv?.kind === "otomat_hit" || isOtomatScratch;
    const isOtomatActive = isOtomatHit || isOtomatPhrase;
    const isOtomatDrop = mainEv?.kind === "otomat_drop";
    const isOtomatIntro = mainEv?.kind === "otomat_intro" || shownEv?.kind === "otomat_intro";
    if (isOtomatSong && shownEv && !isOtomatScratch) {
      const approxSrcSec = shownEv.sourceStartSec + Math.max(0, t - shownEv.tSec);
      captureClipFrame(shownEv.clipId, approxSrcSec, vel);
    }

    const bar = isOtomatSong && song.bpm > 0 ? (t * song.bpm) / 240 : -1;
    const inDrop1 = isOtomatSong && bar >= 10 && bar < 14 && !isOtomatDrop && !isOtomatIntro;
    const inBuild2 = isOtomatSong && bar >= 20 && bar < 22 && !isOtomatDrop && !isOtomatIntro;
    const inFinalDrop = isOtomatSong && bar >= 22 && bar < 26 && !isOtomatDrop && !isOtomatIntro;
    const inBuildShake = isOtomatSong && ((bar >= 8 && bar < 10) || (bar >= 20 && bar < 22)) && isOtomatHit;

    // パターン別・ドロップ＆ラスサビの専用画面演出！
    // A. やまびこダブ・高速ピンポン（otomat_hyper）: 縦3分割ウェーブ（左→中→右に光と動きが走る！）
    if (beatStyle === "otomat_hyper" && (inDrop1 || inFinalDrop) && otomatPadClips.length >= 2) {
      ctx.fillStyle = "#fff8f2";
      ctx.fillRect(0, 0, SIZE, SIZE);
      const ids = [0, 1, 2].map((i) => otomatPadClips[i % otomatPadClips.length]);
      const cols = ["#4ecdc4", "#f07167", "#f6bd60"];
      const gap = 5;
      const w3 = Math.floor((SIZE - gap * 2) / 3);
      const rects: Rect[] = [
        { x: 0, y: 0, w: w3, h: SIZE },
        { x: w3 + gap, y: 0, w: w3, h: SIZE },
        { x: (w3 + gap) * 2, y: 0, w: SIZE - (w3 + gap) * 2, h: SIZE },
      ];
      const allowFlip = !isOtomatPhrase && shownEv?.kind !== "otomat_phrase";
      const activeIdx = shownEv ? (shownEv.hitIndex ?? 0) % 3 : 1;
      for (let i = 0; i < 3; i++) {
        const isHitCell = i === activeIdx;
        const src: CellSource = isHitCell ? vel : getLoopFrame(ids[i], t, i * 4, vel);
        const cellZoom = isHitCell && isOtomatActive ? 1 + (isOtomatPhrase ? 0.08 : 0.14) * Math.exp(-mainElapsed * 16) : 1;
        drawVideoCell(ctx, src, rects[i], {
          flipX: allowFlip && (i === 2 ? !((shownEv?.hitIndex ?? 0) % 2 === 1) : isHitCell && (shownEv?.hitIndex ?? 0) % 2 === 1),
          zoom: cellZoom,
          fastBg: true,
          crop: true,
        });
        if (isHitCell && isOtomatActive && mainElapsed < 0.13) {
          ctx.save();
          ctx.strokeStyle = cols[i];
          ctx.lineWidth = Math.max(8, Math.round(SIZE * 0.018));
          const lw = ctx.lineWidth / 2;
          ctx.strokeRect(rects[i].x + lw, rects[i].y + lw, rects[i].w - ctx.lineWidth, rects[i].h - ctx.lineWidth);
          ctx.restore();
        }
      }
      return;
    }

    // B. DJスクラッチ・ヒップホップ（otomat_hiphop）: ドロップ1は上下2分割、ラスサビはレコード盤風丸フレーム＋ビートバウンス！
    if (beatStyle === "otomat_hiphop" && inDrop1 && otomatPadClips.length >= 2) {
      ctx.fillStyle = "#fff8f2";
      ctx.fillRect(0, 0, SIZE, SIZE);
      const ids = [otomatPadClips[0], otomatPadClips[1]];
      const cols = ["#f07167", "#7b8cde"];
      const gap = 5;
      const halfH = Math.floor((SIZE - gap) / 2);
      const rects: Rect[] = [
        { x: 0, y: 0, w: SIZE, h: halfH },
        { x: 0, y: halfH + gap, w: SIZE, h: SIZE - halfH - gap },
      ];
      const allowFlip = !isOtomatPhrase && shownEv?.kind !== "otomat_phrase";
      const isBottom = shownEv ? shownEv.clipId === ids[1] || (shownEv.clipId !== ids[0] && (shownEv.hitIndex ?? 0) % 2 === 1) : false;
      for (let i = 0; i < 2; i++) {
        const isHitCell = i === (isBottom ? 1 : 0);
        const baseSrc = isHitCell ? (isOtomatScratch && shownEv ? getReverseFrame(shownEv.clipId, mainElapsed, vel) : vel) : getLoopFrame(ids[i], t, i * 4, vel);
        const cellZoom = isHitCell && isOtomatActive ? 1 + (isOtomatPhrase ? 0.08 : 0.13) * Math.exp(-mainElapsed * 16) : 1;
        drawVideoCell(ctx, baseSrc, rects[i], {
          flipX: isHitCell ? (allowFlip && shownEv ? (shownEv.hitIndex ?? 0) % 2 === 1 : false) : i === 1,
          zoom: cellZoom,
          fastBg: true,
          crop: true,
        });
        if (isHitCell && isOtomatActive && mainElapsed < 0.14) {
          ctx.save();
          ctx.strokeStyle = cols[i];
          ctx.lineWidth = Math.max(8, Math.round(SIZE * 0.018));
          const lw = ctx.lineWidth / 2;
          ctx.strokeRect(rects[i].x + lw, rects[i].y + lw, rects[i].w - ctx.lineWidth, rects[i].h - ctx.lineWidth);
          ctx.restore();
        }
      }
      return;
    }

    if (beatStyle === "otomat_hiphop" && inFinalDrop && otomatPadClips.length >= 2) {
      // 背景に別の動画を明るく表示＋中央にレコード盤風サークル枠で主役がビートに揺れる！
      const bgId = otomatPadClips[1];
      drawVideoCell(ctx, getLoopFrame(bgId, t, 2, vel), { x: 0, y: 0, w: SIZE, h: SIZE }, {
        fastBg: true,
        crop: true,
      });
      const r = Math.round(SIZE * (0.35 + (isOtomatHit ? 0.03 * Math.exp(-mainElapsed * 16) : 0)));
      const cx = SIZE / 2;
      const cy = SIZE / 2;
      const tilt = isOtomatScratch ? Math.sin(mainElapsed * 42) * 0.16 : isOtomatHit ? ((shownEv?.hitIndex ?? 0) % 2 === 0 ? 0.05 : -0.05) * Math.exp(-mainElapsed * 12) : 0;
      ctx.save();
      ctx.translate(cx, cy);
      ctx.rotate(tilt);
      ctx.beginPath();
      ctx.arc(0, 0, r, 0, Math.PI * 2);
      ctx.clip();
      const fgSrc = isOtomatScratch && shownEv ? getReverseFrame(shownEv.clipId, mainElapsed, vel) : vel;
      drawVideoCell(ctx, fgSrc, { x: -r, y: -r, w: r * 2, h: r * 2 }, {
        flipX: shownEv ? (shownEv.hitIndex ?? 0) % 2 === 1 : false,
        zoom: 1.08,
        fastBg: true,
        crop: true,
      });
      ctx.restore();
      ctx.save();
      ctx.strokeStyle = isOtomatScratch ? "#f6bd60" : "#ffffff";
      ctx.lineWidth = Math.max(8, Math.round(SIZE * 0.02));
      ctx.beginPath();
      ctx.arc(cx, cy, r, 0, Math.PI * 2);
      ctx.stroke();
      ctx.restore();
      return;
    }

    // C. お祭り・手拍子ビート（otomat_matsuri）: 主役フルスクリーン＋左右/下から相方がひょっこり飛び出す「お祭り飛び出しワイプ」！
    if (beatStyle === "otomat_matsuri" && (inDrop1 || inFinalDrop) && otomatPadClips.length >= 2) {
      const zoomM = isOtomatHit ? 1 + 0.11 * Math.exp(-mainElapsed * 18) : 1;
      drawVideoCell(ctx, vel, { x: 0, y: 0, w: SIZE, h: SIZE }, {
        dateLabel: sv.dateLabel,
        flipX: shownEv ? (shownEv.hitIndex ?? 0) % 2 === 1 : false,
        zoom: zoomM,
        fastBg: mobile,
        crop: useCrop,
      });
      // お祭り紅白・ゴールド外枠
      ctx.save();
      ctx.strokeStyle = (shownEv?.hitIndex ?? 0) % 2 === 0 ? "#f07167" : "#f6bd60";
      ctx.lineWidth = Math.max(10, Math.round(SIZE * 0.022));
      const lw = ctx.lineWidth / 2;
      ctx.strokeRect(lw, lw, SIZE - ctx.lineWidth, SIZE - ctx.lineWidth);
      ctx.restore();
      // 左右下から相方クリップがぴょこぴょこ飛び出す丸角ワイプ（ラスサビは左右2人！）
      const wipeCount = inFinalDrop ? 2 : 1;
      const wSize = Math.round(SIZE * 0.30);
      for (let i = 0; i < wipeCount; i++) {
        const wId = otomatPadClips[(i + 1) % otomatPadClips.length];
        const bounce = isOtomatHit ? Math.round(14 * Math.exp(-mainElapsed * 16)) : 0;
        const wx = i === 0 ? 18 : SIZE - wSize - 18;
        const wy = SIZE - wSize - 18 - bounce;
        ctx.save();
        ctx.beginPath();
        ctx.roundRect(wx, wy, wSize, wSize, 18);
        ctx.clip();
        drawVideoCell(ctx, getLoopFrame(wId, t, i * 5 + 2, vel), { x: wx, y: wy, w: wSize, h: wSize }, {
          fastBg: true,
          crop: true,
        });
        ctx.restore();
        ctx.save();
        ctx.strokeStyle = "#ffffff";
        ctx.lineWidth = 5;
        ctx.beginPath();
        ctx.roundRect(wx, wy, wSize, wSize, 18);
        ctx.stroke();
        ctx.restore();
      }
      return;
    }

    // D. クラブ4つ打ち（otomat_beat）＆共通ビルドアップ:
    // 1. ラスサビ（Bars 22-25）: 4分割ドラムパッド（全マス明るくアニメーション・鳴ったマスだけポップ枠＆ズーム！）
    if (inFinalDrop && otomatPadClips.length >= 2) {
      ctx.fillStyle = "#fff8f2";
      ctx.fillRect(0, 0, SIZE, SIZE);
      const padIds = [0, 1, 2, 3].map((i) => otomatPadClips[i % otomatPadClips.length]);
      const padColors = ["#f07167", "#f6bd60", "#4ecdc4", "#7b8cde"];
      const gap = 5;
      const half = Math.floor((SIZE - gap) / 2);
      const rects: Rect[] = [
        { x: 0, y: 0, w: half, h: half },
        { x: half + gap, y: 0, w: SIZE - half - gap, h: half },
        { x: 0, y: half + gap, w: half, h: SIZE - half - gap },
        { x: half + gap, y: half + gap, w: SIZE - half - gap, h: SIZE - half - gap },
      ];
      let activeIdx = shownEv ? padIds.indexOf(shownEv.clipId) : -1;
      if (activeIdx < 0 && shownEv) activeIdx = (shownEv.hitIndex ?? 0) % 4;
      const allowFlip = !isOtomatPhrase && shownEv?.kind !== "otomat_phrase";
      for (let i = 0; i < 4; i++) {
        const isHitCell = i === activeIdx;
        const src: CellSource = isHitCell ? vel : getLoopFrame(padIds[i], t, i * 3, vel);
        const cellZoom = isHitCell && isOtomatActive ? 1 + (isOtomatPhrase ? 0.08 : 0.15) * Math.exp(-mainElapsed * 18) : 1;
        drawVideoCell(ctx, src, rects[i], {
          highlight: false,
          borderOnly: false,
          flipX: isHitCell ? (allowFlip && shownEv ? (shownEv.hitIndex ?? 0) % 2 === 1 : false) : i >= otomatPadClips.length,
          zoom: cellZoom,
          fastBg: true,
          crop: true,
        });
        if (isHitCell && isOtomatActive && mainElapsed < 0.14) {
          ctx.save();
          ctx.strokeStyle = padColors[i];
          ctx.lineWidth = Math.max(8, Math.round(SIZE * 0.018));
          const lw = ctx.lineWidth / 2;
          ctx.strokeRect(rects[i].x + lw, rects[i].y + lw, rects[i].w - ctx.lineWidth, rects[i].h - ctx.lineWidth);
          ctx.restore();
        }
      }
      return;
    }

    // 2. ドロップ1（Bars 10-13）＆ オールスタービルドアップ（Bars 20-21）: 左右2分割バトル画面（全マス明るくアニメーション！）
    if ((inDrop1 || inBuild2) && otomatPadClips.length >= 2) {
      ctx.fillStyle = "#fff8f2";
      ctx.fillRect(0, 0, SIZE, SIZE);
      const leftId = otomatPadClips[0];
      const rightId = inBuild2 && otomatPadClips.length >= 3 ? otomatPadClips[2] : otomatPadClips[1];
      const sideColors = ["#f07167", "#4ecdc4"];
      const gap = 5;
      const halfW = Math.floor((SIZE - gap) / 2);
      const rects: Rect[] = [
        { x: 0, y: 0, w: halfW, h: SIZE },
        { x: halfW + gap, y: 0, w: SIZE - halfW - gap, h: SIZE },
      ];
      const isRightActive = shownEv
        ? shownEv.clipId === rightId || (shownEv.clipId !== leftId && (shownEv.hitIndex ?? 0) % 2 === 1)
        : false;
      const buildProg = inBuild2 ? Math.max(0, Math.min(1, (bar - 20) / 1.5)) : 0;
      const shakeX = inBuildShake ? Math.sin(t * 95) * (4 + buildProg * 6) : 0;
      const shakeY = inBuildShake ? Math.cos(t * 110) * (3 + buildProg * 5) : 0;
      ctx.save();
      ctx.translate(shakeX, shakeY);
      const ids = [leftId, rightId];
      const allowFlip = !isOtomatPhrase && shownEv?.kind !== "otomat_phrase";
      for (let i = 0; i < 2; i++) {
        const isHitCell = i === (isRightActive ? 1 : 0);
        const src: CellSource = isHitCell ? vel : getLoopFrame(ids[i], t, i * 4, vel);
        const cellZoom = (isHitCell && isOtomatActive ? 1 + (isOtomatPhrase ? 0.08 : 0.13) * Math.exp(-mainElapsed * 18) : 1) + buildProg * 0.08;
        drawVideoCell(ctx, src, rects[i], {
          highlight: false,
          borderOnly: false,
          flipX: isHitCell ? (allowFlip && shownEv ? (shownEv.hitIndex ?? 0) % 2 === 1 : false) : i === 1,
          zoom: cellZoom,
          fastBg: true,
          crop: true,
        });
        if (isHitCell && isOtomatActive && mainElapsed < 0.13) {
          ctx.save();
          ctx.strokeStyle = sideColors[i];
          ctx.lineWidth = Math.max(8, Math.round(SIZE * 0.018));
          const lw = ctx.lineWidth / 2;
          ctx.strokeRect(rects[i].x + lw, rects[i].y + lw, rects[i].w - ctx.lineWidth, rects[i].h - ctx.lineWidth);
          ctx.restore();
        }
      }
      ctx.restore();
      return;
    }

    // 3. 通常1画面（コールドオープン / Aメロ / ビルドアップ1 / スクラッチ瞬間 / オチ・決め声 / 通常曲）
    const build1Prog = isOtomatSong && bar >= 8 && bar < 10 ? Math.max(0, Math.min(1, (bar - 8) / 1.5)) : 0;
    const zoom = isOtomatIntro
      ? 1
      : isOtomatDrop
      ? 1 + 0.18 * Math.exp(-mainElapsed * 9)
      : isOtomatScratch
      ? 1.12
      : isOtomatPhrase
      ? 1 + 0.08 * Math.exp(-mainElapsed * 10)
      : isOtomatHit
      ? 1 + 0.11 * Math.exp(-mainElapsed * 18) + build1Prog * 0.10
      : isRapBounce && mainEv
      ? 1 + 0.045 * Math.exp(-mainElapsed * 14)
      : 1;
    const shakeX = inBuildShake ? Math.sin(t * 95) * (4 + build1Prog * 6) : 0;
    const shakeY = inBuildShake ? Math.cos(t * 110) * (3 + build1Prog * 5) : 0;
    const scratchTilt = isOtomatScratch ? Math.sin(mainElapsed * 44) * 0.12 : 0;
    const drawSrc = isOtomatScratch && shownEv ? getReverseFrame(shownEv.clipId, mainElapsed, vel) : vel;
    ctx.save();
    if (shakeX || shakeY) ctx.translate(shakeX, shakeY);
    if (scratchTilt) {
      ctx.translate(SIZE / 2, SIZE / 2);
      ctx.rotate(scratchTilt);
      ctx.translate(-SIZE / 2, -SIZE / 2);
    }
    drawVideoCell(ctx, drawSrc, { x: 0, y: 0, w: SIZE, h: SIZE }, {
      dateLabel: sv.dateLabel,
      highlight: isOtomatDrop || (isOtomatActive && mainElapsed < 0.09),
      flipX: isRapBounce && shownEv && !isOtomatIntro && !isOtomatPhrase && shownEv.kind !== "otomat_phrase" ? (shownEv.hitIndex ?? 0) % 2 === 1 : false,
      zoom,
      fastBg: mobile,
      crop: useCrop,
    });
    ctx.restore();

    // オチ・決め声（otomat_drop）の瞬間だけポップな集中線を一瞬描画（お祭り時はゴールド集中線！）
    if (isOtomatDrop && mainElapsed < 0.30) {
      const lineColor = beatStyle === "otomat_matsuri" ? "255, 224, 130" : "255, 255, 255";
      drawSpeedLines(ctx, Math.max(0, 1 - mainElapsed / 0.30) * 0.72, lineColor);
    }
  };
  const paintInset = (ctx: CanvasRenderingContext2D, pipVideoEl: CellSource, activeMel: boolean) => {
    const pipSize = Math.round(SIZE * 0.27);
    const pipRect: Rect = { x: SIZE - pipSize - 18, y: 18, w: pipSize, h: pipSize };
    ctx.save();
    ctx.shadowColor = "rgba(0, 0, 0, 0.45)";
    ctx.shadowBlur = 14;
    ctx.shadowOffsetY = 5;
    ctx.fillStyle = "#10131c";
    ctx.beginPath();
    ctx.roundRect(pipRect.x, pipRect.y, pipRect.w, pipRect.h, 16);
    ctx.fill();
    ctx.restore();
    ctx.save();
    ctx.beginPath();
    ctx.roundRect(pipRect.x, pipRect.y, pipRect.w, pipRect.h, 16);
    ctx.clip();
    if (pipVideoEl instanceof HTMLCanvasElement) ctx.drawImage(pipVideoEl, pipRect.x, pipRect.y);
    else drawVideoCell(ctx, pipVideoEl, pipRect, { fastBg: mobile, crop: useCrop });
    ctx.restore();
    // 外枠（発声中はくっきり白枠、音符の間も落ち着いた半透明白枠でキープ）
    ctx.save();
    ctx.strokeStyle = activeMel ? "rgba(255, 255, 255, 0.98)" : "rgba(255, 255, 255, 0.55)";
    ctx.lineWidth = activeMel ? 5 : 3;
    ctx.beginPath();
    ctx.roundRect(pipRect.x, pipRect.y, pipRect.w, pipRect.h, 16);
    ctx.stroke();
    ctx.restore();
  };

  let fastFallbackReason = "";
  if (!isFixedGrid && typeof VideoDecoder !== "undefined" && typeof VideoEncoder !== "undefined"
      && videos.every(v => v.file || v.objectUrl.startsWith("blob:")) && totalFrames <= FPS * 300) {
    try {
      const { renderFastMp4 } = await import("./fastMp4");
      let lastMelNote: TimelineEvent | undefined = melodyVoiceEvs[0];
      const frames = Array.from({length: totalFrames}, (_, index) => {
        const t = index / FPS;
        const active = sortedTl.filter(ev => ev.tSec <= t && t <= ev.tSec + ev.durSec);
        const {sv, targetSec, mainEv, shownEv} = planFrame(t, active);
        const note = active.find(ev => ev.kind === "melody_voice");
        if (note) lastMelNote = note;
        // 実際に歌っている音符の動画へワイプを切り替え、FPS 刻みへ量子化して軽量キャッシュで使い回す
        const pipEv = note ?? lastMelNote;
        const pipSv = pipEv ? videoById.get(pipEv.videoId) : undefined;
        const pip = melodySpanStart >= 0 && t >= melodySpanStart && t <= melodySpanEnd && pipEv && pipSv
          ? {
              sv: pipSv,
              t: Number(
                wrapForwardTime(
                  note
                    ? pipEv.sourceStartSec + Math.round(Math.max(0, t - note.tSec) * FPS) / FPS
                    : pipEv.sourceStartSec,
                  pipSv.durationSec,
                  pipEv.sourceStartSec
                ).toFixed(4)
              ),
            }
          : undefined;
        return {sv, targetSec, pip, mainEv, shownEv, singing: Boolean(note)};
      });
      const result = await renderFastMp4(song, SIZE, FPS, frames,
        paintMain, paintInset, (context, sample, size) => {
          drawVideoCell(context, sample, {x:0,y:0,w:size,h:size}, {fastBg:mobile,crop:useCrop});
        }, onProgress, fast && useCrop ? savedClips : undefined);
      return { ...result, extension: "mp4" };
    } catch (error) {
      maxChronoDate = "";
      heldSungEv = undefined;
      heldSungStart = -10;
      clipLoops.clear();
      fastFallbackReason = error instanceof Error ? error.message : String(error);
      console.warn("高速MP4を使用できないため標準の書き出しに切り替えます", error);
      onProgress?.(2, "互換方式で動画を書き出しています…");
    }
  }
  const webCodecsOk = await canUseWebCodecsMp4(SIZE, FPS, song.audioBuffer.sampleRate);
  if (!webCodecsOk) {
    return await buildMvWithMediaRecorder(song, videos, SIZE, onProgress);
  }
  if (isFixedGrid) {
    for (const s of slotSources) {
      slotVideoEls.push(await loadVideoElement(s.video.objectUrl));
    }
  } else {
    if (bgPool.length > 0) {
      bgVideoEl = await loadVideoElement(bgPool[0].objectUrl);
    }

    // 声イベント用の動画だけを事前ロード（スマホはハードウェアデコーダ上限枯渇による黒画面・フリーズを防ぐため、bgVideoEl 1本を使い回す！）
    if (!mobile) {
      const neededIds = new Set<string>();
      for (const ev of song.timeline) neededIds.add(ev.videoId);
      for (const vid of neededIds) {
        const sv = videoById.get(vid);
        if (sv?.objectUrl) singleVideoPool.set(vid, await loadVideoElement(sv.objectUrl));
      }
    }
    if (melodyVoiceEvs.length > 0) {
      const mv = videoById.get(melodyVoiceEvs[0].videoId) || videos[0];
      if (mv?.objectUrl) {
        pipVideoEl = await loadVideoElement(mv.objectUrl);
      }
    }
  }

  // 2. MP4 Muxer + VideoEncoder + AudioEncoder の初期化
  const target = new ArrayBufferTarget();
  const muxer = new Muxer({
    target,
    video: { codec: "avc", width: SIZE, height: SIZE },
    audio: { codec: "aac", numberOfChannels: 2, sampleRate: song.audioBuffer.sampleRate },
    fastStart: "in-memory",
  });

  let encodeErr: unknown = null;
  const videoEncoder = new VideoEncoder({
    output: (chunk, meta) => muxer.addVideoChunk(chunk, meta),
    error: (e) => { encodeErr ??= e; console.error("VideoEncoder error:", e); },
  });

  // H.264 High Profile → Baseline フォールバック
  const codecCandidates = ["avc1.640028", "avc1.4d0028", "avc1.420028"];
  let chosenCodec = codecCandidates[0];
  const videoBitrate = fast ? 950_000 : mobile ? 2_000_000 : 3_500_000;
  for (const c of codecCandidates) {
    const sup = await VideoEncoder.isConfigSupported({
      codec: c,
      width: SIZE,
      height: SIZE,
      bitrate: videoBitrate,
      framerate: FPS,
    });
    if (sup.supported) {
      chosenCodec = c;
      break;
    }
  }

  videoEncoder.configure({
    codec: chosenCodec,
    width: SIZE,
    height: SIZE,
    bitrate: videoBitrate,
    framerate: FPS,
  });

  const audioEncoder = new AudioEncoder({
    output: (chunk, meta) => muxer.addAudioChunk(chunk, meta),
    error: (e) => { encodeErr ??= e; console.error("AudioEncoder error:", e); },
  });
  audioEncoder.configure({
    codec: "mp4a.40.2",
    numberOfChannels: 2,
    sampleRate: song.audioBuffer.sampleRate,
    bitrate: 192_000,
  });

  // 3. 音声トラックを先にAACエンコード
  onProgress?.(6, "音声をエンコード中...");
  const sr = song.audioBuffer.sampleRate;
  const ch0 = song.audioBuffer.getChannelData(0);
  const ch1 = song.audioBuffer.numberOfChannels > 1 ? song.audioBuffer.getChannelData(1) : ch0;
  const chunkFrames = 1024;
  for (let offset = 0; offset < song.audioBuffer.length; offset += chunkFrames) {
    const len = Math.min(chunkFrames, song.audioBuffer.length - offset);
    const planar = new Float32Array(len * 2);
    planar.set(ch0.subarray(offset, offset + len), 0);
    planar.set(ch1.subarray(offset, offset + len), len);
    const audioData = new AudioData({
      format: "f32-planar",
      sampleRate: sr,
      numberOfFrames: len,
      numberOfChannels: 2,
      timestamp: Math.round((offset / sr) * 1_000_000),
      data: planar,
    });
    audioEncoder.encode(audioData);
    audioData.close();
  }

  // 4. 映像フレームを1フレームずつCanvasへ描画してH.264エンコード
  const canvas = document.createElement("canvas");
  canvas.width = SIZE;
  canvas.height = SIZE;
  const ctx = canvas.getContext("2d")!;

  ctx.fillStyle = "#10131c";
  ctx.fillRect(0, 0, SIZE, SIZE);
  try {
  for (let f = 0; f < totalFrames; f++) {
    const t = f / FPS;
    if (isFixedGrid) {
      ctx.fillStyle = "#10131c";
      ctx.fillRect(0, 0, SIZE, SIZE);
    }

    // この時刻に発声中の声イベントをすべて取得
    const activeEvs = sortedTl.filter((ev) => ev.tSec <= t && t <= ev.tSec + ev.durSec);

    if (isFixedGrid) {
      // 3x3: 9音源以下は完全固定（ちらつきゼロ）。10音源以上使う場合は一番長く休んでいる1マスだけ静かに差し替え！
      const activeBySlot = new Map<number, (typeof sortedTl)[number]>();
      for (const ev of activeEvs) {
        let sIdx = ev.slotIndex !== undefined ? ev.slotIndex % nSlots : clipToSlot.get(ev.clipId);
        if (sIdx === undefined || slotSources[sIdx].clipId !== ev.clipId) {
          // 既にどこかのスロットにこのclipIdがいればそのまま使う
          const existingIdx = slotSources.findIndex((s) => s.clipId === ev.clipId);
          if (existingIdx >= 0) {
            sIdx = existingIdx;
          } else {
            // 最も長く発声していない1マスだけを静かに差し替え（他の8マスは不動！）
            let lruIdx = 0;
            let oldest = Infinity;
            for (let i = 0; i < nSlots; i++) {
              if (!activeBySlot.has(i) && slotSources[i].lastActiveSec < oldest) {
                oldest = slotSources[i].lastActiveSec;
                lruIdx = i;
              }
            }
            sIdx = lruIdx;
            const newVid = videoById.get(ev.videoId) || videos[0];
            slotSources[sIdx] = {
              video: newVid,
              baseStart: ev.sourceStartSec,
              clipId: ev.clipId,
              lastActiveSec: t,
            };
          }
          clipToSlot.set(ev.clipId, sIdx);
        }
        slotSources[sIdx].lastActiveSec = t;
        activeBySlot.set(sIdx, ev);
      }

      await Promise.all(
        slotSources.map(async (slot, idx) => {
          const vel = slotVideoEls[idx];
          if (vel.src !== slot.video.objectUrl) {
            await switchVideoSource(vel, slot.video.objectUrl);
          }
          const act = activeBySlot.get(idx);
          const targetSec = act
            ? wrapForwardTime(act.sourceStartSec + Math.max(0, t - act.tSec), slot.video.durationSec, act.sourceStartSec)
            : wrapForwardTime(Math.max(0, slot.baseStart - 1.0 + ((t + idx * 0.41) % 2.4)), slot.video.durationSec, 0);
          await seekVideo(vel, targetSec);
        })
      );

      const isRapBounce = song.mode === "baby_rap";
      for (let idx = 0; idx < nSlots; idx++) {
        const act = activeBySlot.get(idx);
        const elapsed = act ? Math.max(0, t - act.tSec) : 99;
        drawVideoCell(ctx, slotVideoEls[idx], gridRects[idx], {
          highlight: Boolean(act),
          borderOnly: !act,
          flipX: isRapBounce && act ? (act.hitIndex ?? 0) % 2 === 1 : false,
          zoom: isRapBounce && act ? 1 + 0.085 * Math.exp(-elapsed * 16) : 1,
          fastBg: mobile,
          crop: useCrop,
        });
      }
    } else {
      // 通常1画面（メイン画面は合いの手の声＆背景カットを滑らかに表示し、後半赤ちゃんメロディ中は右上に小枠PiPを重ねる！）
      const {sv, targetSec, useBgEl, mainEv, shownEv} = planFrame(t, activeEvs);
      let vel: HTMLVideoElement;
      if ((mobile || useBgEl) && bgVideoEl && sv.objectUrl) {
        if (bgVideoEl.src !== sv.objectUrl) {
          await switchVideoSource(bgVideoEl, sv.objectUrl);
        }
        vel = bgVideoEl;
      } else {
        vel = singleVideoPool.get(sv.id) || bgVideoEl || singleVideoPool.values().next().value!;
      }
      await seekVideo(vel, targetSec, mobile ? 700 : 450);
      paintMain(ctx, vel, t, sv, mainEv, shownEv);

      // 後半サビの赤ちゃんメロディ区間中は、実際に歌っている声の動画を右上のPiP枠へ切り替えて表示！
      if (pipVideoEl && melodySpanStart >= 0 && t >= melodySpanStart && t <= melodySpanEnd) {
        const activeMel = activeEvs.find((ev) => ev.kind === "melody_voice");
        const pipEv = activeMel ?? [...melodyVoiceEvs].reverse().find((ev) => ev.tSec <= t) ?? melodyVoiceEvs[0];
        const pipSv = pipEv ? videoById.get(pipEv.videoId) : undefined;
        if (pipSv?.objectUrl && pipVideoEl.src !== pipSv.objectUrl) {
          await switchVideoSource(pipVideoEl, pipSv.objectUrl);
        }
        const pipTargetSec = pipEv
          ? wrapForwardTime(
              activeMel ? pipEv.sourceStartSec + Math.max(0, t - activeMel.tSec) : pipEv.sourceStartSec,
              pipSv?.durationSec,
              pipEv.sourceStartSec
            )
          : 0;
        await seekVideo(pipVideoEl, pipTargetSec, mobile ? 600 : 450);

        paintInset(ctx, pipVideoEl, Boolean(activeMel));
      }
    }

    const vf = new VideoFrame(canvas, {
      timestamp: Math.round((f / FPS) * 1_000_000),
      duration: Math.round((1 / FPS) * 1_000_000),
    });
    try {
      if (encodeErr) throw encodeErr;
      videoEncoder.encode(vf, { keyFrame: f % (FPS * 2) === 0 });
    } finally {
      vf.close();
    }

    // キュー詰まり・スマホGPUメモリ溢れ防止（バックプレッシャ制御）
    const maxQueue = mobile ? 3 : 8;
    while (!encodeErr && videoEncoder.encodeQueueSize > maxQueue) {
      await new Promise((r) => setTimeout(r, 12));
    }
    if (encodeErr) throw encodeErr;
    if (f % 12 === 0) {
      const pct = Math.min(98, Math.round(8 + (f / totalFrames) * 90));
      const curSec = Math.min(Math.round(f / FPS), Math.round(song.durationSec));
      onProgress?.(pct, `思い出MVを書き出し中...（${curSec}秒 / ${Math.round(song.durationSec)}秒）`);
      if (mobile) await new Promise((r) => setTimeout(r, 0));
    }
  }

  onProgress?.(99, "MP4ファイルを仕上げ中...");
  await videoEncoder.flush();
  await audioEncoder.flush();
  muxer.finalize();

  const blob = new Blob([target.buffer], { type: "video/mp4" });
  onProgress?.(100, "完了！");
  return { url: URL.createObjectURL(blob), extension: "mp4", method: fastFallbackReason ? `標準MP4 (${fastFallbackReason})` : "標準MP4" };
  } finally {
    // ハードウェア動画デコーダ・エンコーダを確実に解放（スマホでの2曲目以降の黒画面・フリーズ防止！）
    try { if (videoEncoder.state !== "closed") videoEncoder.close(); } catch { /* ignore */ }
    try { if (audioEncoder.state !== "closed") audioEncoder.close(); } catch { /* ignore */ }
    releaseVideoElement(bgVideoEl);
    releaseVideoElement(pipVideoEl);
    for (const v of slotVideoEls) releaseVideoElement(v);
    for (const v of singleVideoPool.values()) releaseVideoElement(v);
  }
}
