import { readLocalVideoRange } from "../utils/readLocalVideoRange";
import { AudioClassifier, FilesetResolver } from "@mediapipe/tasks-audio";
import type { SourceVideo, SpeakerType, VoiceCategory, VoiceClip } from "../types";
import { verifyClipWithUbenwa } from "./ubenwa";

// 旧キャッシュがブラウザに残っていれば自動削除する
if (typeof caches !== "undefined") {
  caches.delete("babybeat-vtc2.2-q8-v1").catch(() => {});
  caches.delete("babybeat-deepfilter3-v1").catch(() => {});
}

interface FrameHit {
  startSec: number;
  endSec: number;
  score: number;
  category: VoiceCategory;
  speakerType: "baby" | "family";
}

let classifierPromise: Promise<AudioClassifier> | null = null;

export async function warmYamnet() {
  await getAudioClassifier();
}

async function getAudioClassifier(): Promise<AudioClassifier> {
  if (!classifierPromise) {
    classifierPromise = (async () => {
      const audio = await FilesetResolver.forAudioTasks("/mediapipe/wasm");
      return await AudioClassifier.createFromOptions(audio, {
        baseOptions: {
          modelAssetPath: "/mediapipe/yamnet.tflite",
        },
        maxResults: 521,
        scoreThreshold: 0.02,
      });
    })().catch((err) => {
      // A transient model-load failure must not poison later imports in this tab.
      classifierPromise = null;
      throw err;
    });
  }
  return classifierPromise;
}

/** 動画ファイルから撮影日 (YYYY.MM.DD) を取得（ファイル名 → lastModified フォールバック） */
export function extractDateLabelFromFile(file: File): string {
  const m = file.name.match(/(20\d{2})[-_]?(\d{2})[-_]?(\d{2})/);
  if (m) return `${m[1]}.${m[2]}.${m[3]}`;
  if (file.lastModified && file.lastModified > 946684800000) {
    const d = new Date(file.lastModified);
    const y = d.getFullYear();
    const mo = String(d.getMonth() + 1).padStart(2, "0");
    const da = String(d.getDate()).padStart(2, "0");
    return `${y}.${mo}.${da}`;
  }
  return "";
}

/** Float32Array (48kHz mono) をWAV Blob URLへエンコード */
export function encodeMonoWavUrl(samples: Float32Array, sr: number): string {
  const buffer = new ArrayBuffer(44 + samples.length * 2);
  const view = new DataView(buffer);
  const writeStr = (off: number, s: string) => {
    for (let i = 0; i < s.length; i++) view.setUint8(off + i, s.charCodeAt(i));
  };
  writeStr(0, "RIFF");
  view.setUint32(4, 36 + samples.length * 2, true);
  writeStr(8, "WAVE");
  writeStr(12, "fmt ");
  view.setUint32(16, 16, true);
  view.setUint16(20, 1, true);
  view.setUint16(22, 1, true);
  view.setUint32(24, sr, true);
  view.setUint32(28, sr * 2, true);
  view.setUint16(32, 2, true);
  view.setUint16(34, 16, true);
  writeStr(36, "data");
  view.setUint32(40, samples.length * 2, true);
  let off = 44;
  for (let i = 0; i < samples.length; i++) {
    const s = Math.max(-1, Math.min(1, samples[i]));
    view.setInt16(off, s < 0 ? s * 0x8000 : s * 0x7fff, true);
    off += 2;
  }
  return URL.createObjectURL(new Blob([buffer], { type: "audio/wav" }));
}

/** ステレオ AudioBuffer をWAV Blob URLへエンコード */
export function encodeStereoWavUrl(audioBuffer: AudioBuffer): string {
  const nCh = Math.min(2, audioBuffer.numberOfChannels);
  const len = audioBuffer.length;
  const sr = audioBuffer.sampleRate;
  const ch0 = audioBuffer.getChannelData(0);
  const ch1 = nCh > 1 ? audioBuffer.getChannelData(1) : ch0;

  const buffer = new ArrayBuffer(44 + len * 4);
  const view = new DataView(buffer);
  const writeStr = (off: number, s: string) => {
    for (let i = 0; i < s.length; i++) view.setUint8(off + i, s.charCodeAt(i));
  };
  writeStr(0, "RIFF");
  view.setUint32(4, 36 + len * 4, true);
  writeStr(8, "WAVE");
  writeStr(12, "fmt ");
  view.setUint32(16, 16, true);
  view.setUint16(20, 1, true);
  view.setUint16(22, 2, true);
  view.setUint32(24, sr, true);
  view.setUint32(28, sr * 4, true);
  view.setUint16(32, 4, true);
  view.setUint16(34, 16, true);
  writeStr(36, "data");
  view.setUint32(40, len * 4, true);
  let off = 44;
  for (let i = 0; i < len; i++) {
    const l = Math.max(-1, Math.min(1, ch0[i]));
    const r = Math.max(-1, Math.min(1, ch1[i]));
    view.setInt16(off, l < 0 ? l * 0x8000 : l * 0x7fff, true);
    view.setInt16(off + 2, r < 0 ? r * 0x8000 : r * 0x7fff, true);
    off += 4;
  }
  return URL.createObjectURL(new Blob([buffer], { type: "audio/wav" }));
}

/**
 * 移動RMS（30ms窓）＋持続時間フィルタ（45ms以上継続）で声の立ち上がり・終端を精密検出し、
 * 声の直前に鳴った単発のおもちゃ音・クリック音で切り出し先頭が前倒しされるのを防ぐ。
 */
export function tightTrimWithOffset(
  y: Float32Array,
  sr: number,
  maxSec = 2.4
): { seg: Float32Array; trimOffsetSec: number } {
  if (y.length === 0) return { seg: y, trimOffsetSec: 0 };

  const frameLen = Math.max(64, Math.round(0.03 * sr)); // 30ms
  const hopLen = Math.max(32, Math.round(0.01 * sr)); // 10ms
  const nFrames = Math.max(1, Math.floor((y.length - frameLen) / hopLen) + 1);
  const frameRms = new Float32Array(nFrames);
  let maxRms = 0;

  for (let f = 0; f < nFrames; f++) {
    const off = f * hopLen;
    const end = Math.min(y.length, off + frameLen);
    let sumSq = 0;
    for (let i = off; i < end; i++) sumSq += y[i] * y[i];
    const r = Math.sqrt(sumSq / Math.max(1, end - off));
    frameRms[f] = r;
    if (r > maxRms) maxRms = r;
  }
  if (maxRms < 1e-5) return { seg: y, trimOffsetSec: 0 };

  // 開始判定: maxRms の 18% 以上が 5フレーム (50ms) 以上連続する最初の位置（単発おもちゃ音を無視）
  const startThr = maxRms * 0.18;
  const minRun = 5;
  let startFrame = 0;
  let run = 0;
  let foundStart = false;
  for (let f = 0; f < nFrames; f++) {
    if (frameRms[f] >= startThr) {
      run++;
      if (run >= minRun) {
        startFrame = Math.max(0, f - minRun + 1);
        foundStart = true;
        break;
      }
    } else {
      run = 0;
    }
  }
  if (!foundStart) {
    // 非常に短い声の場合は最大RMSフレーム付近を採用
    let bestF = 0;
    for (let f = 1; f < nFrames; f++) {
      if (frameRms[f] > frameRms[bestF]) bestF = f;
    }
    startFrame = Math.max(0, bestF - 2);
  }

  const start = Math.max(0, startFrame * hopLen - Math.floor(0.015 * sr));
  const maxEnd = Math.min(y.length, start + Math.round(maxSec * sr));
  const maxEndFrame = Math.min(nFrames - 1, Math.floor(maxEnd / hopLen));

  // 終了判定: maxRms の 8% 以上が最後に 3フレーム (30ms) 連続した位置
  const endThr = maxRms * 0.08;
  let endFrame = maxEndFrame;
  let endRun = 0;
  for (let f = maxEndFrame; f >= startFrame; f--) {
    if (frameRms[f] >= endThr) {
      endRun++;
      if (endRun >= 3) {
        endFrame = Math.min(maxEndFrame, f + 3);
        break;
      }
    } else {
      endRun = 0;
    }
  }
  const end = Math.min(maxEnd, Math.max(start + Math.round(0.25 * sr), endFrame * hopLen + frameLen + Math.floor(0.05 * sr)));

  const seg = new Float32Array(end - start);
  let segPeak = 1e-6;
  for (let i = 0; i < seg.length; i++) {
    const v = y[start + i];
    seg[i] = v;
    const a = Math.abs(v);
    if (a > segPeak) segPeak = a;
  }
  const norm = 0.86 / segPeak;
  const atk = Math.min(Math.floor(0.01 * sr), seg.length);
  const rel = Math.min(Math.floor(0.045 * sr), seg.length);
  for (let i = 0; i < seg.length; i++) {
    let env = 1.0;
    if (i < atk) env = i / Math.max(1, atk);
    else if (i > seg.length - rel) env = (seg.length - i) / Math.max(1, rel);
    seg[i] = seg[i] * norm * env;
  }
  return { seg, trimOffsetSec: start / sr };
}

/**
 * ローパスフィルタ付き高速リサンプル。
 * 最も多い 48kHz→16kHz（ちょうど3:1）は OfflineAudioContext を生成せず、
 * 2段の2次バターワース・ローパス(6.8kHz)＋3:1間引きを純JSで実行（Android で数十倍高速）。
 */
function biquadLowpassInPlace(data: Float32Array, sr: number, cutoffHz: number) {
  const w0 = (2 * Math.PI * cutoffHz) / sr;
  const cosW0 = Math.cos(w0);
  const alpha = Math.sin(w0) / Math.SQRT2;
  const invA0 = 1 / (1 + alpha);
  const b0 = ((1 - cosW0) * 0.5) * invA0;
  const b1 = (1 - cosW0) * invA0;
  const b2 = b0;
  const a1 = (-2 * cosW0) * invA0;
  const a2 = (1 - alpha) * invA0;
  let x1 = 0, x2 = 0, y1 = 0, y2 = 0;
  for (let i = 0; i < data.length; i++) {
    const x0 = data[i];
    const y0 = b0 * x0 + b1 * x1 + b2 * x2 - a1 * y1 - a2 * y2;
    x2 = x1; x1 = x0;
    y2 = y1; y1 = y0;
    data[i] = y0;
  }
}

async function resampleMonoBandlimited(input: Float32Array, inSr: number, outSr: number): Promise<Float32Array> {
  if (inSr === outSr || input.length === 0) return input;
  const outLen = Math.max(1, Math.round((input.length * outSr) / inSr));
  if (inSr === 48000 && outSr === 16000) {
    const filtered = new Float32Array(input);
    biquadLowpassInPlace(filtered, 48000, 6800);
    biquadLowpassInPlace(filtered, 48000, 6800);
    const out = new Float32Array(outLen);
    for (let i = 0; i < outLen; i++) {
      out[i] = filtered[Math.min(i * 3, filtered.length - 1)];
    }
    return out;
  }
  try {
    const ctx = new OfflineAudioContext(1, outLen, outSr);
    const buf = ctx.createBuffer(1, input.length, inSr);
    buf.getChannelData(0).set(input);
    const src = ctx.createBufferSource();
    src.buffer = buf;

    if (outSr < inSr) {
      // ナイキスト周波数 (outSr/2) 未満で急峻に切るローパスフィルタを2段直列適用
      const lp1 = ctx.createBiquadFilter();
      lp1.type = "lowpass";
      lp1.frequency.value = outSr * 0.43; // 16kHz時 = 6.88kHz
      lp1.Q.value = 0.707;
      const lp2 = ctx.createBiquadFilter();
      lp2.type = "lowpass";
      lp2.frequency.value = outSr * 0.43;
      lp2.Q.value = 0.707;
      src.connect(lp1).connect(lp2).connect(ctx.destination);
    } else {
      src.connect(ctx.destination);
    }
    src.start(0);
    const rendered = await ctx.startRendering();
    return rendered.getChannelData(0);
  } catch {
    // フォールバック（万一 OfflineAudioContext が失敗した場合のみ）
    const out = new Float32Array(outLen);
    const ratio = inSr / outSr;
    for (let i = 0; i < outLen; i++) {
      const pos = i * ratio;
      const idx = Math.floor(pos);
      const frac = pos - idx;
      const a = input[Math.min(idx, input.length - 1)];
      const b = input[Math.min(idx + 1, input.length - 1)];
      out[i] = a + (b - a) * frac;
    }
    return out;
  }
}

/**
 * 0.975秒ウィンドウ全体を 128ms サブフレーム（64msホップ）で走査し、
 * 有声区間の中央ピッチ(Hz)・最高周期性(0..1)・有声フレーム割合を推定する。
 * 窓の後半に入る短い声も取りこぼさず、花火などの非周期ノイズを高精度に弾く。
 */
function analyzeWindowVoicing(frame16k: Float32Array): {
  medianHz: number;
  peakPeriodicity: number;
  voicedRatio: number;
} {
  const sr = 16000;
  const subLen = 2048; // 128ms
  const subHop = 1024; // 64ms
  const minLag = Math.floor(sr / 950); // ~17
  const maxLag = Math.floor(sr / 90);  // ~177
  if (frame16k.length < subLen) return { medianHz: 0, peakPeriodicity: 0, voicedRatio: 0 };

  const voicedHz: number[] = [];
  let peakPeriodicity = 0;
  let totalSubs = 0;

  for (let off = 0; off + subLen <= frame16k.length; off += subHop) {
    totalSubs++;
    let energy = 0;
    for (let i = 0; i < subLen; i += 2) {
      const v = frame16k[off + i];
      energy += v * v;
    }
    const rms = Math.sqrt(energy / (subLen / 2));
    if (rms < 0.015 || energy < 1e-6) continue;

    let bestLag = -1;
    let bestCorr = 0;
    for (let lag = minLag; lag <= maxLag; lag += 2) {
      let c = 0;
      const len = subLen - lag;
      for (let i = 0; i < len; i += 2) {
        c += frame16k[off + i] * frame16k[off + i + lag];
      }
      if (c > bestCorr) {
        bestCorr = c;
        bestLag = lag;
      }
    }
    const periodicity = bestLag > 0 ? bestCorr / energy : 0;
    if (periodicity > peakPeriodicity) peakPeriodicity = periodicity;
    if (bestLag > 0 && periodicity >= 0.22) {
      voicedHz.push(sr / bestLag);
    }
  }

  if (!voicedHz.length) {
    return { medianHz: 0, peakPeriodicity, voicedRatio: 0 };
  }
  voicedHz.sort((a, b) => a - b);
  return {
    medianHz: voicedHz[Math.floor(voicedHz.length / 2)],
    peakPeriodicity,
    voicedRatio: voicedHz.length / Math.max(1, totalSubs),
  };
}

// 赤ちゃん特化ラベル（純度重視: 汎用 Laughter / Speech / Squeal / Yell は含めない）
const BABY_LAUGH_LABELS = new Set(["Baby laughter", "Giggle", "Chuckle, chortle"]);
const BABY_BABBLE_LABELS = new Set(["Babbling", "Child speech, kid speaking", "Children shouting"]);
const BABY_CRY_LABELS = new Set(["Baby cry, infant cry", "Crying, sobbing", "Whimper"]);

// 親・家族の声ラベル（「親の声もいっしょ」モードで楽しく活用、赤ちゃん単独モードでは混入ガードに使用）
const FAMILY_VOICE_LABELS = new Set([
  "Speech",
  "Male speech, man speaking",
  "Female speech, woman speaking",
  "Conversation",
  "Laughter",
  "Chatter",
  "Narration, monologue",
]);

// 明確な大人発話ラベル（赤ちゃん単独モードで厳しく除外）
const ADULT_SPEECH_LABELS = new Set([
  "Speech",
  "Male speech, man speaking",
  "Female speech, woman speaking",
  "Conversation",
  "Narration, monologue",
]);

// 花火・騒音・環境音・音楽などの明確な非声ノイズ（どちらのモードでも確実に除外！）
const NOISE_BLOCK_LABELS = new Set([
  "Fireworks",
  "Firecracker",
  "Explosion",
  "Burst, pop",
  "Boom",
  "Gunshot, gunfire",
  "Applause",
  "Music",
  "Singing",
  "Vehicle",
  "Car",
  "Engine",
  "Traffic noise, roadway noise",
  "Water",
  "Stream",
  "Rain",
  "Wind",
  "White noise",
  "Static",
  "Television",
  "Radio",
  "Clapping",
  "Knock",
  "Thump, thud",
  "Slam",
  "Dish, pots, and pans",
  "Bark",
  "Dog",
  "Bird",
  "Siren",
  "Alarm",
  // おもちゃ・楽器・電子音・鈴・ガラガラ系（赤ちゃん声への混入を徹底ブロック！）
  "Bell",
  "Chime",
  "Wind chime",
  "Rattle",
  "Rattle (instrument)",
  "Maraca",
  "Glockenspiel",
  "Xylophone",
  "Marimba, xylophone",
  "Music box",
  "Musical instrument",
  "Keyboard (musical)",
  "Piano",
  "Synthesizer",
  "Percussion",
  "Drum",
  "Tambourine",
  "Beep, bleep",
  "Buzzer",
  "Whistle",
  "Squeak",
  "Clicking",
  "Tick",
  "Tap",
  "Wood",
  "Chink, clink",
  "Jingle (music)",
  "Jingle bell",
  "Pop music",
  "Lullaby",
  "Children's music",
]);

export interface ExtractBreakdown {
  openMs: number;
  audioReadMs: number;
  yamnetMs: number;
  ubenwaMs: number;
  ubenwaCalls: number;
}

/** 動画1本から赤ちゃんの声クリップを完全ブラウザ内で抽出する */
export async function extractBabyVoicesFromVideo(
  file: File,
  onProgress?: (msg: string) => void,
  existingVideoId?: string,
  handle?: FileSystemFileHandle,
  shouldYield?: () => boolean,
  prefetched?: { fullBuffer?: ArrayBuffer; headBuffer?: ArrayBuffer }
): Promise<{ video: SourceVideo; clips: VoiceClip[]; breakdown: ExtractBreakdown }> {
  const breakdown: ExtractBreakdown = { openMs: 0, audioReadMs: 0, yamnetMs: 0, ubenwaMs: 0, ubenwaCalls: 0 };
  const openStart = performance.now();
  const checkPriority = () => {
    if (shouldYield?.()) throw new DOMException("Composition requested", "AbortError");
  };
  checkPriority();
  onProgress?.(`${file.name} を読み込み中...`);
  const videoId = existingVideoId || `vid_${Date.now().toString(36)}_${Math.random().toString(36).slice(2, 7)}`;
  if (file.size === 0) {
    throw new Error("動画データを読み込めません。端末に保存してから選び直してください。");
  }
  const dateLabel = extractDateLabelFromFile(file);

  // A long MP4 may be mostly video bytes. Read only its AAC packets and
  // keep one analysis window at a time, then reread candidate segments.
  let reader: import("./mp4Audio").Mp4AudioReader | null = null;
  let durationSec: number;
  let mono16k: Float32Array = new Float32Array(0);
  let mono48k: Float32Array = new Float32Array(0);
  const { openMp4Audio, VerifiedLegacyAudioFallback, Mp4AudioUnsupported } = await import("./mp4Audio");
  // Only positively verified clips may allocate a whole-file and decoded PCM
  // buffer. File bytes alone don't bound PCM (e.g. a long low-bitrate MP4).
  if (!prefetched?.fullBuffer) {
    try {
      reader = await openMp4Audio(file, prefetched?.headBuffer);
    } catch (error) {
      if (error instanceof VerifiedLegacyAudioFallback) {
        // Verified safe for legacy decodeAudioData.
      } else if (error instanceof Mp4AudioUnsupported) {
        const isWebm = /\.webm$/i.test(file.name) || /^video\/webm(?:;|$)/i.test(file.type);
        if (isWebm) {
          const { allowsShortWebmFallback } = await import("./webmPreflight");
          if (!(await allowsShortWebmFallback(file))) {
            throw new Error("この WebM の長さ・音声形式を安全に確認できません。AAC-LC の MP4 に変換してください。");
          }
        } else {
          throw error;
        }
      } else {
        throw error;
      }
    }
  }
  breakdown.openMs += performance.now() - openStart;
  if (reader) {
    durationSec = reader.durationSec;
  } else {
    const tRead = performance.now();
    // ブラウザの Web Audio API で音声トラックをデコード（先読み済みバッファがあればI/O 0回！）
    const arrBuf = prefetched?.fullBuffer ?? await readLocalVideoRange(file, 0, file.size);
    const decodeCtx = new AudioContext();
    let decoded: AudioBuffer;
    try {
      decoded = await decodeCtx.decodeAudioData(arrBuf);
    } catch {
      throw new Error("この端末のブラウザで動画の音声を復号できません。別のブラウザで開くか、AAC-LC 音声付きの MP4 として書き出し直してください。");
    } finally {
      await decodeCtx.close();
    }

    durationSec = decoded.duration;
    const origSr = decoded.sampleRate;
    const monoOrig = new Float32Array(decoded.length);
    const nCh = decoded.numberOfChannels;
    for (let c = 0; c < nCh; c++) {
      const ch = decoded.getChannelData(c);
      for (let i = 0; i < decoded.length; i++) monoOrig[i] += ch[i] / nCh;
    }

    [mono16k, mono48k] = await Promise.all([
      resampleMonoBandlimited(monoOrig, origSr, 16000),
      resampleMonoBandlimited(monoOrig, origSr, 48000),
    ]);
    breakdown.audioReadMs += performance.now() - tRead;
  }
  const count16 = reader ? Math.floor(durationSec * 16000) : mono16k.length;
  const count48 = reader ? Math.floor(durationSec * 48000) : mono48k.length;
  const readRange = async (from: number, end: number, rate: number, reusePackets = false) => {
    if (!reader) throw new Error("音声の範囲読み込みが初期化されていません。");
    const t0 = performance.now();
    const native = await reader.read(from / rate, Math.min(durationSec, end / rate), { reusePackets });
    const pcm = await resampleMonoBandlimited(native, reader.sampleRate, rate);
    breakdown.audioReadMs += performance.now() - t0;
    if (pcm.length === end - from) return pcm;
    const aligned = new Float32Array(end - from);
    aligned.set(pcm.subarray(0, aligned.length));
    return aligned;
  };

  onProgress?.(`${file.name} をAI解析中（YAMNet 高精度フィルタ）...`);
  onProgress?.("音声AI（YAMNet）を準備中…");
  const classifier = await getAudioClassifier();
  onProgress?.("音声を解析中…");
  let yielded = performance.now();

  // 0.975秒ウィンドウ・0.35秒ホップの1パス完結で高速かつ高精度に走査＋末尾ウィンドウも必ずカバー
  const winLen = Math.floor(0.975 * 16000);
  const hopLen = Math.floor(0.35 * 16000);
  const positions: number[] = [];
  if (count16 <= winLen) {
    if (count16 >= 4800) positions.push(0);
  } else {
    for (let pos = 0; pos + winLen <= count16; pos += hopLen) {
      positions.push(pos);
    }
    const lastPos = count16 - winLen;
    if (positions.length === 0 || lastPos - positions[positions.length - 1] > hopLen * 0.35) {
      positions.push(lastPos);
    }
  }

  const classifyWindow = (slice: Float32Array, pos: number): FrameHit | null => {
    let rms = 0;
    for (let i = 0; i < slice.length; i++) rms += slice[i] * slice[i];
    rms = Math.sqrt(rms / slice.length);
    if (rms < 0.015) return null;

    const results = classifier.classify(slice, 16000);
    const cats = results?.[0]?.classifications?.[0]?.categories || [];

    let babyLaugh = 0;
    let babyBabble = 0;
    let babyCry = 0;
    let familyScore = 0;
    let adultSpeechScore = 0;
    let noiseScore = 0;
    let generalLaugh = 0;

    for (const c of cats) {
      const name = c.categoryName || "";
      if (BABY_LAUGH_LABELS.has(name)) babyLaugh += c.score;
      else if (BABY_BABBLE_LABELS.has(name)) babyBabble += c.score;
      else if (BABY_CRY_LABELS.has(name)) babyCry += c.score;
      else if (FAMILY_VOICE_LABELS.has(name)) {
        familyScore += c.score;
        if (ADULT_SPEECH_LABELS.has(name)) adultSpeechScore += c.score;
        if (name === "Laughter") generalLaugh += c.score;
      } else if (NOISE_BLOCK_LABELS.has(name)) {
        noiseScore += c.score;
      }
    }

    const babyTotal = babyLaugh + babyBabble + babyCry;

    // 花火・爆発・拍手・BGM・環境音などの非声ノイズが優勢な区間は確実に除外
    if (noiseScore >= 0.20 && noiseScore > (babyTotal + familyScore) * 0.5) {
      return null;
    }

    // Neither acceptance branch can pass these score bounds, irrespective of pitch.
    if (noiseScore >= 0.16 || (babyTotal < 0.22 && familyScore + babyTotal < 0.38)) return null;

    // 窓全体の有声度・ピッチを解析（短い発声や窓後半の声も正確に捕捉）
    const { medianHz, peakPeriodicity, voicedRatio } = analyzeWindowVoicing(slice);
    if (peakPeriodicity < 0.24 || voicedRatio < 0.08) return null;

    // 1. 赤ちゃん声判定（低め喃語 220Hz〜 や背景の軽い親声混入も取りこぼさず2段目Ubenwaへ渡す）
    const isPureBaby =
      babyTotal >= 0.22 &&
      noiseScore < 0.14 &&
      adultSpeechScore < 0.24 &&
      adultSpeechScore < babyTotal * 0.85 &&
      (medianHz >= 220 || ((babyLaugh >= 0.30 || babyCry >= 0.30) && medianHz >= 205));

    // 2. 親・家族の声判定（「親・家族の声もいっしょ」モード用）
    const isFamilyVoice =
      !isPureBaby &&
      (familyScore + babyTotal) >= 0.38 &&
      noiseScore < 0.16 &&
      peakPeriodicity >= 0.26;

    if (isPureBaby) {
      let category: VoiceCategory = "babble";
      if (babyLaugh >= babyBabble && babyLaugh >= babyCry) category = "laugh";
      else if (babyCry > babyBabble && babyCry > babyLaugh) category = "cry";
      return {
        startSec: pos / 16000,
        endSec: (pos + slice.length) / 16000,
        score: Math.min(0.99, babyTotal),
        category,
        speakerType: "baby",
      };
    } else if (isFamilyVoice) {
      const category: VoiceCategory = (generalLaugh + babyLaugh) >= 0.18 ? "laugh" : "babble";
      return {
        startSec: pos / 16000,
        endSec: (pos + slice.length) / 16000,
        score: Math.min(0.95, (familyScore + babyTotal) * 0.75),
        category,
        speakerType: "family",
      };
    }
    return null;
  };

  const hits: FrameHit[] = [];

  const chunkSize = 24 * 16000;
  let chunkStart = -1, chunk: Float32Array = new Float32Array(0);
  for (let pi = 0; pi < positions.length; pi++) {
    if (performance.now() - yielded >= 75) {
      onProgress?.(`音声を解析中（${pi}/${positions.length}区間）`);
      await new Promise(resolve => setTimeout(resolve, 0));
      yielded = performance.now();
    }
    checkPriority();
    const pos = positions[pi];
    const end = Math.min(count16, pos + winLen);
    if (reader && (chunkStart < 0 || end > chunkStart + chunk.length)) {
      chunkStart = Math.floor(pos / chunkSize) * chunkSize;
      chunk = await readRange(chunkStart, Math.min(count16, chunkStart + chunkSize + winLen), 16000, durationSec <= 120);
    }
    const slice = reader ? chunk.subarray(pos - chunkStart, end - chunkStart) : mono16k.subarray(pos, end);
    const y0 = performance.now();
    const hit = classifyWindow(slice, pos);
    breakdown.yamnetMs += performance.now() - y0;
    if (hit) hits.push(hit);
  }

  // 連続するヒット区間をマージ（同じ speakerType 同士を優先マージ、最大2.6秒）
  const merged: FrameHit[] = [];
  for (const h of hits) {
    const last = merged[merged.length - 1];
    if (
      last &&
      last.speakerType === h.speakerType &&
      h.startSec <= last.endSec + 0.22 &&
      h.endSec - last.startSec <= 2.6
    ) {
      last.endSec = Math.max(last.endSec, h.endSec);
      if (h.score > last.score) {
        last.score = h.score;
        last.category = h.category;
      }
    } else {
      merged.push({ ...h });
    }
  }

  // 1段目でスコア上位の候補に絞り（赤ちゃん最大10件・家族最大4件）、
  // 2段目 Ubenwa 再判定の後に最終品質スコアで上位8件＋4件を採用する（スマホでのUbenwa推論回数を半分以下へ）
  const babyCandidates = merged.filter((m) => m.speakerType === "baby").sort((a, b) => b.score - a.score).slice(0, 10);
  const familyCandidates = merged.filter((m) => m.speakerType === "family").sort((a, b) => b.score - a.score).slice(0, 4);
  const topMerged = [...babyCandidates, ...familyCandidates].sort((a, b) => a.startSec - b.startSec);
  const verifiedClips: VoiceClip[] = [];
  let verificationFailed = false;

  for (let i = 0; i < topMerged.length; i++) {
    if (shouldYield?.()) {
      for (const clip of verifiedClips) URL.revokeObjectURL(clip.wavUrl);
      checkPriority();
    }
    const m = topMerged[i];
    // DeepFilterNet3 の前後余裕（0.15秒）を含めて切り出してからトリム
    const padS = 0.15;
    const rawStartSec = Math.max(0, m.startSec - padS);
    const s48 = Math.max(0, Math.floor(rawStartSec * 48000));
    const e48 = Math.min(count48, Math.ceil((m.endSec + padS) * 48000));
    if (e48 - s48 < 48000 * 0.35) continue;

    const rawSeg = reader ? await readRange(s48, e48, 48000, durationSec <= 120) : mono48k.slice(s48, e48);
    const { seg, trimOffsetSec } = tightTrimWithOffset(rawSeg, 48000, 2.5);
    if (seg.length < 48000 * 0.25) continue;

    // 2段目ダブルチェック: Ubenwa ECAPA (VGGSound 308クラス・Apache-2.0) でおもちゃ音・大人混入を最終選別！
    let finalSpeaker: SpeakerType = m.speakerType;
    let finalCategory: VoiceCategory = m.category;
    let finalScore = m.score;
    try {
      const seg16k = await resampleMonoBandlimited(seg, 48000, 16000);
      const u0 = performance.now();
      const verdict = await verifyClipWithUbenwa(seg16k, m.speakerType, onProgress);
      breakdown.ubenwaMs += performance.now() - u0;
      breakdown.ubenwaCalls++;
      if (verdict.decision === "reject") continue;
      finalSpeaker = verdict.decision;
      finalScore = Number((m.score * 0.4 + verdict.qualityScore * 0.6).toFixed(2));
      if (verdict.suggestedCategory && finalSpeaker === "baby") {
        finalCategory = verdict.suggestedCategory;
      }
    } catch (err) {
      verificationFailed = true;
      console.error("Ubenwa 2段目検証エラー:", err);
      onProgress?.(`⚠️ 2段目AI(Ubenwa)エラー: ${String(err)}`);
      continue;
    }

    verifiedClips.push({
      id: `clip_${videoId}_${i}`,
      videoId,
      videoName: file.name,
      dateLabel,
      startSec: Number(rawStartSec.toFixed(3)),
      endSec: Number((rawStartSec + trimOffsetSec + seg.length / 48000).toFixed(3)),
      durationSec: Number((seg.length / 48000).toFixed(2)),
      trimOffsetSec: Number(trimOffsetSec.toFixed(3)),
      category: finalCategory,
      speakerType: finalSpeaker,
      score: finalScore,
      status: "approved",
      pcm: seg,
      sampleRate: 48000,
      wavUrl: encodeMonoWavUrl(seg, 48000),
    });
  }

  if (verificationFailed && !verifiedClips.length) {
    // Avoid permanently deduplicating a failed model load as a silent movie.
    throw new Error("音声AIの再判定に失敗しました。通信を確認して再度お試しください。");
  }
  // 再判定後の最終品質スコアで並べ替え、赤ちゃん上位8件＋家族上位4件を採用
  const bestBaby = verifiedClips
    .filter((c) => c.speakerType === "baby")
    .sort((a, b) => b.score - a.score)
    .slice(0, 8);
  const bestFamily = verifiedClips
    .filter((c) => c.speakerType === "family")
    .sort((a, b) => b.score - a.score)
    .slice(0, 4);
  const clips = [...bestBaby, ...bestFamily].sort((a, b) => a.startSec - b.startSec);

  for (const clip of verifiedClips) if (!clips.includes(clip)) URL.revokeObjectURL(clip.wavUrl);
  return {
    video: {
      id: videoId, file, handle, name: file.name,
      objectUrl: existingVideoId ? "" : URL.createObjectURL(file),
      durationSec, dateLabel,
    },
    clips,
    breakdown,
  };
}
