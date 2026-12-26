import { CompositionAssetError, fetchCompositionAudio, fetchCompositionJson, loadCompositionSamples } from "./compositionAssets";
import type { ComposedSong, MvLayout, PlayOrder, TimelineEvent, VideoFit, VoiceClip, VoiceScope, VoiceVariety } from "../types";
import { encodeStereoWavUrl } from "./extractor";
import { mary1918, yankee1918 } from "./nurseryPeriodScores";
import { chouchou1881 } from "./nurseryChouchou1881";
import { musundeShort } from "./nurseryMusunde";
import { senroShort } from "./nurserySenro";
import { momotaro1911 } from "./nurseryMomotaro1911";

// --- カタログ定義 ---

export interface MelodySpec {
  id: string;
  name: string;
  defaultBpm: number;
  beatsPerBar?: 3 | 4;
  pickupBeats?: number;
  isOriginal?: boolean;
  notes: [number, number][]; // [midiPitch (0 = rest), beats]
  clapRestIndices?: readonly number[];
  /** Written rests which the tuned baby voice alone may use for a phrase-end hold. */
  sungPhraseRestIndices?: readonly number[];
  chordsPerHalfBar: string[];
  secondVerseNotes?: [number, number][]; // 後半（2番・赤ちゃん歌声）で後半メロディを歌う曲用
  secondVerseChordsPerHalfBar?: string[];
}

// Only original melodies verified for public use are compiled. Audit and source
// references: docs/NURSERY_MELODY_AUDIT.md. No lyrics, scores or recordings.
export const NURSERY_MELODIES: MelodySpec[] = [
  {
    id: "auto",
    name: "おまかせ",
    defaultBpm: 124,
    notes: [],
    chordsPerHalfBar: [],
  },
  {
    id: "twinkle",
    name: "きらきら星",
    defaultBpm: 128,
    notes: [
      [60, 1], [60, 1], [67, 1], [67, 1], [69, 1], [69, 1], [67, 2],
      [65, 1], [65, 1], [64, 1], [64, 1], [62, 1], [62, 1], [60, 2],
      [67, 1], [67, 1], [65, 1], [65, 1], [64, 1], [64, 1], [62, 2],
      [67, 1], [67, 1], [65, 1], [65, 1], [64, 1], [64, 1], [62, 2],
      [60, 1], [60, 1], [67, 1], [67, 1], [69, 1], [69, 1], [67, 2],
      [65, 1], [65, 1], [64, 1], [64, 1], [62, 1], [62, 1], [60, 2],
    ],
    chordsPerHalfBar: ["C", "C", "F", "C", "F", "C", "G", "C", "C", "F", "C", "G", "C", "F", "C", "G", "C", "C", "F", "C", "F", "C", "G", "C"],
  },
  {
    id: "donguri",
    name: "どんぐりころころ",
    defaultBpm: 112,
    // Eight 2/4 vocal measures from the first score; group them in pairs
    // for the 4-beat backing engine. The modern BabyBeat intro replaces
    // the edition's accompaniment-only opening (no melody omitted).
    notes: [
      [67, 0.5], [64, 0.25], [64, 0.25], [65, 0.25], [64, 0.25], [62, 0.25], [60, 0.25],
      [67, 0.5], [64, 0.25], [64, 0.25], [62, 0.5], [0, 0.5],
      [64, 0.25], [64, 0.25], [67, 0.25], [67, 0.25], [69, 0.25], [69, 0.5], [69, 0.25],
      [72, 0.5], [64, 0.25], [64, 0.25], [67, 0.5], [0, 0.5],
      [67, 0.25], [67, 0.25], [64, 0.25], [64, 0.25], [65, 0.25], [64, 0.25], [62, 0.25], [60, 0.25],
      [67, 0.5], [64, 0.25], [64, 0.25], [62, 0.5], [0, 0.5],
      [67, 0.5], [64, 0.5], [69, 0.5], [67, 0.25], [67, 0.25],
      [69, 0.25], [69, 0.25], [71, 0.25], [71, 0.25], [72, 1],
    ],
    chordsPerHalfBar: ["C", "C", "Am", "C", "C", "C", "C", "C"],
  },
  {
    id: "happy_birthday",
    name: "ハッピーバースデー",
    defaultBpm: 114,
    beatsPerBar: 3,
    pickupBeats: 1,
    notes: [
      [55, 0.75], [55, 0.25],
      [57, 1], [55, 1], [60, 1],
      [59, 2], [55, 0.75], [55, 0.25],
      [57, 1], [55, 1], [62, 1],
      [60, 2], [55, 0.75], [55, 0.25],
      [67, 1], [64, 1], [60, 1],
      [59, 1], [57, 1], [65, 0.75], [65, 0.25],
      [64, 1], [60, 1], [62, 1],
      [60, 3],
    ],
    chordsPerHalfBar: ["C", "C", "G", "G", "G", "G", "C", "C", "C", "C", "F", "F", "C", "G", "C", "C"],
  },
  {
    id: "amazing_grace",
    name: "アメイジング・グレイス",
    defaultBpm: 106,
    beatsPerBar: 3,
    pickupBeats: 1,
    // New Britain: tenor (melody) line of Walker 1847 p.8, final ending.
    // Copied neither harmony voices nor lyrics; transposed to C.
    notes: [
      [55, 1],
      [60, 2], [64, 0.5], [60, 0.5],
      [64, 2], [62, 1],
      [60, 2], [57, 1],
      [55, 2], [55, 1],
      [60, 2], [64, 0.5], [60, 0.5],
      [64, 2], [62, 0.5], [64, 0.5],
      [67, 2], [62, 0.5], [64, 0.5],
      [67, 2], [64, 0.5], [62, 0.5],
      [60, 2], [57, 0.5], [55, 0.5],
      [60, 2], [57, 0.5], [55, 0.5],
      [55, 2], [55, 1],
      [60, 2], [64, 0.5], [60, 0.5],
      [64, 2], [62, 1],
      [60, 3],
    ],
    chordsPerHalfBar: [
      "C", "C", "C", "C", "Am", "Am", "G", "G",
      "C", "C", "C", "C", "G", "G", "C", "C",
      "Am", "Am", "Am", "Am", "G", "G", "C", "C",
      "C", "G", "C", "C",
    ],
  },
  {
    id: "london",
    name: "ロンドン橋",
    defaultBpm: 124,
    notes: [
      [67, 1.5], [69, 0.5], [67, 1], [65, 1], [64, 1], [65, 1], [67, 2],
      [62, 1], [64, 1], [65, 2], [64, 1], [65, 1], [67, 2],
      [67, 1.5], [69, 0.5], [67, 1], [65, 1], [64, 1], [65, 1], [67, 2],
      [62, 2], [67, 2], [64, 1], [60, 3],
    ],
    chordsPerHalfBar: ["C", "F", "C", "C", "G", "G", "C", "C", "C", "F", "C", "C", "G", "G", "C", "C"],
  },
  {
    id: "aura_lee",
    name: "オーラ・リー",
    defaultBpm: 108,
    // Poulton’s 1861 SONG score, p. 3 (Johns Hopkins Levy 024.002).
    // Keep this short phrasing; the last two moving pitches follow the coda, not verse.
    notes: [
      [55, 1], [60, 1], [59, 1], [60, 1],
      [62, 1], [57, 1], [62, 2],
      [60, 1], [59, 1], [57, 1], [59, 1],
      [60, 4],
      [64, 1], [64, 1], [64, 2],
      [64, 1], [64, 1], [64, 2],
      [64, 1], [62, 1], [60, 1], [62, 1],
      [64, 4],
      [64, 1], [64, 1], [65, 1], [64, 1],
      [62, 1], [57, 1], [62, 2],
      [60, 1], [59, 1], [64, 1], [62, 1],
      [60, 4],
    ],
    chordsPerHalfBar: [
      "C", "C", "Dm", "G", "G", "G", "C", "C",
      "C", "C", "Am", "Am", "Dm", "G", "C", "C",
      "C", "F", "Dm", "G", "G", "G", "C", "C",
    ],
  },
  {
    id: "bunbunbun",
    name: "ぶんぶんぶん",
    defaultBpm: 126,
    sungPhraseRestIndices: [3, 9, 29, 35],
    // Biene no. 43 (Hoffmann and Richter, 1843), melody only.
    // Groups two 2/4 measures for backing; the four original rests are explicit.
    notes: [
      [67, 1], [65, 1], [64, 1], [0, 1], [62, 0.5], [64, 0.5], [65, 0.5], [62, 0.5], [60, 1], [0, 1],
      [64, 0.5], [65, 0.5], [67, 0.5], [64, 0.5], [62, 0.5], [64, 0.5], [65, 0.5], [62, 0.5],
      [64, 0.5], [65, 0.5], [67, 0.5], [64, 0.5], [62, 0.5], [64, 0.5], [65, 0.5], [62, 0.5],
      [67, 1], [65, 1], [64, 1], [0, 1], [62, 0.5], [64, 0.5], [65, 0.5], [62, 0.5], [60, 1], [0, 1],
    ],
    chordsPerHalfBar: ["C", "C", "G", "C", "C", "G", "C", "G", "C", "C", "G", "C"],
  },
  chouchou1881,
  mary1918,
  yankee1918,
  musundeShort,
  momotaro1911,
  senroShort,
];

export const SELECTABLE_NURSERY_MELODIES = NURSERY_MELODIES;

export const ORIGINAL_MELODIES = [
  { id: "original_auto", name: "おまかせ", defaultBpm: 124 },
  { id: "original_pop", name: "オリジナル・ポップ", defaultBpm: 128 },
  { id: "original_canon", name: "オリジナル・カノン", defaultBpm: 122 },
  { id: "original_bossa", name: "オリジナル・カフェ", defaultBpm: 114 },
  { id: "original_march", name: "オリジナル・マーチ", defaultBpm: 126 },
  { id: "original_electro", name: "オリジナル・ダンス", defaultBpm: 130 },
  { id: "original_lullaby", name: "オリジナル・子守唄", defaultBpm: 102 },
];

export const BAND_PRESETS = [
  { id: "auto", name: "おまかせ", defaultBpm: 126, groove: "pop", lead: "piano", chord: "epiano", bass: "f_bass", pad: "strings" },
  { id: "sparkle", name: "きらめきピアノ", defaultBpm: 122, groove: "orchestra", lead: "piano", chord: "piano", bass: "ac_bass", pad: "strings" },
  { id: "bossa_cafe", name: "おしゃれカフェ・ボサノバ", defaultBpm: 114, groove: "bossa", lead: "vibraphone", chord: "guitar", bass: "ac_bass", pad: "epiano" },
  { id: "orchestra_piano", name: "ピアノ＆オーケストラ", defaultBpm: 124, groove: "orchestra", lead: "piano", chord: "piano", bass: "ac_bass", pad: "strings" },
  { id: "shibuya_pop", name: "おしゃれ渋谷系ポップ", defaultBpm: 128, groove: "funk", lead: "epiano", chord: "epiano", bass: "f_bass", pad: "brass" },
  { id: "happy_jazz", name: "ハッピー・ジャズ", defaultBpm: 122, groove: "swing", lead: "trumpet", chord: "piano", bass: "ac_bass", pad: "vibraphone" },
  { id: "tropical_marimba", name: "南国マリンバ＆スティール", defaultBpm: 118, groove: "reggaeton", lead: "marimba", chord: "steel", bass: "f_bass", pad: "guitar" },
  { id: "musicbox_harp", name: "オルゴール＆ハープ", defaultBpm: 108, groove: "musicbox", lead: "musicbox", chord: "harp", bass: "ac_bass", pad: "strings" },
  { id: "disco_dance", name: "きらきらディスコ・ダンス", defaultBpm: 130, groove: "four", lead: "epiano", chord: "brass", bass: "s_bass", pad: "strings" },
  { id: "ska_brass", name: "ごきげんスカ・ブラス", defaultBpm: 132, groove: "ska", lead: "trumpet", chord: "guitar", bass: "f_bass", pad: "brass" },
  { id: "march_band", name: "わくわくマーチング", defaultBpm: 124, groove: "march", lead: "trumpet", chord: "marimba", bass: "ac_bass", pad: "brass" },
  { id: "city_pop", name: "さわやかシティポップ", defaultBpm: 118, groove: "citypop", lead: "epiano", chord: "epiano", bass: "s_bass", pad: "guitar" },
  { id: "acoustic_folk", name: "ほっこりアコースティック", defaultBpm: 116, groove: "folk", lead: "guitar", chord: "guitar", bass: "ac_bass", pad: "vibraphone" },
  { id: "dreamy_lullaby", name: "すやすやドリーミー", defaultBpm: 98, groove: "lullaby", lead: "vibraphone", chord: "harp", bass: "ac_bass", pad: "strings" },
] as const;

export const RAP_STYLES: readonly {
  id: string;
  name: string;
  bpm: number;
  groove: string;
  bass: string;
  brass: string;
  chord: string;
  chords: readonly (readonly [string, string])[];
  backingUrl?: string;
}[] = [
  { id: "auto", name: "おまかせ", bpm: 116, groove: "funk", bass: "s_bass", brass: "brass", chord: "epiano", chords: [["C", "C"], ["F", "G"], ["Am", "F"], ["G", "G"]] },
  { id: "daw_disco_funk", name: "ディスコファンク", bpm: 116, groove: "funk", bass: "s_bass", brass: "brass", chord: "epiano", chords: [["C", "C"], ["F", "G"], ["Am", "F"], ["G", "G"]], backingUrl: "/tracks/daw_disco_funk.mp3" },
  { id: "daw_party_funk", name: "パーティーファンク", bpm: 116, groove: "funk", bass: "s_bass", brass: "brass", chord: "epiano", chords: [["C", "C"], ["F", "G"], ["Am", "F"], ["G", "G"]], backingUrl: "/tracks/daw_party_funk.mp3" },
  { id: "daw_glitter_nights", name: "グリッターディスコ", bpm: 120, groove: "four", bass: "s_bass", brass: "brass", chord: "epiano", chords: [["C", "C"], ["F", "G"], ["Am", "F"], ["G", "G"]], backingUrl: "/tracks/daw_glitter_nights.mp3" },
  { id: "daw_hang_tight", name: "ファンキーグルーヴ", bpm: 116, groove: "funk", bass: "s_bass", brass: "brass", chord: "epiano", chords: [["C", "C"], ["F", "G"], ["Am", "F"], ["G", "G"]], backingUrl: "/tracks/daw_hang_tight.mp3" },
  { id: "daw_indie_disco", name: "インディディスコ", bpm: 120, groove: "four", bass: "s_bass", brass: "brass", chord: "epiano", chords: [["C", "C"], ["F", "G"], ["Am", "F"], ["G", "G"]], backingUrl: "/tracks/daw_indie_disco.mp3" },
];

export const RAP_PATTERNS = [
  { id: "auto", name: "おまかせ" },
  { id: "otomat_beat", name: "クラブ4つ打ち" },
  { id: "otomat_hyper", name: "やまびこダブ・高速ピンポン" },
  { id: "otomat_hiphop", name: "DJスクラッチ・ヒップホップ" },
  { id: "otomat_matsuri", name: "お祭り・手拍子ビート" },
] as const;

const CHORD_VOICINGS: Record<string, number[]> = {
  C: [60, 64, 67],
  Dm: [62, 65, 69],
  Em: [64, 67, 71],
  F: [65, 69, 72],
  G: [67, 71, 74],
  Am: [69, 72, 76],
};

const CHORD_ROOTS: Record<string, number> = {
  C: 36,
  Dm: 38,
  Em: 40,
  F: 41,
  G: 43,
  Am: 45,
};

// --- 高音質ステレオ・マルチサンプルローダー（FluidR3_GM 48kHz ステレオ 132サンプル・オンデマンド読込） ---

interface SampleManifest {
  drums: Record<string, string>;
  instruments: Record<string, Record<string, string>>;
}

interface SampleBank {
  drums: Record<string, AudioBuffer>;
  instruments: Record<string, { midi: number; buffer: AudioBuffer }[]>;
}

let cachedManifest: SampleManifest | null = null;
const cachedBank: SampleBank = { drums: {}, instruments: {} };
let drumsLoaded = false;

const partialSamples = new Map<string, AudioBuffer>();

function isSampleMap(value: unknown): value is Record<string, string> {
  return Boolean(value && typeof value === "object" && !Array.isArray(value) &&
    Object.values(value).length && Object.values(value).every(url => typeof url === "string" && url.startsWith("/samples/")));
}

async function loadSampleBank(neededInstruments?: string[]): Promise<SampleBank> {
  const path = "/samples/manifest.json";
  if (!cachedManifest) {
    const manifest = await fetchCompositionJson(path) as Partial<SampleManifest> | null;
    if (!isSampleMap(manifest?.drums) || !manifest?.instruments || Array.isArray(manifest.instruments) ||
        typeof manifest.instruments !== "object" || !Object.keys(manifest.instruments).length ||
        !Object.values(manifest.instruments).every(isSampleMap)) {
      throw new CompositionAssetError(path, false, new Error("Invalid instrument manifest"));
    }
    cachedManifest = { drums: manifest.drums, instruments: manifest.instruments };
  }
  const manifest = cachedManifest;
  const wantInsts = Array.from(
    new Set((neededInstruments && neededInstruments.length ? neededInstruments : Object.keys(manifest.instruments)).filter((n) => !!manifest.instruments[n]))
  );
  const missingInsts = wantInsts.filter((n) => !cachedBank.instruments[n]);
  if (drumsLoaded && missingInsts.length === 0) return cachedBank;

  const ctx = new AudioContext({ sampleRate: 48000 });
  const drumEntries = drumsLoaded ? [] : Object.entries(manifest.drums);
  const instrumentEntries = missingInsts.map(name => [name, Object.entries(manifest.instruments[name])] as const);
  const decode = async (url: string) => {
    const bytes = await fetchCompositionAudio(url);
    try { return await ctx.decodeAudioData(bytes); }
    catch (reason) { throw new CompositionAssetError(url, false, reason); }
  };

  try {
    const needed = new Set([...drumEntries, ...instrumentEntries.flatMap(([, notes]) => notes)].map(([, url]) => url));
    await loadCompositionSamples([...needed].filter(url => !partialSamples.has(url)).map(url => async () => {
      partialSamples.set(url, await decode(url));
    }));
    for (const [key, url] of drumEntries) cachedBank.drums[key] = partialSamples.get(url)!;
    drumsLoaded = true;
    for (const [name, notes] of instrumentEntries) {
      cachedBank.instruments[name] = notes.map(([midi, url]) => ({
        midi: Number(midi), buffer: partialSamples.get(url)!,
      })).sort((a, b) => a.midi - b.midi);
    }
    for (const url of needed) partialSamples.delete(url);
  } finally {
    await ctx.close().catch(() => {});
  }
  return cachedBank;
}

/** スタジオ品質の伴奏マスタリングバス（ステレオ・ルームリバーブ＋温かみEQ＋バスコンプレッサー） */
interface StudioBus {
  dry: GainNode;
  wet: GainNode;
}
const studioBusMap = new WeakMap<OfflineAudioContext, StudioBus>();

function buildStudioIrBuffer(ctx: OfflineAudioContext): AudioBuffer {
  const sr = ctx.sampleRate;
  const durSec = 1.35;
  const len = Math.floor(sr * durSec);
  const ir = ctx.createBuffer(2, len, sr);
  const rng = mulberry32(20261217);
  for (let ch = 0; ch < 2; ch++) {
    const data = ir.getChannelData(ch);
    let lp = 0;
    for (let i = 0; i < len; i++) {
      const t = i / sr;
      // 18msプリディレイ＋温かな指数減衰（高域は時間とともに柔らかく減衰）
      const env = t < 0.018 ? (t / 0.018) * 0.35 : Math.exp(-(t - 0.018) * 3.4);
      const white = rng() * 2 - 1;
      const alpha = Math.max(0.08, 0.38 * Math.exp(-t * 1.4));
      lp = lp + alpha * (white - lp);
      data[i] = lp * env * 0.55;
    }
    // 初期反射（スタジオの壁の温かな響き）
    for (const [ms, amp] of [[21, 0.32], [33, 0.24], [47, 0.18], [64, 0.12]] as [number, number][]) {
      const idx = Math.floor(((ms + ch * 3.5) / 1000) * sr);
      if (idx < len) data[idx] += amp * (ch === 0 ? 1 : -1);
    }
  }
  return ir;
}

function getStudioBus(ctx: OfflineAudioContext): StudioBus {
  const existing = studioBusMap.get(ctx);
  if (existing) return existing;

  const dry = ctx.createGain();
  const wet = ctx.createGain();

  const convolver = ctx.createConvolver();
  convolver.buffer = buildStudioIrBuffer(ctx);
  const reverbReturn = ctx.createGain();
  reverbReturn.gain.value = 0.22;

  const lowShelf = ctx.createBiquadFilter();
  lowShelf.type = "lowshelf";
  lowShelf.frequency.value = 150;
  lowShelf.gain.value = 1.2;

  const midDip = ctx.createBiquadFilter();
  midDip.type = "peaking";
  midDip.frequency.value = 2600;
  midDip.Q.value = 1.1;
  midDip.gain.value = -1.4;

  const highShelf = ctx.createBiquadFilter();
  highShelf.type = "highshelf";
  highShelf.frequency.value = 5600;
  highShelf.gain.value = 2.1;

  const comp = ctx.createDynamicsCompressor();
  comp.threshold.value = -15;
  comp.knee.value = 18;
  comp.ratio.value = 3.0;
  comp.attack.value = 0.019;
  comp.release.value = 0.14;

  dry.connect(lowShelf);
  wet.connect(convolver).connect(reverbReturn).connect(lowShelf);
  lowShelf.connect(midDip).connect(highShelf).connect(comp).connect(ctx.destination);

  const bus = { dry, wet };
  studioBusMap.set(ctx, bus);
  return bus;
}

// 決定論的乱数（シード再現可能）
function mulberry32(seed: number) {
  let a = seed >>> 0;
  return () => {
    a |= 0;
    a = (a + 0x6d2b79f5) | 0;
    let t = Math.imul(a ^ (a >>> 15), 1 | a);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

function shuffleWithRng<T>(arr: T[], rng: () => number): T[] {
  const out = [...arr];
  for (let i = out.length - 1; i > 0; i--) {
    const j = Math.floor(rng() * (i + 1));
    [out[i], out[j]] = [out[j], out[i]];
  }
  return out;
}

/** 曲を作るたびに未使用・使用回数が少ない声＆違う動画を優先ローテーション */
export function selectFreshClips(
  approvedClips: VoiceClip[],
  pastSongs: ComposedSong[],
  targetCount: number,
  seed: number
): VoiceClip[] {
  if (approvedClips.length <= targetCount) return [...approvedClips];
  const clipById = new Map(approvedClips.map((c) => [c.id, c]));
  const totalUses = new Map<string, number>();
  const recentUses = new Map<string, number>();
  const totalVidUses = new Map<string, number>();
  const recentVidUses = new Map<string, number>();
  pastSongs.forEach((s, idx) => {
    const songVids = new Set<string>();
    for (const cid of s.usedClipIds) {
      totalUses.set(cid, (totalUses.get(cid) || 0) + 1);
      if (idx < 4) recentUses.set(cid, (recentUses.get(cid) || 0) + (4 - idx));
      const clip = clipById.get(cid);
      if (clip) songVids.add(clip.videoId);
    }
    for (const vid of songVids) {
      totalVidUses.set(vid, (totalVidUses.get(vid) || 0) + 1);
      if (idx < 4) recentVidUses.set(vid, (recentVidUses.get(vid) || 0) + (4 - idx));
    }
  });
  const rng = mulberry32(seed);
  // 👍確認済み(confirmed)と品質スコア(score)を考慮しつつ、直近4曲で使った声＆同じ動画(videoId)を強く回避！
  const scored = approvedClips.map((c) => {
    const recent = recentUses.get(c.id) || 0;
    const total = totalUses.get(c.id) || 0;
    const recentVid = recentVidUses.get(c.videoId) || 0;
    const totalVid = totalVidUses.get(c.videoId) || 0;
    const priority =
      (c.confirmed ? 1.2 : 0) +
      (c.score || 0) * 1.0 -
      recent * 2.0 -
      total * 0.75 -
      recentVid * 1.8 -
      totalVid * 0.65 +
      rng() * 0.55;
    return { clip: c, priority };
  });
  scored.sort((a, b) => b.priority - a.priority);

  const picked: VoiceClip[] = [];
  const seen = new Set<string>();
  const vidCount = new Map<string, number>();
  // 第1パス: まずは1動画につき1クリップだけ選び、できる限り違う動画を集める
  for (const item of scored) {
    if (picked.length >= targetCount) break;
    if ((vidCount.get(item.clip.videoId) || 0) === 0) {
      picked.push(item.clip);
      seen.add(item.clip.id);
      vidCount.set(item.clip.videoId, 1);
    }
  }
  // 第2パス: 動画数が足りない場合のみ同じ動画から2クリップ目まで許容
  for (const item of scored) {
    if (picked.length >= targetCount) break;
    if (seen.has(item.clip.id)) continue;
    const vc = vidCount.get(item.clip.videoId) || 0;
    if (vc < 2) {
      picked.push(item.clip);
      seen.add(item.clip.id);
      vidCount.set(item.clip.videoId, vc + 1);
    }
  }
  for (const item of scored) {
    if (picked.length >= targetCount) break;
    if (!seen.has(item.clip.id)) {
      picked.push(item.clip);
      seen.add(item.clip.id);
    }
  }
  return picked;
}

// Keep future notes out of the audio graph until their render window.
// Schedule ahead of the boundary to preserve sample-accurate attacks.
type NoteJob = { start: number; schedule: () => void };
const deferredNotes = new WeakMap<OfflineAudioContext, NoteJob[]>();

async function renderBacking(ctx: OfflineAudioContext) {
  const jobs = deferredNotes.get(ctx);
  if (!jobs) return ctx.startRendering();
  deferredNotes.delete(ctx);
  const windows = new Map<number, NoteJob[]>();
  for (const job of jobs) {
    if (job.start >= ctx.length / ctx.sampleRate) continue;
    const at = Math.max(0, Math.floor((job.start - 0.1) / 2) * 2);
    if (!windows.has(at)) windows.set(at, []);
    windows.get(at)!.push(job);
  }
  const resumes: Promise<void>[] = [];
  for (const [at, notes] of windows) {
    const schedule = () => { for (const note of notes) note.schedule(); };
    if (!at) schedule();
    else resumes.push(ctx.suspend(at).then(async () => {
      try { schedule(); } finally { await ctx.resume(); }
    }));
  }
  const [result] = await Promise.all([ctx.startRendering(), ...resumes]);
  return result;
}

interface DrumFx {
  rate?: number;
  filterType?: BiquadFilterType;
  filterFreq?: number;
  filterQ?: number;
}

function scheduleDrum(
  ctx: OfflineAudioContext,
  bank: SampleBank,
  name: string,
  startSec: number,
  gainVal: number,
  durationSec?: number,
  fx?: DrumFx
) {
  const queue = deferredNotes.get(ctx);
  if (queue) {
    queue.push({start: startSec, schedule: () => scheduleDrum(ctx, bank, name, startSec, gainVal, durationSec, fx)});
    return;
  }
  const buf = bank.drums[name];
  if (!buf || startSec < 0) return;
  const bus = getStudioBus(ctx);
  const src = ctx.createBufferSource();
  src.buffer = buf;
  if (fx?.rate) src.playbackRate.value = fx.rate;
  const g = ctx.createGain();
  g.gain.setValueAtTime(gainVal, startSec);
  if (durationSec !== undefined) {
    const fadeStart = Math.max(startSec, startSec + durationSec - 0.025);
    g.gain.setValueAtTime(gainVal, fadeStart);
    g.gain.linearRampToValueAtTime(0, startSec + durationSec);
  }
  if (fx?.filterType && fx.filterFreq) {
    const flt = ctx.createBiquadFilter();
    flt.type = fx.filterType;
    flt.frequency.value = fx.filterFreq;
    if (fx.filterQ) flt.Q.value = fx.filterQ;
    src.connect(flt).connect(g);
  } else {
    src.connect(g);
  }
  g.connect(bus.dry);
  // キック以外はほのかにルームリバーブへ送って生ドラムの立体感を出す
  if (name !== "kick") {
    const send = ctx.createGain();
    send.gain.value = name === "crash" || name === "ride" ? 0.34 : 0.20;
    g.connect(send).connect(bus.wet);
  }
  src.start(startSec);
  if (durationSec !== undefined) src.stop(startSec + durationSec);
}

/** 音MADのジャンル別サウンドを際立たせる超軽量Web Audio合成パーカッション（追加MP3ゼロ） */
function scheduleSynthPerc(
  ctx: OfflineAudioContext,
  kind: "808_sub" | "chip_kick" | "chip_snap" | "taiko" | "kane",
  startSec: number,
  gainVal: number
) {
  const queue = deferredNotes.get(ctx);
  if (queue) {
    queue.push({ start: startSec, schedule: () => scheduleSynthPerc(ctx, kind, startSec, gainVal) });
    return;
  }
  if (startSec < 0) return;
  const bus = getStudioBus(ctx);

  if (kind === "808_sub") {
    // ヒップホップ用: スマホスピーカーでもズンズン響く太い808キック（基音＋倍音パンチ）
    const osc = ctx.createOscillator();
    osc.type = "triangle";
    osc.frequency.setValueAtTime(145, startSec);
    osc.frequency.exponentialRampToValueAtTime(58, startSec + 0.14);
    const lp = ctx.createBiquadFilter();
    lp.type = "lowpass";
    lp.frequency.value = 260;
    const g = ctx.createGain();
    g.gain.setValueAtTime(0.0001, startSec);
    g.gain.linearRampToValueAtTime(gainVal, startSec + 0.005);
    g.gain.exponentialRampToValueAtTime(0.0001, startSec + 0.32);
    osc.connect(lp).connect(g).connect(bus.dry);
    osc.start(startSec);
    osc.stop(startSec + 0.34);
    return;
  }

  if (kind === "chip_kick") {
    // 音ゲー・チップチューン用: ハッキリ聴こえる硬質8bit電子キック
    const osc = ctx.createOscillator();
    osc.type = "square";
    osc.frequency.setValueAtTime(320, startSec);
    osc.frequency.exponentialRampToValueAtTime(64, startSec + 0.075);
    const lp = ctx.createBiquadFilter();
    lp.type = "lowpass";
    lp.frequency.value = 1400;
    const g = ctx.createGain();
    g.gain.setValueAtTime(0.0001, startSec);
    g.gain.linearRampToValueAtTime(gainVal, startSec + 0.002);
    g.gain.exponentialRampToValueAtTime(0.0001, startSec + 0.10);
    osc.connect(lp).connect(g).connect(bus.dry);
    osc.start(startSec);
    osc.stop(startSec + 0.11);
    return;
  }

  if (kind === "chip_snap") {
    // 音ゲー・チップチューン用: ピコッ！と一発で分かる8bit電子スネア／ハイハット
    const osc = ctx.createOscillator();
    osc.type = "square";
    osc.frequency.setValueAtTime(1760, startSec);
    osc.frequency.exponentialRampToValueAtTime(520, startSec + 0.05);
    const hp = ctx.createBiquadFilter();
    hp.type = "highpass";
    hp.frequency.value = 800;
    const g = ctx.createGain();
    g.gain.setValueAtTime(0.0001, startSec);
    g.gain.linearRampToValueAtTime(gainVal, startSec + 0.002);
    g.gain.exponentialRampToValueAtTime(0.0001, startSec + 0.065);
    osc.connect(hp).connect(g).connect(bus.dry);
    osc.start(startSec);
    osc.stop(startSec + 0.07);
    return;
  }

  if (kind === "taiko") {
    // お祭り用: スマホでもドーン！と響く胴鳴り和太鼓
    const osc = ctx.createOscillator();
    osc.type = "triangle";
    osc.frequency.setValueAtTime(195, startSec);
    osc.frequency.exponentialRampToValueAtTime(92, startSec + 0.15);
    const body = ctx.createOscillator();
    body.type = "sine";
    body.frequency.setValueAtTime(290, startSec);
    body.frequency.exponentialRampToValueAtTime(138, startSec + 0.09);
    const lp = ctx.createBiquadFilter();
    lp.type = "lowpass";
    lp.frequency.value = 720;
    const g = ctx.createGain();
    g.gain.setValueAtTime(0.0001, startSec);
    g.gain.linearRampToValueAtTime(gainVal, startSec + 0.004);
    g.gain.exponentialRampToValueAtTime(0.0001, startSec + 0.24);
    const bg = ctx.createGain();
    bg.gain.value = 0.48;
    osc.connect(lp);
    body.connect(bg).connect(lp);
    lp.connect(g).connect(bus.dry);
    const send = ctx.createGain();
    send.gain.value = 0.30;
    g.connect(send).connect(bus.wet);
    osc.start(startSec);
    body.start(startSec);
    osc.stop(startSec + 0.26);
    body.stop(startSec + 0.14);
    return;
  }

  // "kane": お祭り用・当たり鉦（かね）「チン！チキチン！」くっきり聴こえる金属音
  const o1 = ctx.createOscillator();
  const o2 = ctx.createOscillator();
  o1.type = "square";
  o2.type = "square";
  o1.frequency.setValueAtTime(2180, startSec);
  o2.frequency.setValueAtTime(3290, startSec);
  const bp = ctx.createBiquadFilter();
  bp.type = "bandpass";
  bp.frequency.value = 2650;
  bp.Q.value = 2.0;
  const g = ctx.createGain();
  g.gain.setValueAtTime(0.0001, startSec);
  g.gain.linearRampToValueAtTime(gainVal, startSec + 0.002);
  g.gain.exponentialRampToValueAtTime(0.0001, startSec + 0.095);
  o1.connect(bp);
  o2.connect(bp);
  bp.connect(g).connect(bus.dry);
  const send = ctx.createGain();
  send.gain.value = 0.32;
  g.connect(send).connect(bus.wet);
  o1.start(startSec);
  o2.start(startSec);
  o1.stop(startSec + 0.105);
  o2.stop(startSec + 0.105);
}

function scheduleInstNote(
  ctx: OfflineAudioContext,
  bank: SampleBank,
  instName: string,
  midiPitch: number,
  startSec: number,
  durSec: number,
  gainVal: number,
  panVal = 0,
  slotSec?: number
) {
  const queue = deferredNotes.get(ctx);
  if (queue) {
    queue.push({start: startSec, schedule: () => scheduleInstNote(ctx, bank, instName, midiPitch, startSec, durSec, gainVal, panVal, slotSec)});
    return;
  }
  const list = bank.instruments[instName] || bank.instruments.piano;
  if (!list || !list.length || startSec < 0) return;
  const bus = getStudioBus(ctx);
  let best = list[0];
  let bestDist = Math.abs(midiPitch - best.midi);
  for (const item of list) {
    const d = Math.abs(midiPitch - item.midi);
    if (d < bestDist) {
      best = item;
      bestDist = d;
    }
  }
  const src = ctx.createBufferSource();
  src.buffer = best.buffer;
  const sampleRateRatio = Math.pow(2, (midiPitch - best.midi) / 12);
  src.playbackRate.value = sampleRateRatio;

  const isBass = instName === "ac_bass" || instName === "f_bass" || instName === "s_bass";
  const naturalReleaseSec = isBass ? 0.14 : instName === "strings" || instName === "harp" ? 0.32 : 0.22;

  const g = ctx.createGain();
  g.gain.setValueAtTime(0.0001, startSec);
  const attackSec = slotSec === undefined ? 0.01 : Math.min(0.006, durSec * 0.2);
  g.gain.linearRampToValueAtTime(gainVal, startSec + attackSec);
  const relStart = startSec + (slotSec === undefined ? Math.max(0.03, durSec) : durSec);
  // Do not let the lead sustain across the next written note/rest. A fixed
  // 220ms release masks sixteenths, particularly when the pitch repeats.
  const releaseSec = slotSec === undefined ? naturalReleaseSec :
    Math.max(0, Math.min(naturalReleaseSec, startSec + slotSec - relStart));
  if (releaseSec > 0) {
    g.gain.setValueAtTime(gainVal, relStart);
    g.gain.exponentialRampToValueAtTime(0.0001, relStart + releaseSec);
  } else {
    g.gain.linearRampToValueAtTime(0.0001, relStart);
  }

  const panner = ctx.createStereoPanner();
  panner.pan.value = Math.max(-1, Math.min(1, panVal));

  src.connect(g).connect(panner);
  panner.connect(bus.dry);
  // ベースは締まりのためドライ寄り、ピアノ・ハープ・ストリングス等は温かな空間リバーブへ
  const send = ctx.createGain();
  send.gain.value = slotSec !== undefined ? Math.min(0.14, slotSec * 0.7) :
    isBass ? 0.05 : instName === "strings" || instName === "harp" || instName === "musicbox" ? 0.42 : 0.28;
  panner.connect(send).connect(bus.wet);

  src.start(startSec);
  src.stop(relStart + releaseSec + (slotSec === undefined ? 0.04 : 0));
  // A transposed sampled instrument can end before its written hold.
  // Continue only that missing portion with a quiet pitched sustain; the
  // attack and timbre of decaying instruments remain the original samples.
  const sampleEnd = startSec + best.buffer.duration / sampleRateRatio;
  if (slotSec !== undefined && sampleEnd < relStart - 0.025) {
    const tail = ctx.createOscillator();
    tail.frequency.value = midiFrequency(midiPitch);
    const tailGain = ctx.createGain();
    const tailIn = Math.max(startSec + attackSec, sampleEnd - 0.06);
    tailGain.gain.setValueAtTime(0.0001, tailIn);
    tailGain.gain.linearRampToValueAtTime(gainVal * 0.10, Math.max(tailIn, sampleEnd));
    tailGain.gain.setValueAtTime(gainVal * 0.10, relStart);
    tailGain.gain.linearRampToValueAtTime(0.0001, relStart + releaseSec);
    tail.connect(tailGain).connect(panner);
    tail.start(tailIn);
    tail.stop(relStart + releaseSec);
  }
}

function generateOriginalMelodySpec(kind: string, seed: number): MelodySpec {
  const rng = mulberry32(seed);
  const progMap: Record<string, { title: string; chords: string[]; bpm: number }> = {
    original_pop: { title: "オリジナル・ポップ", bpm: 128, chords: ["C", "C", "G", "G", "Am", "Am", "Em", "Em", "F", "F", "C", "C", "F", "G", "C", "C"] },
    original_canon: { title: "オリジナル・カノン", bpm: 122, chords: ["C", "G", "Am", "Em", "F", "C", "F", "G", "C", "G", "Am", "Em", "F", "G", "C", "C"] },
    original_bossa: { title: "オリジナル・カフェ", bpm: 114, chords: ["F", "F", "G", "G", "Em", "Em", "Am", "Am", "Dm", "Dm", "G", "G", "C", "Am", "Dm", "G"] },
    original_march: { title: "オリジナル・マーチ", bpm: 126, chords: ["C", "C", "F", "F", "G", "G", "C", "C", "C", "F", "G", "Am", "F", "G", "C", "C"] },
    original_electro: { title: "オリジナル・ダンス", bpm: 130, chords: ["Am", "Am", "F", "F", "C", "C", "G", "G", "Am", "F", "C", "G", "F", "G", "C", "C"] },
    original_lullaby: { title: "オリジナル・子守唄", bpm: 102, chords: ["C", "C", "Am", "Am", "F", "F", "G", "G", "C", "Em", "F", "C", "Dm", "G", "C", "C"] },
  };
  const keys = Object.keys(progMap);
  const chosenKey = kind === "original_auto" ? keys[Math.floor(rng() * keys.length)] : kind;
  const info = progMap[chosenKey] || progMap.original_pop;
  const pent = [60, 62, 64, 67, 69, 72];
  const notes: [number, number][] = [];
  const patterns =
    chosenKey === "original_lullaby"
      ? [
          [2, 1, 1, 2, 2],
          [1.5, 0.5, 2, 2, 2],
        ]
      : chosenKey === "original_electro"
      ? [
          [0.5, 0.5, 1, 0.5, 0.5, 1, 1, 1, 2],
          [1, 0.5, 0.5, 0.5, 0.5, 1, 2, 2],
        ]
      : [
          [1, 0.5, 0.5, 1, 1, 1, 1, 2],
          [1, 1, 0.5, 0.5, 1, 1, 1, 2],
          [1.5, 0.5, 1, 1, 1, 1, 2],
        ];
  for (let sec = 0; sec < 4; sec++) {
    const r = patterns[Math.floor(rng() * patterns.length)];
    let prev = pent[Math.floor(rng() * 4)];
    for (let i = 0; i < r.length; i++) {
      const dur = r[i];
      const near = pent.filter((p) => Math.abs(p - prev) <= 5);
      const p = sec === 3 && i === r.length - 1 ? 60 : near[Math.floor(rng() * near.length)] || 64;
      notes.push([p, dur]);
      prev = p;
    }
  }
  return { id: chosenKey, name: `${info.title} #${seed % 1000}`, defaultBpm: info.bpm, notes, chordsPerHalfBar: info.chords };
}

/** YIN（累積平均正規化差分関数）＋放物線補間で、オクターブ誤りのない精密な基本周波数（MIDI）を推定 */
function detectPitchYin(frame: Float32Array, sr: number): { midi: number; confidence: number } | null {
  const n = frame.length;
  const minLag = Math.max(16, Math.floor(sr / 920)); // 920Hz
  const maxLag = Math.min(Math.floor(n / 2) - 2, Math.floor(sr / 210)); // 210Hz
  if (maxLag <= minLag + 4) return null;

  let rmsSq = 0;
  for (let i = 0; i < n; i++) rmsSq += frame[i] * frame[i];
  if (Math.sqrt(rmsSq / n) < 0.035) return null;

  const half = Math.floor(n / 2);
  const diff = new Float32Array(maxLag + 2);
  for (let tau = 1; tau <= maxLag + 1; tau++) {
    let s = 0;
    for (let i = 0; i < half; i += 2) {
      const d = frame[i] - frame[i + tau];
      s += d * d;
    }
    diff[tau] = s;
  }

  // 累積平均正規化差分関数 d'(tau)
  const cmndf = new Float32Array(maxLag + 2);
  cmndf[0] = 1;
  let runningSum = 0;
  for (let tau = 1; tau <= maxLag + 1; tau++) {
    runningSum += diff[tau];
    cmndf[tau] = runningSum > 1e-12 ? (diff[tau] * tau) / runningSum : 1;
  }

  // 最初の明確な谷（閾値 0.24 未満の最初の極小値）を採用し、1オクターブ下への誤検出を防ぐ
  let bestTau = -1;
  for (let tau = minLag; tau <= maxLag; tau++) {
    if (cmndf[tau] < 0.24) {
      while (tau + 1 <= maxLag && cmndf[tau + 1] < cmndf[tau]) tau++;
      bestTau = tau;
      break;
    }
  }
  if (bestTau < 0) {
    let minVal = 1;
    for (let tau = minLag; tau <= maxLag; tau++) {
      if (cmndf[tau] < minVal) {
        minVal = cmndf[tau];
        bestTau = tau;
      }
    }
    if (minVal > 0.34 || bestTau < 0) return null;
  }

  // 放物線補間でサブサンプル精度の周期を算出
  let refinedTau = bestTau;
  if (bestTau > 1 && bestTau < maxLag) {
    const y0 = cmndf[bestTau - 1];
    const y1 = cmndf[bestTau];
    const y2 = cmndf[bestTau + 1];
    const denom = 2 * (y0 - 2 * y1 + y2);
    if (Math.abs(denom) > 1e-9) {
      const delta = Math.max(-0.5, Math.min(0.5, (y0 - y2) / denom));
      refinedTau = bestTau + delta;
    }
  }

  const hz = sr / refinedTau;
  const midi = 69 + 12 * Math.log2(hz / 440);
  if (!Number.isFinite(midi) || midi < 56 || midi > 86) return null;
  return { midi, confidence: Math.max(0, Math.min(1, 1 - cmndf[bestTau])) };
}

const midiFrequency = (midi: number) => 440 * 2 ** ((midi - 69) / 12);

// Analyse once per source. Keep real attacks and changing vowels, and sample
// the waveform continuously (no synthetic oscillators or repeated periods).
function singingTakes(clip: VoiceClip) {
  const {pcm, sampleRate: sr} = clip;
  const hop = Math.round(sr * 0.032);
  const frame = Math.round(sr * 0.04);
  const track: (number | null)[] = [];
  let loudest = 0, peak = 0;
  for (let i = 0; i + frame <= Math.min(pcm.length, sr * 2.5); i += hop) {
    const block = pcm.subarray(i, i + frame);
    let energy = 0;
    for (const x of block) energy += x*x;
    if (energy > peak) { peak = energy; loudest = i; }
    const f = detectPitchYin(block, sr);
    track.push(f && f.confidence >= 0.8 ? f.midi : null);
  }
  const takes = [];
  for (let i = 0; i < track.length; i++) {
    const base = track[i];
    if (base === null) continue;
    let end = i + 1;
    while (end < track.length && track[end] !== null && Math.abs(track[end]! - base) < 3.5) end++;
    if (end - i < 3) continue;
    const contour = track.slice(i, end) as number[];
    const midi = [...contour].sort((a,b) => a-b)[Math.floor(contour.length / 2)];
    takes.push({clip, start: Math.max(0, i*hop - Math.round(sr*0.014)), midi,
      contour, hop, first:i*hop + frame/2, uses:0});
    i += Math.min(10, end-i-1);
  }
  // Even a single noisy recording must play the rhythm and relative intervals.
  if (!takes.length && peak > 1e-6) takes.push({clip, start:Math.max(0,loudest-hop),
    midi:69, contour:[] as number[], hop, first:loudest, uses:0});
  return takes;
}

/**
 * フォルマント保持 TD-PSOLA（元波形を伸縮せず、グレインの重ね合わせ間隔だけを変える）。
 * 単一周期のループは一切行わず、語頭アタックと原音の時間進行をそのまま保つことで
 * 大きな音程シフト（±3.5半音超）でも電子音化・チップマンク化を防ぐ。
 */
function renderFormantPreservingPhrase(
  srcPcm: Float32Array,
  srcSr: number,
  startSample: number,
  maxSec: number,
  srcMidi: number,
  targetMidi: number,
  contour: number[],
  firstSample: number,
  hopSample: number
): Float32Array {
  const outSr = 48000;
  const maxOut = Math.ceil(maxSec * outSr);
  const availSrc = Math.max(0, srcPcm.length - startSample);
  if (availSrc < 64 || maxOut < 64) return new Float32Array(0);

  // 48kHzへ揃えた原音スライス（ピッチは変えない）
  const ratioTo48 = srcSr / outSr;
  const sliceLen = Math.min(Math.floor(availSrc / ratioTo48), maxOut + Math.round(0.08 * outSr));
  const mono48 = new Float32Array(sliceLen);
  if (srcSr === outSr) {
    mono48.set(srcPcm.subarray(startSample, startSample + sliceLen));
  } else {
    for (let i = 0; i < sliceLen; i++) {
      const p = startSample + i * ratioTo48;
      const k = Math.floor(p);
      const frac = p - k;
      mono48[i] = srcPcm[k] + ((srcPcm[Math.min(k + 1, srcPcm.length - 1)] ?? srcPcm[k]) - srcPcm[k]) * frac;
    }
  }

  const outLen = Math.min(maxOut, sliceLen);
  const out = new Float32Array(outLen);
  const norm = new Float32Array(outLen);

  // 語頭18msは原音の子音・息遣いアタックをそのまま保持
  const attackKeep = Math.min(Math.round(0.018 * outSr), Math.floor(outLen * 0.25));
  for (let i = 0; i < attackKeep; i++) {
    const w = 1 - i / Math.max(1, attackKeep);
    out[i] += mono48[i] * w;
    norm[i] += w;
  }

  // ピッチマーク抽出（原音の時間軸に沿って、局所ピークへ位相スナップ）
  const baseF0 = Math.max(140, Math.min(1100, midiFrequency(srcMidi)));
  const srcPeriod = Math.round(outSr / baseF0);
  const marks: number[] = [];
  let cursor = Math.max(srcPeriod, Math.floor(attackKeep * 0.5));
  while (cursor + srcPeriod < sliceLen) {
    const searchRad = Math.max(8, Math.floor(srcPeriod * 0.35));
    const lo = Math.max(1, cursor - searchRad);
    const hi = Math.min(sliceLen - 2, cursor + searchRad);
    let bestIdx = cursor;
    let bestVal = -Infinity;
    for (let i = lo; i <= hi; i++) {
      if (mono48[i] > bestVal) {
        bestVal = mono48[i];
        bestIdx = i;
      }
    }
    marks.push(bestIdx);
    cursor = bestIdx + srcPeriod;
  }
  if (marks.length < 2) {
    return mono48.subarray(0, outLen);
  }

  // 出力時間軸に沿って、元の波形グレイン（長さ 2*srcPeriod のHanning窓）を dstPeriod 間隔で重ね合わせ
  const halfWin = srcPeriod;
  let outPos = attackKeep > 0 ? Math.floor(attackKeep * 0.5) : srcPeriod;
  let markIdx = 0;
  while (outPos < outLen) {
    const origSamplePos = startSample + outPos * ratioTo48;
    const cj = contour.length
      ? Math.max(0, Math.min(contour.length - 1, Math.round((origSamplePos - firstSample) / hopSample)))
      : 0;
    const localMidi = contour.length ? contour[cj] : srcMidi;
    const effectiveTarget = targetMidi + 0.16 * (localMidi - srcMidi);
    const dstF0 = Math.max(140, Math.min(1300, midiFrequency(effectiveTarget)));
    const dstPeriod = Math.max(24, outSr / dstF0);

    // 原音と同じ時間進行位置に最も近いピッチマークを選択（単一周期ループなし！）
    while (markIdx + 1 < marks.length && marks[markIdx + 1] < outPos) markIdx++;
    const center = marks[markIdx];
    const winLen = halfWin * 2;
    for (let j = -halfWin; j <= halfWin; j++) {
      const si = center + j;
      const di = Math.round(outPos + j);
      if (si < 0 || si >= sliceLen || di < 0 || di >= outLen) continue;
      const w = 0.5 * (1 - Math.cos((2 * Math.PI * (j + halfWin)) / winLen));
      out[di] += mono48[si] * w;
      norm[di] += w;
    }
    outPos += dstPeriod;
  }

  for (let i = 0; i < outLen; i++) {
    if (norm[i] > 1e-4) out[i] /= norm[i];
  }
  return out;
}

function singingLead(clips:VoiceClip[], notes: MelodySpec["notes"], chronological:boolean) {
  const takes = clips.flatMap(singingTakes);
  const voiced = takes.filter(t => t.contour.length);
  const pool = voiced.length ? voiced : takes;
  if (!pool.length) throw new Error("歌える子どもの声が見つかりませんでした。声の入った動画を追加してください。");
  // Choose ONE register for the whole score, including both verses. Wrapping
  // individual notes to the nearest octave can invert the melody.
  const pitches = notes.map(n => n[0]).filter(p => p > 0);
  let transpose = 0, best = Infinity;
  for (let shift = -24; shift <= 24; shift++) {
    let cost = 0;
    let maxDist = 0;
    for (const pitch of pitches) {
      let distance = Infinity;
      for (const take of pool) distance = Math.min(distance, Math.abs(pitch + shift - take.midi));
      cost += distance ** 2;
      if (distance > maxDist) maxDist = distance;
    }
    // 極端に大きな音程シフトを避け、元声の自然な音域に近いキーを優遇
    cost += Math.max(0, maxDist - 5) ** 2 * 4;
    if (cost < best) { transpose = shift; best = cost; }
  }
  let index = 0;
  let last: typeof pool[number] | undefined;
  function sing(pitch:number, tSec:number, maxSec:number):VoicePlacement {
    const target = pitch + transpose;
    // 成長順の2番（後半サビ）は、最古に戻らないよう後半寄り（50%〜100%）の新しい声から順に選ぶ
    const startIdx = chronological ? Math.floor(pool.length * 0.5) : 0;
    const span = Math.max(1, pool.length - startIdx);
    const ordered = Math.min(pool.length - 1, startIdx + Math.floor((index++ * span) / Math.max(1, pitches.length)));
    let chosen = pool[ordered], score = Infinity;
    for (const take of chronological ? [chosen] : pool) {
      const delta = Math.abs(target - take.midi);
      const available = (take.clip.pcm.length - take.start) / take.clip.sampleRate / (delta > 3.5 ? 1 : 2**((target-take.midi)/12));
      const stable = take.contour.length * 0.032;
      const cost = delta + 6*Math.max(0,maxSec-available) + 3*Math.max(0,maxSec-stable)
        + (take === last ? 1.3 : 0) + Math.min(1,take.uses*0.12);
      if (cost < score) { score = cost; chosen = take; }
    }
    last = chosen;
    chosen.uses++;
    const {clip, start, midi, contour, first, hop} = chosen;
    const shiftSemis = target - midi;
    let rendered: Float32Array;
    if (Math.abs(shiftSemis) > 3.5 && contour.length >= 3) {
      // ±3.5半音を超えるシフトはフォルマント保持TD-PSOLAで赤ちゃんの声質を死守
      rendered = renderFormantPreservingPhrase(clip.pcm, clip.sampleRate, start, maxSec, midi, target, contour, first, hop);
    } else {
      const pcm = new Float32Array(Math.ceil(maxSec * 48000));
      let pos = start, n = 0;
      // Smoothly correct slow drift, leaving a little inflection. Outside a
      // reliable run keep the last rate instead of chasing breath/noise.
      let rate = 2**((target - (contour[0] ?? midi))/12) * clip.sampleRate/48000;
      while (n < pcm.length && pos < clip.pcm.length - 1) {
        const j = Math.max(0,Math.min(contour.length-1,Math.round((pos-first)/hop)));
        const local = contour[j] ?? midi;
        const desired = 2**((target-local+0.18*(local-midi))/12) * clip.sampleRate/48000;
        const step = (desired-rate)/480;
        const stop = Math.min(n+480,pcm.length);
        for (; n < stop && pos < clip.pcm.length - 1; n++) {
          const k = Math.floor(pos);
          pcm[n] = clip.pcm[k] + (clip.pcm[k+1]-clip.pcm[k])*(pos-k);
          pos += rate;
          rate += step;
        }
      }
      rendered = pcm.subarray(0, n);
    }
    return {clip:{...clip,pcm:rendered,sampleRate:48000,
      trimOffsetSec:clip.trimOffsetSec+start/clip.sampleRate}, tSec,maxSec,kind:"melody_voice",
      gain:1.12,pan:0,backingGain:0.74};
  }
  return {sing, keyShift:transpose - 12*Math.round(transpose/12)};
}

interface VoicePlacement {
  clip: VoiceClip;
  tSec: number;
  maxSec: number;
  gain: number;
  pan: number;
  kind: string;
  backingGain?: number;
  slotIndex?: number;
  hitIndex?: number;
  pitchSemis?: number;
  reverse?: boolean;
  echoes?: { delaySec: number; gain: number; pan: number }[];
}

/** 音の立ち上がりの鋭さ（パーカッシブ度）を測り、刻み声に最適な短いクリップを見極める */
function measureAttackSharpness(clip: VoiceClip): number {
  const pcm = clip.pcm;
  const n = Math.min(pcm.length, Math.floor(0.14 * clip.sampleRate));
  if (n < 64) return 0;
  let peak = 0;
  let sumSq = 0;
  for (let i = 0; i < n; i++) {
    const a = Math.abs(pcm[i]);
    if (a > peak) peak = a;
    sumSq += pcm[i] * pcm[i];
  }
  const rms = Math.sqrt(sumSq / n) + 1e-6;
  const crest = Math.min(6, peak / rms);
  // 0.25〜0.85秒のキレの良い短い声を刻み役として優遇
  const shortBonus = clip.durationSec <= 0.85 ? 1.4 : clip.durationSec <= 1.2 ? 0.6 : 0;
  return crest * 0.4 + shortBonus;
}

/** 伴奏 AudioBuffer に赤ちゃんの生声 + 後半の声メロディ + サイドチェインダッキング + ソフトリミッタを合成 */
function mixBackingWithVoices(
  backingBuf: AudioBuffer,
  placements: VoicePlacement[],
  rap = true
): { mixed: AudioBuffer; timeline: TimelineEvent[] } {
  const sr = backingBuf.sampleRate;
  const totalLen = backingBuf.length;
  const bL = backingBuf.getChannelData(0);
  const bR = backingBuf.numberOfChannels > 1 ? backingBuf.getChannelData(1) : bL;

  // Decoded rap tracks bypass the instrument bus. Add a gentle high shelf
  // on the private decoded buffer before metering to bring out percussion.

  if (rap) {
    const alpha = 1 - Math.exp(-2 * Math.PI * 4100 / sr);
    for (let ch = 0; ch < backingBuf.numberOfChannels; ch++) {
      const samples = backingBuf.getChannelData(ch);
      let low = 0;
      for (let i = 0; i < samples.length; i++) {
        low += alpha * (samples[i] - low);
        samples[i] += 0.18 * (samples[i] - low);
      }
    }
  }
  // Set reference headroom before measuring the two stems together.
  let bPeak = 1e-6;
  for (let i = 0; i < totalLen; i++) {
    const a = Math.max(Math.abs(bL[i]), Math.abs(bR[i]));
    if (a > bPeak) bPeak = a;
  }
  const bNorm = 0.74 / bPeak;

  const vL = new Float32Array(totalLen);
  const vR = new Float32Array(totalLen);
  const duck = new Float32Array(totalLen).fill(1.0);
  const timeline: TimelineEvent[] = [];

  for (const pl of placements) {
    const pcm = pl.clip.pcm;
    const rate = (pl.pitchSemis ? Math.pow(2, pl.pitchSemis / 12) : 1.0) * (pl.clip.sampleRate / sr);
    const availOut = Math.floor((pcm.length - 1) / rate);
    const isShortOtomat = pl.kind === "otomat_hit" || pl.kind === "otomat_scratch";
    const minChopS =
      pl.kind === "sung_phrase" || pl.kind === "melody_voice"
        ? 0
        : isShortOtomat
        ? Math.round(0.03 * sr)
        : Math.round(0.12 * sr);
    const maxS = Math.min(availOut, Math.max(minChopS, Math.round(pl.maxSec * sr)));
    const sIdx = Math.max(0, Math.round(pl.tSec * sr));
    const eIdx = Math.min(totalLen, sIdx + maxS);
    if (eIdx <= sIdx) continue;

    const len = eIdx - sIdx;
    const panRad = ((pl.pan + 1) * Math.PI) / 4;
    const gL = Math.cos(panRad) * pl.gain;
    const gR = Math.sin(panRad) * pl.gain;
    const fadeOut = Math.min(Math.floor((isShortOtomat ? 0.014 : 0.025) * sr), len);
    const fadeIn =
      isShortOtomat
        ? Math.min(Math.round(0.004 * sr), len)
        : pl.backingGain == null
        ? 0
        : Math.min(Math.round(0.008 * sr), len);

    const renderedSeg = new Float32Array(len);
    const revMaxPos = pl.reverse ? Math.min(pcm.length - 1, (len - 1) * rate) : 0;
    for (let i = 0; i < len; i++) {
      let env = i < fadeIn ? i / fadeIn : 1.0;
      if (i > len - fadeOut) env *= (len - i) / Math.max(1, fadeOut);
      let raw: number;
      if (pl.reverse) {
        const pos = Math.max(0, revMaxPos - i * rate);
        const idx = Math.floor(pos);
        const frac = pos - idx;
        raw = pcm[idx] + (pcm[Math.min(idx + 1, pcm.length - 1)] - pcm[idx]) * frac;
      } else if (rate === 1.0) {
        raw = pcm[i];
      } else {
        const pos = i * rate;
        const idx = Math.floor(pos);
        const frac = pos - idx;
        raw = pcm[idx] + (pcm[Math.min(idx + 1, pcm.length - 1)] - pcm[idx]) * frac;
      }
      const s = raw * env;
      renderedSeg[i] = s;
      vL[sIdx + i] += s * gL;
      vR[sIdx + i] += s * gR;
      duck[sIdx + i] = Math.min(duck[sIdx + i], pl.backingGain ?? (rap ? 0.94 : 0.82));
    }

    // BPM同期のうっすらやまびこ（DJリミックス風のグルーヴ感）
    if (pl.echoes?.length) {
      for (const ec of pl.echoes) {
        const eStart = sIdx + Math.round(ec.delaySec * sr);
        const eEnd = Math.min(totalLen, eStart + len);
        if (eEnd <= eStart) continue;
        const ecRad = ((ec.pan + 1) * Math.PI) / 4;
        const ecL = Math.cos(ecRad) * ec.gain;
        const ecR = Math.sin(ecRad) * ec.gain;
        for (let i = 0; i < eEnd - eStart; i++) {
          vL[eStart + i] += renderedSeg[i] * ecL;
          vR[eStart + i] += renderedSeg[i] * ecR;
        }
      }
    }

    timeline.push({
      tSec: Number(pl.tSec.toFixed(3)),
      durSec: Number((len / sr).toFixed(3)),
      clipId: pl.clip.id,
      videoId: pl.clip.videoId,
      sourceStartSec: Number((pl.clip.startSec + pl.clip.trimOffsetSec).toFixed(3)),
      kind: pl.kind,
      slotIndex: pl.slotIndex,
      hitIndex: pl.hitIndex,
    });
  }

  // ダッキング平滑化（移動平均 80ms）
  const win = Math.floor(0.08 * sr);
  const smoothDuck = new Float32Array(totalLen);
  let sum = 0;
  for (let i = 0; i < totalLen; i++) {
    sum += duck[i];
    if (i >= win) sum -= duck[i - win];
    smoothDuck[i] = sum / Math.min(i + 1, win);
  }

  // Measure stereo energy in overlapping 80 ms blocks. Ignore rests in
  // either stem. One gain for the song avoids pumping between syllables.
  let voicePower = 0, bandPower = 0;
  for (let start = 0; start < totalLen; start += win) {
    const end = Math.min(start + win, totalLen);
    let voice = 0, music = 0;
    for (let i = start; i < end; i++) {
      voice += vL[i] * vL[i] + vR[i] * vR[i];
      const gain = bNorm * smoothDuck[i];
      music += (bL[i] * bL[i] + bR[i] * bR[i]) * gain * gain;
    }
    if (voice > 0.00045 * (end - start) && music > 0.00005 * (end - start)) {
      voicePower += voice;
      bandPower += music;
    }
  }
  // Target voice about 1.5 dB above the beat, 4 dB above nursery backing.
  const voiceScale = voicePower > 0
    ? Math.max(0.08, Math.min(1.65, Math.sqrt(bandPower / voicePower) * (rap ? 1.19 : 1.58)))
    : 1;

  const outBuf = new AudioBuffer({ numberOfChannels: 2, length: totalLen, sampleRate: sr });
  const oL = outBuf.getChannelData(0);
  const oR = outBuf.getChannelData(1);

  let peak = 1e-6;
  for (let i = 0; i < totalLen; i++) {
    const l = bL[i] * bNorm * smoothDuck[i] + vL[i] * voiceScale;
    const r = bR[i] * bNorm * smoothDuck[i] + vR[i] * voiceScale;
    oL[i] = l;
    oR[i] = r;
    const a = Math.max(Math.abs(l), Math.abs(r));
    if (a > peak) peak = a;
  }
  // ソフトリミッタ
  let peak2 = 1e-6;
  for (let i = 0; i < totalLen; i++) {
    oL[i] = Math.tanh((oL[i] / peak) * 1.12);
    oR[i] = Math.tanh((oR[i] / peak) * 1.12);
    const a = Math.max(Math.abs(oL[i]), Math.abs(oR[i]));
    if (a > peak2) peak2 = a;
  }
  const finalGain = 0.90 / peak2;
  for (let i = 0; i < totalLen; i++) {
    oL[i] *= finalGain;
    oR[i] *= finalGain;
  }

  // 末尾の余分な無音テールをカット（最後の声イベント終了 + 0.5秒、または音が残っている位置 + 0.35秒まで）
  let lastVoiceEndSec = 0;
  for (const ev of timeline) {
    if (ev.tSec + ev.durSec > lastVoiceEndSec) lastVoiceEndSec = ev.tSec + ev.durSec;
  }
  let lastAudibleIdx = Math.min(totalLen - 1, Math.round((lastVoiceEndSec + 0.5) * sr));
  for (let i = totalLen - 1; i > lastAudibleIdx; i--) {
    if (Math.abs(oL[i]) > 0.008 || Math.abs(oR[i]) > 0.008) {
      lastAudibleIdx = Math.min(totalLen - 1, i + Math.round(0.35 * sr));
      break;
    }
  }
  const trimmedLen = Math.max(Math.round(sr * 1.0), Math.min(totalLen, lastAudibleIdx));
  if (trimmedLen < totalLen - Math.round(0.2 * sr)) {
    const trimmedBuf = new AudioBuffer({ numberOfChannels: 2, length: trimmedLen, sampleRate: sr });
    const tL = trimmedBuf.getChannelData(0);
    const tR = trimmedBuf.getChannelData(1);
    tL.set(oL.subarray(0, trimmedLen));
    tR.set(oR.subarray(0, trimmedLen));
    const fadeTail = Math.min(Math.round(0.12 * sr), trimmedLen);
    for (let i = 0; i < fadeTail; i++) {
      const k = (fadeTail - i) / fadeTail;
      tL[trimmedLen - fadeTail + i] *= k;
      tR[trimmedLen - fadeTail + i] *= k;
    }
    return { mixed: trimmedBuf, timeline };
  }

  return { mixed: outBuf, timeline };
}

/** ドラム＋ベース＋コードの1小節をスケジュール */
function scheduleBandBar(
  ctx: OfflineAudioContext,
  bank: SampleBank,
  barIdx: number,
  cPair: [string, string],
  bpm: number,
  keyShift: number,
  groove: string,
  insts: { bass: string; chord: string; pad?: string; brass?: string },
  opts: { mode?: "intro" | "full" | "hook" | "stop_hit"; crash?: boolean; fill?: boolean; beatsPerBar?: number } = {}
) {
  const b2s = (b: number) => (b * 60) / bpm;
  const bpb = opts.beatsPerBar ?? 4;
  const bs = barIdx * bpb;
  const mode = opts.mode || "full";
  const r0 = (CHORD_ROOTS[cPair[0]] || 36) + 12 + keyShift;
  const v0 = (CHORD_VOICINGS[cPair[0]] || [60, 64, 67]).map((p) => p + keyShift);

  if (mode === "stop_hit") {
    scheduleDrum(ctx, bank, "kick", b2s(bs), 0.85);
    scheduleDrum(ctx, bank, "crash", b2s(bs), 0.65);
    scheduleInstNote(ctx, bank, insts.bass, r0, b2s(bs), b2s(0.5), 0.72);
    for (const p of v0) {
      scheduleInstNote(ctx, bank, insts.brass || insts.chord, p, b2s(bs), b2s(0.45), 0.34);
    }
    return;
  }

  if (opts.crash && groove !== "lullaby" && groove !== "musicbox") {
    scheduleDrum(ctx, bank, "crash", b2s(bs), 0.52);
  }

  // --- 3拍子（ワルツ：ハッピーバースデー等）専用伴奏 ---
  if (bpb === 3) {
    const c1 = cPair[0];
    const c2 = cPair[1] || cPair[0];
    const r1 = (CHORD_ROOTS[c1] || 36) + 12 + keyShift;
    const r2 = (CHORD_ROOTS[c2] || 36) + 12 + keyShift;
    const v1 = (CHORD_VOICINGS[c1] || [60, 64, 67]).map((p) => p + keyShift);
    const v2 = (CHORD_VOICINGS[c2] || [60, 64, 67]).map((p) => p + keyShift);

    // 3拍子ドラム（ズン・チャッ・チャッ）
    if (groove === "lullaby") {
      if (mode === "hook") scheduleDrum(ctx, bank, "shaker", b2s(bs + 1), 0.14);
    } else if (groove === "musicbox" || groove === "soft") {
      if (mode !== "intro") {
        scheduleDrum(ctx, bank, "shaker", b2s(bs + 1), 0.16);
        scheduleDrum(ctx, bank, "shaker", b2s(bs + 2), 0.14);
      }
    } else if (groove === "swing") {
      scheduleDrum(ctx, bank, "kick", b2s(bs), 0.64);
      scheduleDrum(ctx, bank, "rim", b2s(bs + 1), 0.52);
      scheduleDrum(ctx, bank, "rim", b2s(bs + 2), 0.42);
      for (const b of [0, 1, 1.66, 2, 2.66]) {
        scheduleDrum(ctx, bank, "ride", b2s(bs + b), b === 0 ? 0.44 : 0.28);
      }
    } else {
      scheduleDrum(ctx, bank, "kick", b2s(bs), 0.76);
      const backHit = groove === "folk" || groove === "orchestra" || groove === "bossa" ? "rim" : "snare";
      scheduleDrum(ctx, bank, backHit, b2s(bs + 1), 0.46);
      scheduleDrum(ctx, bank, backHit, b2s(bs + 2), 0.36);
      for (const b of [0, 0.5, 1, 1.5, 2, 2.5]) {
        scheduleDrum(ctx, bank, "shaker", b2s(bs + b), b % 1 === 0 ? 0.24 : 0.14);
      }
    }
    if (opts.fill && groove !== "lullaby" && groove !== "musicbox") {
      for (const b of [2.5, 2.75]) scheduleDrum(ctx, bank, "rim", b2s(bs + b), 0.52);
    }

    // 3拍子ベース（1拍目にルート、3拍目にコード変化時は新ルート）
    scheduleInstNote(ctx, bank, insts.bass, r1, b2s(bs), b2s(1.6), groove === "lullaby" ? 0.46 : 0.66);
    if (c2 !== c1) {
      scheduleInstNote(ctx, bank, insts.bass, r2, b2s(bs + 2), b2s(0.9), 0.60);
    } else if (groove !== "lullaby" && groove !== "musicbox") {
      scheduleInstNote(ctx, bank, insts.bass, r1 + 7, b2s(bs + 2), b2s(0.65), 0.42);
    }

    // 3拍子コード（ワルツのアルペジオ／ズン・チャッ・チャッ）
    if (groove === "orchestra" || groove === "musicbox" || groove === "lullaby") {
      const arp = [v1[0], v1[1], v1[2], v1[0] + 12, v2[2], v2[1]];
      arp.forEach((p, idx) => {
        scheduleInstNote(ctx, bank, insts.chord, p, b2s(bs + idx * 0.5), b2s(0.6), 0.22, idx % 2 === 0 ? -0.18 : 0.18);
      });
    } else {
      for (const p of v1) {
        scheduleInstNote(ctx, bank, insts.chord, p, b2s(bs + 1), b2s(0.42), 0.26, -0.18);
      }
      for (const p of v2) {
        scheduleInstNote(ctx, bank, insts.chord, p, b2s(bs + 2), b2s(0.42), 0.24, 0.18);
      }
    }
    if (insts.pad && mode !== "intro") {
      for (const p of v1) {
        scheduleInstNote(ctx, bank, insts.pad, p, b2s(bs), b2s(c2 !== c1 ? 1.9 : 2.85), 0.14, 0);
      }
      if (c2 !== c1) {
        for (const p of v2) {
          scheduleInstNote(ctx, bank, insts.pad, p, b2s(bs + 2), b2s(0.95), 0.14, 0);
        }
      }
    }
    return;
  }

  // --- 1. グルーヴ別ドラム ---
  if (groove === "four") {
    for (const b of [0, 1, 2, 3]) scheduleDrum(ctx, bank, "kick", b2s(bs + b), 0.82);
    for (const b of [1, 3]) {
      scheduleDrum(ctx, bank, "clap", b2s(bs + b), 0.66);
      scheduleDrum(ctx, bank, "snare", b2s(bs + b), 0.55);
    }
    for (const b of [0.5, 1.5, 2.5, 3.5]) scheduleDrum(ctx, bank, "hh_open", b2s(bs + b), 0.36);
  } else if (groove === "swing") {
    for (const b of [0, 1.66, 2.5]) scheduleDrum(ctx, bank, "kick", b2s(bs + b), b === 0 ? 0.66 : 0.48);
    for (const b of [1, 3]) scheduleDrum(ctx, bank, "rim", b2s(bs + b), 0.58);
    for (const b of [0, 1, 1.66, 2, 3, 3.66]) scheduleDrum(ctx, bank, "ride", b2s(bs + b), b % 2 === 0 ? 0.45 : 0.32);
  } else if (groove === "reggaeton") {
    for (const b of [0, 1, 2, 3]) scheduleDrum(ctx, bank, "kick", b2s(bs + b), 0.80);
    for (const b of [0.75, 1.5, 2.75, 3.5]) scheduleDrum(ctx, bank, "snare", b2s(bs + b), 0.65);
    for (let st = 0; st < 8; st++) scheduleDrum(ctx, bank, "shaker", b2s(bs + st * 0.5), st % 2 === 0 ? 0.35 : 0.22);
  } else if (groove === "bossa") {
    for (const b of [0, 1.5, 2, 3.5]) scheduleDrum(ctx, bank, "kick", b2s(bs + b), 0.62);
    for (const b of [0, 0.75, 1.5, 2.5, 3.25]) scheduleDrum(ctx, bank, "rim", b2s(bs + b), 0.48);
    for (let st = 0; st < 8; st++) scheduleDrum(ctx, bank, "shaker", b2s(bs + st * 0.5), 0.28);
  } else if (groove === "ska") {
    for (const b of [0, 2]) scheduleDrum(ctx, bank, "kick", b2s(bs + b), 0.78);
    for (const b of [1, 3]) {
      scheduleDrum(ctx, bank, "snare", b2s(bs + b), 0.72);
      scheduleDrum(ctx, bank, "rim", b2s(bs + b), 0.42);
    }
    for (const b of [0.5, 1.5, 2.5, 3.5]) scheduleDrum(ctx, bank, "hh_open", b2s(bs + b), 0.38);
    for (const b of [0, 1, 2, 3]) scheduleDrum(ctx, bank, "hh_closed", b2s(bs + b), 0.22);
  } else if (groove === "march") {
    for (const b of [0, 2]) scheduleDrum(ctx, bank, "kick", b2s(bs + b), 0.82);
    for (const b of [0, 1, 2, 2.5, 3, 3.5]) {
      scheduleDrum(ctx, bank, "snare", b2s(bs + b), b === 1 || b === 3 ? 0.68 : 0.42);
    }
    for (const b of [0.5, 1.5, 2.5, 3.5]) scheduleDrum(ctx, bank, "shaker", b2s(bs + b), 0.22);
  } else if (groove === "citypop") {
    for (const b of [0, 1.75, 2, 3.5]) scheduleDrum(ctx, bank, "kick", b2s(bs + b), 0.78);
    for (const b of [1, 3]) {
      scheduleDrum(ctx, bank, "snare", b2s(bs + b), 0.68);
      scheduleDrum(ctx, bank, "clap", b2s(bs + b), 0.44);
    }
    for (let st = 0; st < 16; st++) {
      scheduleDrum(ctx, bank, st % 4 === 2 ? "hh_closed" : "shaker", b2s(bs + st * 0.25), st % 2 === 0 ? 0.26 : 0.14);
    }
  } else if (groove === "folk") {
    for (const b of [0, 2, 2.5]) scheduleDrum(ctx, bank, "kick", b2s(bs + b), 0.62);
    for (const b of [1, 3]) scheduleDrum(ctx, bank, "rim", b2s(bs + b), 0.56);
    for (let st = 0; st < 8; st++) scheduleDrum(ctx, bank, "shaker", b2s(bs + st * 0.5), st % 2 === 0 ? 0.34 : 0.20);
  } else if (groove === "orchestra") {
    scheduleDrum(ctx, bank, "kick", b2s(bs), 0.54);
    scheduleDrum(ctx, bank, "kick", b2s(bs + 2), 0.46);
    for (const b of [1, 3]) scheduleDrum(ctx, bank, "rim", b2s(bs + b), 0.38);
    for (const b of [0.5, 1.5, 2.5, 3.5]) scheduleDrum(ctx, bank, "shaker", b2s(bs + b), 0.18);
  } else if (groove === "musicbox" || groove === "soft") {
    if (mode !== "intro") {
      scheduleDrum(ctx, bank, "shaker", b2s(bs + 1), 0.16);
      scheduleDrum(ctx, bank, "shaker", b2s(bs + 3), 0.16);
    }
  } else if (groove === "lullaby") {
    // 子守唄はドラムをほぼ完全に抜いて優しい音色に
    if (mode === "hook") scheduleDrum(ctx, bank, "shaker", b2s(bs + 2), 0.12);
  } else {
    const kicks = mode === "hook" ? [0, 0.75, 2, 2.5, 3.25] : [0, 1.5, 2, 3.25];
    for (const b of kicks) scheduleDrum(ctx, bank, "kick", b2s(bs + b), b % 2 === 0 ? 0.80 : 0.62);
    for (const b of [1, 3]) {
      scheduleDrum(ctx, bank, "snare", b2s(bs + b), 0.70);
      scheduleDrum(ctx, bank, "clap", b2s(bs + b), 0.58);
    }
    for (let st = 0; st < 8; st++) scheduleDrum(ctx, bank, st === 7 ? "hh_open" : "hh_closed", b2s(bs + st * 0.5), st % 2 === 0 ? 0.36 : 0.24);
  }

  if (opts.fill && groove !== "lullaby" && groove !== "musicbox") {
    for (const b of [3.25, 3.5, 3.75]) scheduleDrum(ctx, bank, groove === "folk" || groove === "swing" ? "rim" : "snare", b2s(bs + b), 0.64);
  }

  // --- 2. グルーヴ別ベース＆コード弾き方 ---
  for (let half = 0; half < 2; half++) {
    const cname = cPair[half];
    const cs = bs + half * 2;
    const root = (CHORD_ROOTS[cname] || 36) + 12 + keyShift;
    const voic = (CHORD_VOICINGS[cname] || [60, 64, 67]).map((p) => p + keyShift);
    const third = voic[1] - 12;

    // ベースライン
    if (groove === "four") {
      for (const [ob, pb] of [[0, root], [0.5, root + 12], [1, root], [1.5, root + 12]] as [number, number][]) {
        scheduleInstNote(ctx, bank, insts.bass, pb, b2s(cs + ob), b2s(0.38), 0.62);
      }
    } else if (groove === "swing") {
      // 4ビート・ウォーキングベース
      scheduleInstNote(ctx, bank, insts.bass, root, b2s(cs), b2s(0.85), 0.64);
      scheduleInstNote(ctx, bank, insts.bass, third, b2s(cs + 1.0), b2s(0.85), 0.58);
    } else if (groove === "ska") {
      // 跳ねるスカベース
      scheduleInstNote(ctx, bank, insts.bass, root, b2s(cs), b2s(0.45), 0.68);
      scheduleInstNote(ctx, bank, insts.bass, third, b2s(cs + 0.5), b2s(0.42), 0.58);
      scheduleInstNote(ctx, bank, insts.bass, root + 7, b2s(cs + 1.0), b2s(0.45), 0.64);
      scheduleInstNote(ctx, bank, insts.bass, root + 12, b2s(cs + 1.5), b2s(0.4), 0.56);
    } else if (groove === "march") {
      // チューバ風の1拍目ルート・2拍目5度
      scheduleInstNote(ctx, bank, insts.bass, root, b2s(cs), b2s(0.55), 0.70);
      scheduleInstNote(ctx, bank, insts.bass, root + 7, b2s(cs + 1.0), b2s(0.5), 0.62);
    } else if (groove === "citypop") {
      // うねるシティポップ・シンコペーションベース
      scheduleInstNote(ctx, bank, insts.bass, root, b2s(cs), b2s(0.65), 0.68);
      scheduleInstNote(ctx, bank, insts.bass, root + 12, b2s(cs + 0.75), b2s(0.35), 0.56);
      scheduleInstNote(ctx, bank, insts.bass, root + 7, b2s(cs + 1.25), b2s(0.35), 0.60);
      scheduleInstNote(ctx, bank, insts.bass, root + 10, b2s(cs + 1.75), b2s(0.25), 0.52);
    } else if (groove === "lullaby" || groove === "musicbox") {
      // 2拍伸ばしの優しい低音
      scheduleInstNote(ctx, bank, insts.bass, root, b2s(cs), b2s(1.85), 0.44);
    } else {
      scheduleInstNote(ctx, bank, insts.bass, root, b2s(cs), b2s(0.75), 0.66);
      scheduleInstNote(ctx, bank, insts.bass, root + 7, b2s(cs + 1.5), b2s(0.4), 0.54);
    }

    // コード楽器の弾き方（アルペジオ / 裏打ち / ストローク / カッティング）
    if (mode !== "intro" || half === 0) {
      if (groove === "ska") {
        // 裏拍（0.5 / 1.5拍）のキレの良い「ウンチャ・ウンチャ」裏打ち！
        for (const p of voic) {
          scheduleInstNote(ctx, bank, insts.chord, p + 12, b2s(cs + 0.5), b2s(0.24), 0.25, -0.22);
          scheduleInstNote(ctx, bank, insts.chord, p + 12, b2s(cs + 1.5), b2s(0.24), 0.25, 0.22);
        }
      } else if (groove === "orchestra") {
        // ピアノの優雅な8分分散アルペジオ＋広がるストリングスパッド
        const arp = [voic[0], voic[2], voic[1] + 12, voic[2]];
        arp.forEach((p, idx) => {
          scheduleInstNote(ctx, bank, insts.chord, p, b2s(cs + idx * 0.5), b2s(0.55), 0.24, idx % 2 === 0 ? -0.18 : 0.18);
        });
        if (insts.pad) {
          for (const p of voic) {
            scheduleInstNote(ctx, bank, insts.pad, p, b2s(cs), b2s(1.9), 0.15, 0);
          }
        }
      } else if (groove === "musicbox") {
        // ハープのキラキラ16分分散アルペジオ
        const arp = [voic[0], voic[1], voic[2], voic[0] + 12, voic[2], voic[1], voic[2], voic[0] + 12];
        arp.forEach((p, idx) => {
          scheduleInstNote(ctx, bank, insts.chord, p, b2s(cs + idx * 0.25), b2s(0.45), 0.22, (idx % 4 - 1.5) * 0.16);
        });
      } else if (groove === "lullaby") {
        // ゆったり分散ハープ＋包み込むストリングス長音
        const arp = [voic[0], voic[1], voic[2], voic[0] + 12];
        arp.forEach((p, idx) => {
          scheduleInstNote(ctx, bank, insts.chord, p, b2s(cs + idx * 0.5), b2s(0.9), 0.20, idx % 2 === 0 ? -0.25 : 0.25);
        });
        if (insts.pad) {
          for (const p of voic) {
            scheduleInstNote(ctx, bank, insts.pad, p, b2s(cs), b2s(1.95), 0.16, 0);
          }
        }
      } else if (groove === "folk") {
        // アコギの軽やかなジャカジャカ・ストローク（弦ごとに12msずらし）
        for (const [beatOff, gainS] of [[0, 0.26], [1.0, 0.20], [1.5, 0.22]] as [number, number][]) {
          voic.forEach((p, sIdx) => {
            scheduleInstNote(ctx, bank, insts.chord, p, b2s(cs + beatOff) + sIdx * 0.012, b2s(0.45), gainS, -0.15 + sIdx * 0.15);
          });
        }
      } else if (groove === "citypop") {
        // オシャレな16分シンコペーション・エレピ
        for (const [beatOff, durB, panS] of [[0, 0.35, -0.2], [0.75, 0.45, 0.2], [1.5, 0.35, -0.15]] as [number, number, number][]) {
          for (const p of voic) {
            scheduleInstNote(ctx, bank, insts.chord, p, b2s(cs + beatOff), b2s(durB), 0.22, panS);
          }
        }
      } else if (groove === "march") {
        // マーチングの元気なスタカート和音
        for (const p of voic) {
          scheduleInstNote(ctx, bank, insts.chord, p, b2s(cs), b2s(0.28), 0.26, -0.15);
          scheduleInstNote(ctx, bank, insts.chord, p, b2s(cs + 1.0), b2s(0.28), 0.24, 0.15);
        }
      } else if (groove === "swing") {
        // ジャズのスウィング・コンピング
        for (const p of voic) {
          scheduleInstNote(ctx, bank, insts.chord, p, b2s(cs), b2s(0.32), 0.22, -0.18);
          scheduleInstNote(ctx, bank, insts.chord, p, b2s(cs + 1.66), b2s(0.28), 0.20, 0.18);
        }
      } else {
        for (const p of voic) {
          scheduleInstNote(ctx, bank, insts.chord, p, b2s(cs), b2s(0.45), 0.24, -0.15);
          scheduleInstNote(ctx, bank, insts.chord, p, b2s(cs + 1.5), b2s(0.35), 0.20, 0.15);
        }
      }
    }

    if (mode === "hook" && half === 0 && (insts.brass || insts.pad) && groove !== "lullaby" && groove !== "musicbox") {
      const accentInst = insts.brass || insts.pad!;
      for (const p of voic) {
        scheduleInstNote(ctx, bank, accentInst, p, b2s(cs), b2s(groove === "ska" ? 0.22 : 0.35), 0.24, 0.12);
      }
    }
  }
}

/** 声の対象（赤ちゃんだけ / 親の声もいっしょ）でプールを厳密に絞り込む（0件時に大人へフォールバックしない） */
function filterByVoiceScope(clips: VoiceClip[], scope: VoiceScope): VoiceClip[] {
  if (clips.length === 0) {
    throw new Error("使える音声がありません。動画を取り込んでください。");
  }
  if (scope === "with_family") return clips;
  const babyOnly = clips.filter((c) => c.speakerType === "baby");
  if (babyOnly.length === 0) {
    throw new Error(
      "「子どもの声だけ」に該当する音声がありません。動画を取り込むか、「声の対象」を「親・家族の声もいっしょ」に変更してください。"
    );
  }
  return babyOnly;
}

/**
 * 親・家族もいっしょモードでは、大人の音源数が多くても
 * 赤ちゃん50%・大人50%の比率で均等に選出・交互配置する。
 */
function selectBalancedClips(
  clips: VoiceClip[],
  scope: VoiceScope,
  pastSongs: ComposedSong[],
  targetCount: number,
  seed: number
): VoiceClip[] {
  const scoped = filterByVoiceScope(clips, scope);
  if (scope === "baby_only") {
    return selectFreshClips(scoped, pastSongs, targetCount, seed);
  }
  const babyPool = scoped.filter((c) => c.speakerType === "baby");
  const familyPool = scoped.filter((c) => c.speakerType === "family");
  if (babyPool.length === 0 || familyPool.length === 0) {
    return selectFreshClips(scoped, pastSongs, targetCount, seed);
  }

  const wantBaby = Math.ceil(targetCount / 2);
  const wantFamily = Math.floor(targetCount / 2);
  let pickedBaby = selectFreshClips(babyPool, pastSongs, wantBaby, seed);
  let pickedFamily = selectFreshClips(familyPool, pastSongs, wantFamily, seed + 137);

  // 片方のプールが半分に満たない場合は、不足分をもう片方から補う
  if (pickedBaby.length < wantBaby) {
    pickedFamily = selectFreshClips(familyPool, pastSongs, targetCount - pickedBaby.length, seed + 137);
  } else if (pickedFamily.length < wantFamily) {
    pickedBaby = selectFreshClips(babyPool, pastSongs, targetCount - pickedFamily.length, seed);
  }

  // 赤ちゃん・家族を交互に並べる（掛け合いバランスを均等化）
  const interleaved: VoiceClip[] = [];
  const maxLen = Math.max(pickedBaby.length, pickedFamily.length);
  for (let i = 0; i < maxLen; i++) {
    if (i < pickedBaby.length) interleaved.push(pickedBaby[i]);
    if (i < pickedFamily.length) interleaved.push(pickedFamily[i]);
  }
  return interleaved;
}

function compareClipsChronologically(a: VoiceClip, b: VoiceClip): number {
  const da = a.dateLabel || "9999.99.99";
  const db = b.dateLabel || "9999.99.99";
  if (da !== db) return da.localeCompare(db);
  if (a.videoName !== b.videoName) return a.videoName.localeCompare(b.videoName);
  return a.startSec - b.startSec;
}

/** 曲のラストは泣き声(cry)を避け、笑い声(laugh)最優先→おしゃべり(babble)でハッピーに締める！ */
function pickHappyFinaleClip(pool: VoiceClip[], playOrder: PlayOrder): VoiceClip {
  const nonCry = pool.filter((c) => c.category !== "cry");
  if (playOrder === "chronological") {
    // 成長順: 決して小さい時の日付へ戻らないよう、最新寄り（後ろ35%・日付あり優先）の中から笑い声→おしゃべりを選ぶ！
    const datedNonCry = nonCry.filter((c) => !!c.dateLabel).sort(compareClipsChronologically);
    const ordered = datedNonCry.length ? datedNonCry : [...(nonCry.length ? nonCry : pool)].sort(compareClipsChronologically);
    const tailCount = Math.max(1, Math.ceil(ordered.length * 0.35));
    const latestSlice = ordered.slice(ordered.length - tailCount);
    const latestLaughs = latestSlice.filter((c) => c.category === "laugh");
    return latestLaughs.length ? latestLaughs[latestLaughs.length - 1] : latestSlice[latestSlice.length - 1];
  }
  const laughs = pool.filter((c) => c.category === "laugh");
  const candidates = laughs.length ? laughs : nonCry.length ? nonCry : pool;
  return [...candidates].sort(
    (a, b) =>
      (b.speakerType === "baby" ? 1 : 0) - (a.speakerType === "baby" ? 1 : 0) ||
      b.durationSec - a.durationSec
  )[0];
}

/** 童謡・オリジナル曲をブラウザ内で完全生成 */
export async function composeMelodySongInBrowser(
  clips: VoiceClip[],
  pastSongs: ComposedSong[],
  opts: {
    melodyId: string;
    bandId: string;
    mvLayout: MvLayout;
    voiceScope?: VoiceScope;
    voiceVariety?: VoiceVariety;
    playOrder?: PlayOrder;
    videoFit?: VideoFit;
    fastMode?: boolean;
    seed?: number;
  }
): Promise<ComposedSong> {
  const seed = opts.seed ?? Math.floor(100 + Math.random() * 9000);
  const createdAt = Date.now();
  const rng = mulberry32(seed);
  const scope = opts.voiceScope || "baby_only";
  const variety = opts.voiceVariety || "many";
  const playOrder: PlayOrder = opts.playOrder || "random";
  const mvLayout: MvLayout = opts.mvLayout;
  const videoFit: VideoFit | undefined = opts.videoFit;
  filterByVoiceScope(clips, scope);

  const realBands = BAND_PRESETS.filter((b) => b.id !== "auto");
  const band = opts.bandId === "auto" ? realBands[seed % realBands.length] : realBands.find((b) => b.id === opts.bandId) || realBands[0];
  const bank = await loadSampleBank([band.lead, band.chord, band.bass, band.pad, "musicbox", "piano"]);
  const realNurseries = SELECTABLE_NURSERY_MELODIES.filter((m) => m.id !== "auto");
  const mel =
    opts.melodyId === "auto"
      ? realNurseries[Math.floor(rng() * realNurseries.length)]
      : realNurseries.find((m) => m.id === opts.melodyId) ||
        (ORIGINAL_MELODIES.some((m) => m.id === opts.melodyId) ? generateOriginalMelodySpec(opts.melodyId, seed) : undefined);
  if (!mel) throw new Error("この曲は現在選べません。曲一覧から選び直してください。");

  const bpm = mel.defaultBpm || band.defaultBpm;
  const bpb = mel.beatsPerBar ?? 4;
  const pickupBeats = mel.pickupBeats ?? 0;

  const b2s = (b: number) => (b * 60) / bpm;

  const melBars = Math.max(4, Math.floor(mel.chordsPerHalfBar.length / 2));
  const secondVerseBars = mel.secondVerseChordsPerHalfBar
    ? Math.max(4, Math.floor(mel.secondVerseChordsPerHalfBar.length / 2))
    : melBars;
  const totalBars = 2 + melBars + 4 + secondVerseBars + 2; // Intro(2) + 1番 + 間奏(4) + 2番 + Outro(2)
  const totalSec = b2s(totalBars * bpb) + 2.6;

  const ctx = new OfflineAudioContext(2, Math.ceil(totalSec * 48000), 48000);
  if (typeof ctx.suspend === "function" && typeof ctx.resume === "function") deferredNotes.set(ctx, []);
  // 童謡・オリジナルは基本たくさん（最大24音源）。厳選・ちらつき防止(focused)時は4音源！
  const targetN = variety === "many" ? 24 : 4;
  let rawFresh: VoiceClip[];
  if (playOrder === "chronological") {
    // 成長順（古い順）: 全クリップを撮影日昇順に並べ、最古〜最新まで均等にサンプリングする
    const scoped = filterByVoiceScope(clips, scope);
    const dated = scoped.filter((c) => !!c.dateLabel).sort(compareClipsChronologically);
    const ordered = dated.length >= Math.min(4, scoped.length)
      ? dated
      : [...scoped].sort(compareClipsChronologically);
    if (ordered.length <= targetN) {
      rawFresh = ordered;
    } else {
      rawFresh = Array.from({ length: targetN }, (_, idx) => {
        const pos = Math.round((idx * (ordered.length - 1)) / Math.max(1, targetN - 1));
        return ordered[pos];
      });
    }
  } else {
    rawFresh = selectBalancedClips(clips, scope, pastSongs, targetN, seed);
  }
  const fresh = playOrder === "chronological" ? [...rawFresh].sort(compareClipsChronologically) : rawFresh;
  const babyFresh =
    playOrder === "chronological"
      ? fresh.filter((c) => c.speakerType === "baby")
      : shuffleWithRng(fresh.filter((c) => c.speakerType === "baby"), rng);
  const familyFresh =
    playOrder === "chronological"
      ? fresh.filter((c) => c.speakerType === "family")
      : shuffleWithRng(fresh.filter((c) => c.speakerType === "family"), rng);
  const laughs =
    playOrder === "chronological"
      ? fresh.filter((c) => c.category === "laugh")
      : shuffleWithRng(fresh.filter((c) => c.category === "laugh"), rng);
  const babbles =
    playOrder === "chronological"
      ? fresh.filter((c) => c.category !== "laugh")
      : shuffleWithRng(fresh.filter((c) => c.category !== "laugh"), rng);
  const fallbackPool = playOrder === "chronological" ? fresh : shuffleWithRng(fresh, rng);

  let lIdx = 0;
  let bIdx = 0;
  let turnIdx = 0;
  let chronoIdx = 0;
  // 曲全体での合いの手・間奏の呼び出し回数を正確に計算し、最古→最新へ均等に単調増加させる！
  // （フル尺化しても前半のインデックスが元の曲と一致するよう、前半の総ステップ数を基準にする）
  const firstHalfChronoSteps =
    1 + // Intro
    Math.floor(melBars / 2) + // 1番の合いの手
    4 + // 間奏1
    Math.floor(secondVerseBars / 2); // 2番の合いの手
  const expectedChronoSteps = Math.max(1, firstHalfChronoSteps - 1);
  const pickBalanced = (prefCat: "laugh" | "babble") => {
    if (playOrder === "chronological") {
      // 成長順: 前半は元の曲と完全一致で 0 → 1 へ単調増加。フル尺後半も最新寄りをキープし古い日付へ戻らない！
      const step = chronoIdx++;
      const frac = Math.min(1, step / expectedChronoSteps);
      if (scope === "with_family" && babyFresh.length > 0 && familyFresh.length > 0) {
        const wantBabyTurn = turnIdx++ % 2 === 0;
        const pool = wantBabyTurn ? babyFresh : familyFresh;
        const idx = Math.min(pool.length - 1, Math.floor(frac * (pool.length - 1)));
        return pool[idx];
      }
      const idx = Math.min(fresh.length - 1, Math.floor(frac * (fresh.length - 1)));
      return fresh[idx];
    }
    if (scope === "with_family" && babyFresh.length > 0 && familyFresh.length > 0) {
      // 親・家族もいっしょモードでは、赤ちゃん・大人を1回ずつ交互に均等登場させる！
      const wantBabyTurn = turnIdx++ % 2 === 0;
      const pool = wantBabyTurn ? babyFresh : familyFresh;
      const catPool = pool.filter((c) => (prefCat === "laugh" ? c.category === "laugh" : c.category !== "laugh"));
      const src = catPool.length ? catPool : pool;
      return src[Math.floor((turnIdx - 1) / 2) % src.length];
    }
    return prefCat === "laugh"
      ? laughs.length
        ? laughs[lIdx++ % laughs.length]
        : fallbackPool[lIdx++ % fallbackPool.length]
      : babbles.length
      ? babbles[bIdx++ % babbles.length]
      : fallbackPool[bIdx++ % fallbackPool.length];
  };
  const pickLaugh = () => pickBalanced("laugh");
  const pickBabble = () => pickBalanced("babble");

  const placements: VoicePlacement[] = [];
  const vocalMelodyNotes = mel.secondVerseNotes ?? mel.notes;
  const leadPool = babyFresh.length ? babyFresh : fresh;
  const {sing,keyShift} = singingLead(leadPool, vocalMelodyNotes, playOrder === "chronological");

  // 1. Intro (2小節)
  scheduleBandBar(ctx, bank, 0, ["C", "Am"], bpm, keyShift, band.groove, band, { mode: "intro", beatsPerBar: bpb });
  scheduleBandBar(ctx, bank, 1, ["F", "G"], bpm, keyShift, band.groove, band, { mode: "full", fill: true, beatsPerBar: bpb });
  const introStartBeat = pickupBeats > 0 ? bpb * 0.8 : bpb * 1.5;
  const introMaxBeats = Math.max(0.8, 2 * bpb - pickupBeats - introStartBeat - 0.15);
  placements.push({
    clip: pickLaugh(),
    tSec: b2s(introStartBeat),
    maxSec: b2s(Math.min(pickupBeats > 0 ? Math.max(1.2, bpb * 1.1) : 2.0, introMaxBeats)),
    gain: 1.05,
    pan: 0,
    kind: "laugh",
  });

  let curBar = 2;

  for (let rep = 0; rep < 2; rep++) {
    const verseNotes = rep === 1 && mel.secondVerseNotes ? mel.secondVerseNotes : mel.notes;
    const verseChords = rep === 1 && mel.secondVerseChordsPerHalfBar ? mel.secondVerseChordsPerHalfBar : mel.chordsPerHalfBar;
    const verseBars = Math.max(4, Math.floor(verseChords.length / 2));
    let cursor = curBar * bpb - pickupBeats;
    for (const [noteIndex, [pitch, durB]] of verseNotes.entries()) {
      if (pitch <= 0) {
        // The first two phrase-breaks are the hand-clap cues, not filler melody.
        if (durB >= 2 && mel.clapRestIndices?.includes(noteIndex)) {
          scheduleDrum(ctx, bank, "clap", b2s(cursor), 0.72);
          scheduleDrum(ctx, bank, "clap", b2s(cursor + 1), 0.69);
        }
        cursor += durB;
        continue;
      }
      const startS = Math.round(b2s(cursor) * ctx.sampleRate) / ctx.sampleRate;
      const slotSec = Math.round(b2s(cursor + durB) * ctx.sampleRate) / ctx.sampleRate - startS;
      if (rep === 0) {
        // 1番（前半）：伴奏コード帯域と被らない1オクターブ上(+12)・くっきり音量で童謡メロディを奏でる
        scheduleInstNote(ctx, bank, band.lead, pitch + keyShift + 12, startS, b2s(durB * 0.92), 0.56, 0, b2s(durB * 0.96));
      } else {
        // 2番（後半サビ）：赤ちゃんの声メロディが主役（kind: "melody_voice" → 右上ワイプ復活！）
        placements.push(sing(pitch, startS, slotSec));
        // 音程ガイドとして楽器をうっすら添える
        scheduleInstNote(ctx, bank, band.lead, pitch + keyShift + 12, startS, b2s(durB * 0.85), 0.10, 0, b2s(durB * 0.9));
      }
      cursor += durB;
    }
    for (let b = 0; b < verseBars; b++) {
      const cPair: [string, string] = [verseChords[b * 2] || "C", verseChords[b * 2 + 1] || "G"];
      scheduleBandBar(ctx, bank, curBar + b, cPair, bpm, keyShift, band.groove, band, {
        mode: rep === 1 ? "hook" : "full",
        crash: b === 0,
        fill: b % 4 === 3,
        beatsPerBar: bpb,
      });
      const bs = (curBar + b) * bpb;
      // 1番・2番とも2小節おきに合いの手の生声を拍の頭へ配置（4拍子は3拍目=2.0、3拍子はアウフタクトを避け2拍目=1.0）
      if (b % 2 === 1) {
        const isBabble = b % 4 === 1;
        const cueBeat = bpb >= 4 ? 2.0 : 1.0;
        const maxCueBeats = Math.max(0.75, bpb - cueBeat - (pickupBeats > 0 && bpb < 4 ? pickupBeats : 0) - 0.15);
        placements.push({
          clip: isBabble ? pickBabble() : pickLaugh(),
          tSec: b2s(bs + cueBeat),
          maxSec: b2s(Math.min(rep === 1 ? 1.35 : 1.6, maxCueBeats)),
          gain: rep === 1 ? 0.90 : 1.02,
          pan: rep === 1 ? (isBabble ? -0.35 : 0.35) : (isBabble ? -0.15 : 0.15),
          kind: isBabble ? "babble" : "laugh",
        });
      }
      // A short answer every other bar, leaving the following vocal fill clear.
      if (b % 2 === 0) {
        const chord = CHORD_VOICINGS[cPair[1]] || [60, 64, 67];
        const soft = band.groove === "lullaby" || band.groove === "musicbox";
        const syncopated = ["funk", "ska", "citypop", "four", "reggaeton"].includes(band.groove);
        const steps = soft ? [0, 0.5] : syncopated ? [0.25, 0.75] :
          band.groove === "swing" ? [0, 2 / 3] : [0, 0.25, 0.5];
        const instrument = band.id === "sparkle" ? "piano" : band.chord;
        steps.forEach((step, i) => {
          const degree = soft ? 2 - i : syncopated ? i * 2 : i;
          const tone = chord[degree] + keyShift + (syncopated ? 0 : 12);
          const duration = Math.min(1 - step, soft ? 0.48 : 0.23);
          scheduleInstNote(ctx, bank, instrument, tone, b2s(bs + bpb - 1 + step), b2s(duration),
            (rep ? 0.065 : 0.12) * (soft ? 0.65 : 1) * (1 - 0.1 * i),
            i % 2 ? 0.32 : -0.32, b2s(duration));
        });
      }
    }
    curBar += verseBars;

    // 間奏 (4小節)
    if (rep === 0) {
      const br = curBar * bpb;
      scheduleBandBar(ctx, bank, curBar, ["F", "F"], bpm, keyShift, band.groove, band, { mode: "stop_hit", beatsPerBar: bpb });
      scheduleBandBar(ctx, bank, curBar + 1, ["G", "G"], bpm, keyShift, band.groove, band, { mode: "stop_hit", beatsPerBar: bpb });
      scheduleBandBar(ctx, bank, curBar + 2, ["C", "F"], bpm, keyShift, band.groove, band, { mode: "hook", crash: true, beatsPerBar: bpb });
      scheduleBandBar(ctx, bank, curBar + 3, ["G", "G"], bpm, keyShift, band.groove, band, { mode: "hook", fill: true, beatsPerBar: bpb });
      placements.push({ clip: pickBabble(), tSec: b2s(br + 0.6), maxSec: b2s(bpb * 0.75), gain: 1.08, pan: -0.22, kind: "babble" });
      placements.push({ clip: pickLaugh(), tSec: b2s(br + bpb + 0.6), maxSec: b2s(bpb * 0.75), gain: 1.10, pan: 0.22, kind: "laugh" });
      placements.push({ clip: pickBabble(), tSec: b2s(br + bpb * 2 + 0.5), maxSec: b2s(bpb * 0.7), gain: 1.04, pan: -0.18, kind: "babble" });
      placements.push({
        clip: pickLaugh(),
        tSec: b2s(br + bpb * 3 + 0.2),
        maxSec: b2s(Math.max(0, bpb - pickupBeats - 0.3)),
        gain: 1.10,
        pan: 0.18,
        kind: "laugh",
      });
      curBar += 4;
    }
  }

  // Outro (2小節): 泣き声を避け、笑い声最優先（なければおしゃべり）でハッピーな余韻を残して締める！
  const longestFinaleClip = pickHappyFinaleClip(fresh.length ? fresh : clips, playOrder) || pickLaugh();
  scheduleBandBar(ctx, bank, curBar, ["F", "G"], bpm, keyShift, band.groove, band, { mode: "full", fill: true, beatsPerBar: bpb });
  scheduleBandBar(ctx, bank, curBar + 1, ["C", "C"], bpm, keyShift, band.groove, band, { mode: "stop_hit", beatsPerBar: bpb });
  placements.push({
    clip: longestFinaleClip,
    tSec: b2s((curBar + 1) * bpb + 0.4),
    maxSec: Math.max(2.6, longestFinaleClip.durationSec),
    gain: 1.14,
    pan: 0,
    kind: longestFinaleClip.category,
  });

  placements.sort((a,b) => a.tSec - b.tSec);
  const renderedBacking = await renderBacking(ctx);
  const {mixed, timeline} = mixBackingWithVoices(renderedBacking, placements, false);
  const usedIds = Array.from(new Set(timeline.map((e) => e.clipId)));

  const scopeTag = scope === "with_family" ? "家族" : "子ども";
  const orderTag = playOrder === "chronological" ? "・成長順" : "";
  return {
    id: `song_${Date.now().toString(36)}`,
    title: `${mel.name} / ${band.name}（${scopeTag}${orderTag}・BPM ${bpm}）`,
    mode: "melody",
    mvLayout,
    playOrder,
    videoFit,
    fastMode: opts.fastMode,
    bpm,
    durationSec: Number(mixed.duration.toFixed(2)),
    usedClipIds: usedIds,
    timeline,
    audioBuffer: mixed,
    wavUrl: encodeStereoWavUrl(mixed),
    mp4Url: null,
    createdAt,
  };
}

/** ベビーラップ（5スタイル × 6配置バランス × 9固定キャスト/厳選くり返し × 2〜3声重ね）をブラウザ内で完全生成 */
export async function composeBabyRapInBrowser(
  clips: VoiceClip[],
  pastSongs: ComposedSong[],
  opts: {
    styleId: string;
    patternId: string;
    mvLayout: MvLayout;
    voiceScope?: VoiceScope;
    voiceVariety?: VoiceVariety;
    playOrder?: PlayOrder;
    videoFit?: VideoFit;
    fastMode?: boolean;
    seed?: number;
  }
): Promise<ComposedSong> {
  const seed = opts.seed ?? Math.floor(100 + Math.random() * 9000);
  const rng = mulberry32(seed);
  const scope = opts.voiceScope || "baby_only";
  const variety = opts.voiceVariety || "many";
  const playOrder: PlayOrder = opts.playOrder || "random";
  filterByVoiceScope(clips, scope);

  const realStyles = RAP_STYLES.filter((s) => s.id !== "auto");
  const style = opts.styleId === "auto" ? realStyles[seed % realStyles.length] : realStyles.find((s) => s.id === opts.styleId) || realStyles[0];
  const realPatterns: { id: string; name: string }[] = RAP_PATTERNS.filter((p) => p.id !== "auto");
  const pat = opts.patternId === "auto"
    ? realPatterns[seed % realPatterns.length]
    : realPatterns.find((p) => p.id === opts.patternId) || realPatterns[0];

  const isOtomat = pat.id.startsWith("otomat_");
  // 音MADモードは賑やかなDAW伴奏MP3を使わず、ドラム＆ハイハットだけのビートを専用生成する
  const hasDawBacking = !isOtomat && Boolean(style.backingUrl);
  const bank = hasDawBacking
    ? null
    : await loadSampleBank(isOtomat ? [] : [style.bass, style.chord, style.brass, "piano"]);

  const bpm =
    pat.id === "otomat_hyper"
      ? 144
      : pat.id === "otomat_hiphop"
      ? 98
      : pat.id === "otomat_matsuri"
      ? 128
      : isOtomat
      ? 124
      : style.bpm;
  const keyShift = [-2, 0, 2, 3, 5][Math.floor(rng() * 5)];
  const b2s = (b: number) => (b * 60) / bpm;

  // 2×2 は4マスを4音源で1対1に埋める！1画面時は基本4音源（many時は12音源）
  const targetCast = opts.mvLayout === "grid_2x2" ? 4 : variety === "focused" ? 4 : 12;
  const rawFresh = selectBalancedClips(clips, scope, pastSongs, targetCast, seed);
  const fresh = playOrder === "chronological" ? [...rawFresh].sort(compareClipsChronologically) : rawFresh;
  const laughs = playOrder === "chronological" ? fresh.filter((c) => c.category === "laugh") : shuffleWithRng(fresh.filter((c) => c.category === "laugh"), rng);
  const babbles = playOrder === "chronological" ? fresh.filter((c) => c.category !== "laugh") : shuffleWithRng(fresh.filter((c) => c.category !== "laugh"), rng);
  const allShuf = scope === "with_family" || playOrder === "chronological" ? fresh : shuffleWithRng(fresh, rng);

  const usedSet = new Set<string>();
  const take = (pool: VoiceClip[]) => {
    for (const c of pool) {
      if (!usedSet.has(c.id)) {
        usedSet.add(c.id);
        return c;
      }
    }
    for (const c of allShuf) {
      if (!usedSet.has(c.id)) {
        usedSet.add(c.id);
        return c;
      }
    }
    return allShuf[Math.floor(rng() * allShuf.length)];
  };

  // 役割自動割り当て: 立ち上がりが鋭い短い2音を刻み役(c1=slot1, c2=slot2)、表情豊かな長い2音を決め声役(k1=slot0, k2=slot3)に！
  const slots: VoiceClip[] = [];
  if (allShuf.length >= 4 && playOrder !== "chronological") {
    const picked4 = [take(allShuf), take(allShuf), take(allShuf), take(allShuf)];
    const bySharp = [...picked4].sort((a, b) => measureAttackSharpness(b) - measureAttackSharpness(a));
    const chops = bySharp.slice(0, 2);
    const chopSet = new Set(chops.map((c) => c.id));
    const punches = picked4
      .filter((c) => !chopSet.has(c.id))
      .sort((a, b) => (b.category === "laugh" ? 0.5 : 0) + b.durationSec - ((a.category === "laugh" ? 0.5 : 0) + a.durationSec));
    slots.push(punches[0] || picked4[0]); // slot 0: k1 (主役決め声)
    slots.push(chops[0] || picked4[1]);   // slot 1: c1 (キレのある刻みA)
    slots.push(chops[1] || picked4[2]);   // slot 2: c2 (キレのある刻みB)
    slots.push(punches[1] || picked4[3]); // slot 3: k2 (相方決め声)
    while (slots.length < targetCast) slots.push(take(babbles));
  } else if (scope === "with_family" || playOrder === "chronological") {
    for (let i = 0; i < targetCast; i++) {
      slots.push(take(allShuf));
    }
  } else {
    slots.push(take(laughs));
    slots.push(take(allShuf));
    slots.push(take(allShuf));
    slots.push(take(laughs));
    while (slots.length < targetCast) slots.push(take(babbles));
  }

  // 4音源の役割をセクションごとに割り当て:
  // focused(4音源)時は固定の4音、many(最大12音源)時はセクションごとに新しい声へローテーションして多彩に！
  const sharpRankedIdx = slots
    .map((clip, idx) => ({ idx, sharp: measureAttackSharpness(clip) }))
    .sort((a, b) => b.sharp - a.sharp)
    .map((x) => x.idx);
  const chopPool = sharpRankedIdx.slice(0, Math.min(4, slots.length));
  const chopPoolSet = new Set(chopPool);
  const punchPool = slots.map((_, idx) => idx).filter((idx) => !chopPoolSet.has(idx));
  const getCastForSection = (secIdx: number): { k1: number; c1: number; c2: number; k2: number } => {
    if (slots.length <= 4) {
      return { k1: 0, c1: 1 % slots.length, c2: 2 % slots.length, k2: 3 % slots.length };
    }
    if (playOrder === "chronological") {
      const maxBase = Math.max(0, slots.length - 4);
      const base = Math.min(maxBase, Math.floor((secIdx / 7) * maxBase));
      return { c1: base, k1: base + 1, c2: base + 2, k2: base + 3 };
    }
    const c1 = chopPool[(secIdx * 2) % chopPool.length];
    const c2 = chopPool[(secIdx * 2 + 1) % chopPool.length];
    const pPool = punchPool.length >= 2 ? punchPool : slots.map((_, i) => i);
    const k1 = pPool[(secIdx * 2) % pPool.length];
    const k2 = pPool[(secIdx * 2 + 1) % pPool.length];
    return { k1, c1, c2, k2 };
  };

  const totalBars = isOtomat ? 28 : 18;
  const totalSec = b2s(totalBars * 4) + 2.6;
  const ctx = new OfflineAudioContext(2, Math.ceil(totalSec * 48000), 48000);
  if (typeof ctx.suspend === "function" && typeof ctx.resume === "function") deferredNotes.set(ctx, []);
  const chords = style.chords as unknown as [string, string][];

  const placements: VoicePlacement[] = [];
  const slotHitCounts = new Map<number, number>();
  const pushEv = (
    slotIdx: number,
    beat: number,
    maxB: number,
    pan: number,
    gain = 1.05,
    optsEv: {
      chop?: boolean;
      pitchSemis?: number;
      echo?: boolean;
      dubEcho?: boolean;
      reverse?: boolean;
      backingGain?: number;
      kind?: string;
    } = {}
  ) => {
    const maxSec =
      optsEv.kind === "otomat_hit" || optsEv.kind === "otomat_scratch"
        ? Math.min(0.18, b2s(maxB) * 0.85)
        : optsEv.chop
        ? Math.min(0.24, b2s(maxB))
        : b2s(maxB);
    const echoes = optsEv.dubEcho
      ? [
          // 付点8分（0.375拍）ピンポン・やまびこダブディレイ！
          { delaySec: b2s(0.375), gain: gain * 0.46, pan: -(pan || 0.42) },
          { delaySec: b2s(0.75), gain: gain * 0.28, pan: pan || 0.42 },
          { delaySec: b2s(1.125), gain: gain * 0.14, pan: -(pan || 0.42) },
        ]
      : optsEv.echo
      ? [
          { delaySec: b2s(0.5), gain: gain * 0.28, pan: -pan || 0.35 },
          { delaySec: b2s(1.0), gain: gain * 0.14, pan: pan || -0.35 },
        ]
      : undefined;
    const hitIndex = slotHitCounts.get(slotIdx) || 0;
    slotHitCounts.set(slotIdx, hitIndex + 1);
    placements.push({
      clip: slots[slotIdx],
      tSec: b2s(beat),
      maxSec,
      gain,
      pan,
      kind: optsEv.kind ?? `slot_${slotIdx}`,
      backingGain: optsEv.backingGain,
      slotIndex: slotIdx,
      hitIndex,
      pitchSemis: optsEv.pitchSemis,
      reverse: optsEv.reverse,
      echoes,
    });
  };

  // 16分音符の跳ね（タ・タ・タン！）: 自然な赤ちゃんの声に控えめなピッチ階段をつけてグルーヴを刻む
  const pushSynco3 = (
    slotIdx: number,
    startBeat: number,
    panStart = -0.34,
    pitchStep: [number, number, number] = [0, 0, 2]
  ) => {
    pushEv(slotIdx, startBeat + 0.0, 0.24, panStart, 1.04, { chop: true, pitchSemis: pitchStep[0] });
    pushEv(slotIdx, startBeat + 0.25, 0.42, -panStart, 1.06, { chop: true, pitchSemis: pitchStep[1] });
    pushEv(slotIdx, startBeat + 0.75, 0.48, 0, 1.12, { chop: true, pitchSemis: pitchStep[2] });
  };

  // この曲の「顔」となる2小節メインリフ（曲全体で同じリフを反復し、伴奏の抜き差し＆声の交代で展開をつける！）
  const playMainRiff2Bars = (
    startBar: number,
    barPairOffset: number,
    intensity: "verse" | "hook" | "break",
    secIdx: number
  ) => {
    const { k1, c1, c2, k2 } = getCastForSection(secIdx);
    const b0 = startBar * 4;
    const b1 = (startBar + 1) * 4;
    const useEcho = intensity === "hook" || intensity === "break";

    if (pat.id === "otomat_beat") {
      // 0. 超音ハメ・ビート刻み（音MAD風）:
      // 1小節目: キック役(c1)・スネア役(c2)による「ンッア・ンッンッア・ンッア・ンンッア♪」16分シンコペーション刻み！
      // 2小節目: 8分→16分加速連打ビルドアップ → BGM完全無音ブレイク → 決め声（オチ）ドーン！
      if (intensity === "break") {
        // ブレイク2小節: BGMを完全に抜いて（backingGain: 0.06）、子どもの声だけのアカペラ・ビートボックス加速ロール！
        const rollBeats: [number, number, number, number][] = [
          [0.0, c1, -0.38, 0], [0.5, c2, 0.38, 0], [1.0, c1, -0.38, 0], [1.5, c2, 0.38, 2],
          [2.0, c1, -0.38, 0], [2.25, c2, 0.38, 2], [2.5, c1, -0.38, 0], [2.75, c2, 0.38, 2],
          [3.0, c1, -0.42, 2], [3.25, c2, 0.42, 3], [3.5, c1, -0.42, 3], [3.75, c2, 0.42, 4],
        ];
        for (const [b, sIdx, pan, semi] of rollBeats) {
          pushEv(sIdx, b0 + b, 0.20, pan, 1.12, { chop: true, pitchSemis: semi, backingGain: 0.06, kind: "otomat_hit" });
        }
        // 2小節目はさらに細かい16分連打で頂点まで駆け上がり、3拍目でオチの決め声ドーン！
        for (const [idx, b] of [0.0, 0.25, 0.5, 0.75, 1.0, 1.25, 1.5, 1.75].entries()) {
          const sIdx = idx % 2 === 0 ? c1 : c2;
          pushEv(sIdx, b1 + b, 0.16, idx % 2 === 0 ? -0.44 : 0.44, 1.14 + idx * 0.01, {
            chop: true,
            pitchSemis: Math.min(5, Math.floor(idx / 2) + 1),
            backingGain: 0.05,
            kind: "otomat_hit",
          });
        }
        pushEv(k2, b1 + 2.0, 2.0, 0, 1.22, { echo: true, backingGain: 0.06, kind: "otomat_drop" });
        return;
      }

      // 通常・サビ: 1小節目「ンッア・ンッンッア・ンッア・ンンッア♪」ビート刻み
      const grooveHits: [number, number, number, number][] = [
        [0.0, c1, -0.36, 0],
        [0.5, c2, 0.36, 2],
        [0.75, c1, -0.36, 0],
        [1.25, c1, -0.36, 0],
        [1.5, c2, 0.36, 2],
        [2.0, c1, -0.36, 0],
        [2.5, c2, 0.36, 3],
        [2.75, c1, -0.36, 0],
        [3.0, c2, 0.36, 2],
        [3.25, c1, -0.36, 0],
        [3.5, c2, 0.36, 3],
      ];
      for (const [b, sIdx, pan, semi] of grooveHits) {
        pushEv(sIdx, b0 + b, 0.20, pan, 1.10, {
          chop: true,
          pitchSemis: semi,
          backingGain: intensity === "hook" ? 0.68 : 0.76,
          kind: "otomat_hit",
        });
      }

      // 2小節目: 前半2拍で16分加速連打 → 3拍目でBGM無音ブレイク＋オチの決め声ドーン！
      const buildHits: [number, number, number, number][] = [
        [0.0, c1, -0.38, 0],
        [0.5, c2, 0.38, 0],
        [1.0, c1, -0.40, 2],
        [1.25, c2, 0.40, 2],
        [1.5, c1, -0.42, 3],
        [1.75, c2, 0.42, 4],
      ];
      for (const [b, sIdx, pan, semi] of buildHits) {
        pushEv(sIdx, b1 + b, 0.18, pan, 1.12, {
          chop: true,
          pitchSemis: semi,
          backingGain: 0.42,
          kind: "otomat_hit",
        });
      }
      // 3拍目: BGMをスッと抜いて（backingGain: 0.08）、オチの決め声をドーン！
      const punchSlot = barPairOffset % 2 === 0 ? k1 : k2;
      pushEv(punchSlot, b1 + 2.0, 1.85, 0, 1.22, {
        echo: true,
        backingGain: 0.08,
        kind: "otomat_drop",
      });
    } else if (pat.id === "rapid_relay") {
      // 1. 高速リレー: 16分＆8分で4人が次々バトンを繋ぐ疾走リレー！
      pushEv(c1, b0 + 0.0, 0.22, -0.40, 1.04, { chop: true, pitchSemis: 0 });
      pushEv(c2, b0 + 0.25, 0.22, 0.40, 1.06, { chop: true, pitchSemis: 2 });
      pushEv(c1, b0 + 0.5, 0.22, -0.40, 1.06, { chop: true, pitchSemis: 3 });
      pushEv(c2, b0 + 0.75, 0.22, 0.40, 1.08, { chop: true, pitchSemis: 2 });
      pushEv(k1, b0 + 1.25, 1.1, -0.15, 1.10);
      pushEv(c1, b0 + 2.5, 0.22, -0.36, 1.06, { chop: true, pitchSemis: 0 });
      pushEv(c2, b0 + 2.75, 0.22, 0.36, 1.08, { chop: true, pitchSemis: 2 });
      pushEv(k2, b0 + 3.25, 0.9, 0.15, 1.12, { echo: useEcho });

      pushEv(c2, b1 + 0.0, 0.22, 0.40, 1.04, { chop: true, pitchSemis: 2 });
      pushEv(c1, b1 + 0.25, 0.22, -0.40, 1.06, { chop: true, pitchSemis: 3 });
      pushEv(c2, b1 + 0.5, 0.22, 0.40, 1.06, { chop: true, pitchSemis: 4 });
      pushEv(c1, b1 + 0.75, 0.22, -0.40, 1.08, { chop: true, pitchSemis: 2 });
      pushEv(k2, b1 + 1.5, 2.2, 0, 1.14, { echo: useEcho });
    } else if (pat.id === "staccato_groove") {
      // 2. 裏打ちグルーヴ: 1拍目を完全に抜いた「(ウン)タ・(ウン)タ・(ウン)タ・決め声！」オフビート！
      pushEv(c1, b0 + 0.5, 0.32, -0.38, 1.06, { chop: true, pitchSemis: 0 });
      pushEv(c2, b0 + 1.5, 0.32, 0.38, 1.08, { chop: true, pitchSemis: 2 });
      pushEv(c1, b0 + 2.5, 0.32, -0.38, 1.10, { chop: true, pitchSemis: 3 });
      pushEv(k1, b0 + 3.5, 1.4, 0.12, 1.12, { echo: useEcho });

      pushEv(c2, b1 + 0.5, 0.32, 0.38, 1.06, { chop: true, pitchSemis: 0 });
      pushEv(c1, b1 + 1.5, 0.32, -0.38, 1.08, { chop: true, pitchSemis: 2 });
      pushEv(k2, b1 + 2.5, 1.6, -0.12, 1.14, { echo: useEcho });
    } else if (pat.id === "choir_layer") {
      // 3. ワイワイ合唱: 2〜3声が同時にステレオで重なり合って弾けるパーティー合唱！
      pushEv(c1, b0 + 0.0, 0.42, -0.42, 0.98, { chop: true, pitchSemis: 0 });
      pushEv(c2, b0 + 0.0, 0.42, 0.42, 0.98, { chop: true, pitchSemis: 3 });
      pushEv(k1, b0 + 1.0, 1.4, -0.24, 1.08, { echo: useEcho });
      pushEv(k2, b0 + 1.5, 1.4, 0.24, 1.04);
      pushEv(c1, b0 + 3.0, 0.35, -0.38, 1.02, { chop: true, pitchSemis: 2 });
      pushEv(c2, b0 + 3.0, 0.35, 0.38, 1.02, { chop: true, pitchSemis: 4 });

      pushEv(k1, b1 + 0.0, 1.5, -0.28, 1.06);
      pushEv(k2, b1 + 0.0, 1.5, 0.28, 1.06);
      pushEv(c1, b1 + 2.0, 0.38, -0.40, 1.00, { chop: true, pitchSemis: 0 });
      pushEv(c2, b1 + 2.5, 0.38, 0.40, 1.04, { chop: true, pitchSemis: 2 });
      pushEv(k1, b1 + 3.0, 1.2, 0, 1.12, { echo: useEcho });
    } else if (pat.id === "stop_and_go") {
      // 4. ブレイク掛け合い: 1小節目は8分4連で攻め、2小節目は「間」を空けて3拍目にドーン！
      pushEv(c1, b0 + 0.0, 0.30, -0.36, 1.06, { chop: true, pitchSemis: 0 });
      pushEv(c1, b0 + 0.5, 0.30, -0.36, 1.08, { chop: true, pitchSemis: 0 });
      pushEv(c2, b0 + 1.0, 0.30, 0.36, 1.08, { chop: true, pitchSemis: 2 });
      pushEv(c2, b0 + 1.5, 0.30, 0.36, 1.10, { chop: true, pitchSemis: 3 });
      pushEv(k1, b0 + 2.0, 1.6, 0, 1.14, { echo: useEcho });

      // 2小節目は前半2拍をスッと空けて緩急をつけ、3拍目から決め声ドーン！
      pushEv(c2, b1 + 2.0, 0.25, -0.35, 1.06, { chop: true, pitchSemis: 2 });
      pushEv(k2, b1 + 2.5, 1.8, 0, 1.16, { echo: true });
    } else if (pat.id === "build_drop") {
      // 5. サビ爆発: 1小節目はゆったり2拍ごとで溜め、2小節目に8分→16分へ一気に加速連打して爆発！
      pushEv(k1, b0 + 0.0, 1.6, -0.20, 1.08);
      pushEv(k2, b0 + 2.0, 1.6, 0.20, 1.08);
      for (const [idx, b] of [0.0, 0.5, 1.0, 1.5, 2.0, 2.25, 2.5, 2.75].entries()) {
        const sIdx = idx % 2 === 0 ? c1 : c2;
        pushEv(sIdx, b1 + b, b >= 2.0 ? 0.20 : 0.32, idx % 2 === 0 ? -0.36 : 0.36, 1.04 + idx * 0.015, {
          chop: true,
          pitchSemis: idx >= 6 ? 4 : idx >= 4 ? 2 : 0,
        });
      }
      pushEv(k1, b1 + 3.0, 1.4, 0, 1.18, { echo: true });
    } else {
      // 6. classic_chop（王道DJ刻み）: 王道の跳ね3連「タ・タ・タン！→ 決め声！」
      pushSynco3(c1, b0 + 0.0, -0.36, [0, 0, 2]);
      pushEv(k1, b0 + 1.5, 2.1, 0.12, 1.12, { echo: useEcho });

      pushSynco3(c2, b1 + 0.0, 0.36, [0, 2, 3]);
      pushEv(k2, b1 + 1.5, 2.1, -0.12, 1.12, { echo: useEcho });
    }
  };

  if (isOtomat && bank) {
    // --- 超音ハメ・ビート刻み（音MAD風・約52秒ノンストップ構成）専用アレンジ ---
    // 前半は第1陣(leadA, subA)で「声＝楽器」の中毒性を固定し、
    // 後半は別動画の新場面・第2陣(leadB, subB)へバトンタッチ → ラスサビはオールスター合流で最後までダレさせない！
    const leadA = slots.length > 1 ? 1 : 0;
    const subA = slots.length > 2 ? 2 : leadA;
    const punchA = 0;

    // 後半用: 第1陣とは別の動画(videoId)を優先して、新鮮な別場面クリップを選出！
    const usedFirstVids = new Set([slots[leadA]?.videoId, slots[subA]?.videoId, slots[punchA]?.videoId]);
    const distinctIdx = slots
      .map((c, idx) => ({ idx, c, sharp: measureAttackSharpness(c), isNewVid: !usedFirstVids.has(c.videoId) }))
      .filter((x) => x.idx !== leadA && x.idx !== subA && x.idx !== punchA)
      .sort((a, b) => Number(b.isNewVid) - Number(a.isNewVid) || b.sharp - a.sharp)
      .map((x) => x.idx);
    const leadB = distinctIdx[0] ?? (slots.length > 3 ? 3 : leadA);
    const subB = distinctIdx[1] ?? (slots.length > 4 ? 4 : subA);
    const punchB = distinctIdx[2] ?? (subB !== leadB ? subB : punchA);

    const pushOtomatHit = (
      slotIdx: number,
      beat: number,
      maxB: number,
      pan: number,
      pitchSemis: number,
      gain = 1.16,
      fx?: { reverse?: boolean; dubEcho?: boolean }
    ) => {
      // リズムメインのため、赤ちゃんの元の声質を保つよう音程変化は -1〜+4 半音の自然な抑揚に厳格制限！
      const safeSemis = Math.max(-1, Math.min(4, pitchSemis));
      const useDub = fx?.dubEcho ?? (pat.id === "otomat_hyper" && (beat % 2 === 1.5 || beat % 4 === 3.5));
      pushEv(slotIdx, beat, maxB, pan, gain, {
        chop: true,
        pitchSemis: safeSemis,
        reverse: fx?.reverse,
        dubEcho: useDub,
        backingGain: 0.72,
        kind: fx?.reverse ? "otomat_scratch" : "otomat_hit",
      });
    };

    // 「お・お・お・お・おぎゃーー！」の「おぎゃーー！」側：同じ声を途中で切らず4分〜2分音符でしっかり聞かせる長フレーズ
    const pushOtomatPhrase = (
      slotIdx: number,
      beat: number,
      maxB: number,
      pan = 0,
      pitchSemis = 0,
      gain = 1.22,
      fx?: { dubEcho?: boolean; echo?: boolean }
    ) => {
      const safeSemis = Math.max(0, Math.min(2, pitchSemis));
      pushEv(slotIdx, beat, maxB, pan, gain, {
        chop: false,
        pitchSemis: safeSemis,
        dubEcho: fx?.dubEcho,
        echo: fx?.echo,
        backingGain: 0.66,
        kind: "otomat_phrase",
      });
    };

    const pushOtomatDrop = (slotIdx: number, beat: number, maxB: number, gain = 1.24) => {
      pushEv(slotIdx, beat, maxB, 0, gain, {
        echo: true,
        backingGain: 0.08,
        kind: "otomat_drop",
      });
    };

    // 冒頭・場面転換の「普通の可愛い動画・原音フレーズ」用（エコーなし・音程そのまま・映像も反転ズームなし）
    const pushOtomatIntro = (slotIdx: number, beat: number, maxB: number, gain = 1.16) => {
      pushEv(slotIdx, beat, maxB, 0, gain, {
        chop: false,
        pitchSemis: 0,
        backingGain: 0.05,
        kind: "otomat_intro",
      });
    };

    // 音MAD専用ドラムエンジン（ベース・和音なし・4ジャンルそれぞれ一貫したグルーヴのままハイハット＆シンバルで自然に盛り上げる）
    const scheduleDrumBar = (
      barIdx: number,
      mode: "kick_clap" | "hihat_groove" | "transition_hat" | "drive_4" | "buildup_1" | "buildup_2" | "final_drop" | "stop_hit"
    ) => {
      const bs = barIdx * 4;
      if (mode === "stop_hit") {
        scheduleDrum(ctx, bank, "kick", b2s(bs), 0.94);
        scheduleDrum(ctx, bank, "crash", b2s(bs), 0.64);
        return;
      }
      if (mode === "buildup_1") {
        for (const b of [0, 0.5, 1, 1.5, 2, 2.5, 3, 3.5]) {
          scheduleDrum(ctx, bank, "kick", b2s(bs + b), 0.80);
        }
        for (const b of [2, 2.5, 3, 3.25, 3.5, 3.75]) {
          scheduleDrum(ctx, bank, "snare", b2s(bs + b), 0.56 + b * 0.05);
        }
        return;
      }
      if (mode === "buildup_2") {
        for (const [idx, b] of [0, 0.25, 0.5, 0.75, 1.0, 1.25, 1.5, 1.75].entries()) {
          scheduleDrum(ctx, bank, "snare", b2s(bs + b), 0.60 + idx * 0.04);
          if (idx % 2 === 0) scheduleDrum(ctx, bank, "kick", b2s(bs + b), 0.78);
        }
        return;
      }

      if (pat.id === "otomat_hiphop") {
        // ズッシリ・ヒップホップ（BPM 98）: 太い808キック＋ピッチ下げ＆ローパスの重厚ブーンバップ！
        const lofiSnare: DrumFx = { rate: 0.72, filterType: "lowpass", filterFreq: 2000 };
        const lofiKick: DrumFx = { rate: 0.74, filterType: "lowpass", filterFreq: 1300 };
        const kicks = mode === "transition_hat" ? [0, 2.5] : [0, 1.5, 2.5];
        for (const b of kicks) {
          scheduleDrum(ctx, bank, "kick", b2s(bs + b), b === 0 ? 0.84 : 0.72, undefined, lofiKick);
          scheduleSynthPerc(ctx, "808_sub", b2s(bs + b), b === 0 ? 0.96 : 0.78);
        }
        if (mode === "transition_hat") {
          for (const b of [1, 3]) scheduleDrum(ctx, bank, "rim", b2s(bs + b), 0.70, undefined, lofiSnare);
          for (let st = 0; st < 8; st++) scheduleDrum(ctx, bank, "shaker", b2s(bs + st * 0.5), st % 2 === 0 ? 0.24 : 0.14, undefined, lofiSnare);
          return;
        }
        for (const b of [1, 3]) {
          scheduleDrum(ctx, bank, "snare", b2s(bs + b), 0.94, undefined, lofiSnare);
          scheduleDrum(ctx, bank, "clap", b2s(bs + b), 0.55, undefined, lofiSnare);
        }
        if (mode === "hihat_groove" || mode === "drive_4" || mode === "final_drop") {
          for (let st = 0; st < 8; st++) {
            scheduleDrum(ctx, bank, "shaker", b2s(bs + st * 0.5), st % 2 === 0 ? 0.28 : 0.18, undefined, { rate: 0.82, filterType: "lowpass", filterFreq: 3200 });
          }
          // トラップ風チキチキ・ハイハット連打（2.75拍〜）
          for (const b of [2.75, 3.25, 3.5, 3.75]) {
            scheduleDrum(ctx, bank, "hh_open", b2s(bs + b), 0.34, b2s(0.11), { rate: 1.18 });
          }
        }
        if (mode === "final_drop") {
          for (const b of [0.5, 1.5, 2.5]) scheduleDrum(ctx, bank, "hh_open", b2s(bs + b), 0.36, b2s(0.20), { rate: 0.88 });
          for (const b of [0, 1, 2, 3]) scheduleDrum(ctx, bank, "ride", b2s(bs + b), 0.30, undefined, lofiSnare);
        }
        return;
      }

      if (pat.id === "otomat_matsuri") {
        // お祭り・手拍子ビート（BPM 128）: 胴鳴り和太鼓「ドーン！」＋拍子木「カッ！」＋当たり鉦「チン・チキチン！」を前面に！
        const taikoFx: DrumFx = { rate: 0.64, filterType: "lowpass", filterFreq: 950 };
        const hyoshigiFx: DrumFx = { rate: 1.65, filterType: "bandpass", filterFreq: 2400, filterQ: 2.0 };
        const kicks = mode === "transition_hat" ? [0, 2] : [0, 0.5, 2, 2.5];
        for (const b of kicks) {
          scheduleDrum(ctx, bank, "kick", b2s(bs + b), b % 2 === 0 ? 0.62 : 0.44, undefined, taikoFx);
          scheduleSynthPerc(ctx, "taiko", b2s(bs + b), b % 2 === 0 ? 0.96 : 0.72);
        }
        if (mode === "transition_hat") {
          for (const b of [1, 1.5, 3]) scheduleDrum(ctx, bank, "rim", b2s(bs + b), 0.88, undefined, hyoshigiFx);
          for (const b of [0.5, 2.5]) scheduleSynthPerc(ctx, "kane", b2s(bs + b), 0.52);
          return;
        }
        // 「パパ・パン！」拍子木＋手拍子
        for (const b of [1, 1.5, 3]) {
          scheduleDrum(ctx, bank, "rim", b2s(bs + b), b === 3 ? 0.98 : 0.86, undefined, hyoshigiFx);
          scheduleDrum(ctx, bank, "clap", b2s(bs + b), b === 3 ? 0.78 : 0.62, undefined, { rate: 1.15 });
        }
        // 当たり鉦（かね）「チン・チキ・チン！」をしっかり鳴らす
        for (const b of [0.5, 2.5, 3.5]) {
          scheduleSynthPerc(ctx, "kane", b2s(bs + b), 0.62);
        }
        if (mode === "hihat_groove" || mode === "drive_4" || mode === "final_drop") {
          for (const b of [1.75, 3.25]) scheduleSynthPerc(ctx, "kane", b2s(bs + b), 0.54);
          scheduleDrum(ctx, bank, "rim", b2s(bs + 3.5), 0.86, undefined, hyoshigiFx);
        }
        if (mode === "final_drop") {
          for (const b of [0.5, 1.5, 2.5, 3.5]) scheduleSynthPerc(ctx, "kane", b2s(bs + b), 0.68);
          for (const b of [0, 1, 2, 3]) scheduleDrum(ctx, bank, "ride", b2s(bs + b), 0.30, undefined, { rate: 1.22 });
        }
        return;
      }

      if (pat.id === "otomat_hyper") {
        // ハイスピード音ゲー風（BPM 144）: 8bitチップキック＆ピコピコ電子スナップを前面に出した超高速ゲームサウンド！
        const hyperKick: DrumFx = { rate: 1.32 };
        const hyperSnare: DrumFx = { rate: 1.38, filterType: "highpass", filterFreq: 420 };
        for (const b of [0, 1, 2, 3]) {
          scheduleDrum(ctx, bank, "kick", b2s(bs + b), mode === "transition_hat" ? 0.52 : 0.62, undefined, hyperKick);
          scheduleSynthPerc(ctx, "chip_kick", b2s(bs + b), mode === "transition_hat" ? 0.72 : 0.90);
        }
        if (mode === "transition_hat") {
          for (const b of [1, 3]) scheduleSynthPerc(ctx, "chip_snap", b2s(bs + b), 0.64);
          for (let st = 0; st < 8; st++) scheduleSynthPerc(ctx, "chip_snap", b2s(bs + st * 0.5), st % 2 === 1 ? 0.44 : 0.24);
          return;
        }
        for (const b of [1, 3]) {
          scheduleDrum(ctx, bank, "clap", b2s(bs + b), 0.64, undefined, hyperSnare);
          scheduleSynthPerc(ctx, "chip_snap", b2s(bs + b), 0.68);
        }
        if (mode === "hihat_groove" || mode === "drive_4" || mode === "final_drop") {
          for (const b of [0.5, 1.5, 2.5, 3.5]) {
            scheduleDrum(ctx, bank, "hh_open", b2s(bs + b), 0.34, b2s(0.16), { rate: 1.40 });
            scheduleSynthPerc(ctx, "chip_snap", b2s(bs + b), 0.52);
          }
          for (let st = 0; st < 16; st++) {
            scheduleDrum(ctx, bank, "shaker", b2s(bs + st * 0.25), st % 2 === 0 ? 0.20 : 0.12, undefined, { rate: 1.40 });
          }
        }
        if (mode === "final_drop") {
          for (const b of [0, 0.5, 1, 1.5, 2, 2.5, 3, 3.5]) scheduleDrum(ctx, bank, "ride", b2s(bs + b), 0.30, undefined, { rate: 1.28 });
          scheduleSynthPerc(ctx, "chip_snap", b2s(bs + 3.5), 0.68);
          scheduleSynthPerc(ctx, "chip_snap", b2s(bs + 3.75), 0.74);
        }
        return;
      }

      // otomat_beat（クラブ4つ打ち・BPM 124）: 王道4つ打ち＋ハイハット＆シンバルのレイヤー進化
      if (mode === "kick_clap") {
        for (const b of [0, 1, 2, 3]) scheduleDrum(ctx, bank, "kick", b2s(bs + b), 0.90);
        for (const b of [1, 3]) scheduleDrum(ctx, bank, "clap", b2s(bs + b), 0.72);
        return;
      }
      if (mode === "hihat_groove") {
        for (const b of [0, 1, 2, 3]) scheduleDrum(ctx, bank, "kick", b2s(bs + b), 0.94);
        for (const b of [1, 3]) {
          scheduleDrum(ctx, bank, "clap", b2s(bs + b), 0.76);
          scheduleDrum(ctx, bank, "snare", b2s(bs + b), 0.54);
        }
        for (const b of [0.5, 1.5, 2.5, 3.5]) {
          scheduleDrum(ctx, bank, "hh_open", b2s(bs + b), 0.40, b2s(0.28));
        }
        return;
      }
      if (mode === "transition_hat") {
        for (const b of [0, 1, 2, 3]) scheduleDrum(ctx, bank, "kick", b2s(bs + b), 0.78);
        for (const b of [1, 3]) scheduleDrum(ctx, bank, "rim", b2s(bs + b), 0.56);
        for (let st = 0; st < 8; st++) {
          scheduleDrum(ctx, bank, "shaker", b2s(bs + st * 0.5), st % 2 === 1 ? 0.28 : 0.16);
        }
        return;
      }
      if (mode === "drive_4") {
        for (const b of [0, 1, 2, 3]) scheduleDrum(ctx, bank, "kick", b2s(bs + b), 0.92);
        for (const b of [1, 3]) scheduleDrum(ctx, bank, "clap", b2s(bs + b), 0.74);
        for (const b of [0.5, 1.5, 2.5, 3.5]) {
          scheduleDrum(ctx, bank, "hh_open", b2s(bs + b), 0.34, b2s(0.24));
        }
        for (let st = 0; st < 8; st++) {
          scheduleDrum(ctx, bank, "shaker", b2s(bs + st * 0.5), st % 2 === 0 ? 0.24 : 0.16);
        }
        return;
      }
      // "final_drop"
      for (const b of [0, 1, 2, 3]) scheduleDrum(ctx, bank, "kick", b2s(bs + b), 0.96);
      for (const b of [1, 3]) {
        scheduleDrum(ctx, bank, "clap", b2s(bs + b), 0.78);
        scheduleDrum(ctx, bank, "snare", b2s(bs + b), 0.62);
      }
      for (const b of [0.5, 1.5, 2.5, 3.5]) {
        scheduleDrum(ctx, bank, "hh_open", b2s(bs + b), 0.42, b2s(0.28));
      }
      for (const b of [0, 0.5, 1, 1.5, 2, 2.5, 3, 3.5]) {
        scheduleDrum(ctx, bank, "ride", b2s(bs + b), b % 1 === 0 ? 0.34 : 0.22);
      }
      for (let st = 0; st < 16; st++) {
        scheduleDrum(ctx, bank, "shaker", b2s(bs + st * 0.25), st % 2 === 0 ? 0.20 : 0.12);
      }
    };

    // 1小節の声リズム（短16分チョップ＋長4分/2分フレーズ解放＋休符の「間」＋別音掛け合いを組み合わせた緩急パターン！）
    type OtomatNote = {
      b: number;
      slot: number;
      pan: number;
      semi: number;
      dur: number;
      long?: boolean;
      reverse?: boolean;
      dubEcho?: boolean;
    };
    const emitNotes = (baseBeat: number, notes: OtomatNote[], hitGain = 1.16, phraseGain = 1.22) => {
      for (const n of notes) {
        if (n.long) {
          pushOtomatPhrase(n.slot, baseBeat + n.b, n.dur, n.pan, n.semi, phraseGain, {
            // 長尺フレーズへの4重ダブエコーは音重なり・歪みの原因になるため短めのフレーズのみ許可
            dubEcho: n.dubEcho && n.dur <= 0.55,
          });
        } else {
          pushOtomatHit(n.slot, baseBeat + n.b, n.dur, n.pan, n.semi, hitGain, {
            reverse: n.reverse,
            dubEcho: n.dubEcho,
          });
        }
      }
    };

    const playBeatboxBar = (barIdx: number, liftSemis = 0, aSlot = leadA, bSlot = subA, variant?: number) => {
      const bs = barIdx * 4;
      const lift = Math.min(1, liftSemis);
      const v = variant ?? (barIdx % 4);
      const isHip = pat.id === "otomat_hiphop";
      const isHyper = pat.id === "otomat_hyper";
      const isMatsuri = pat.id === "otomat_matsuri";

      let notes: OtomatNote[];
      if (v === 0) {
        // 型A「ダダダダ・おぎゃーー！」: 16分×4連打の直後に同じ声を4分〜2分で最後まで解放！
        notes = isHip
          ? [
              { b: 0.0, slot: aSlot, pan: -0.32, semi: 0, dur: 0.22 },
              { b: 0.25, slot: aSlot, pan: 0.28, semi: 0, dur: 0.22 },
              { b: 0.5, slot: aSlot, pan: -0.32, semi: 1 + lift, dur: 0.22 },
              { b: 0.75, slot: aSlot, pan: 0.28, semi: 0, dur: 0.22 },
              { b: 1.0, slot: aSlot, pan: 0, semi: 0, dur: 1.45, long: true },
              { b: 2.75, slot: bSlot, pan: 0.34, semi: 1 + lift, dur: 0.22 },
              { b: 3.0, slot: bSlot, pan: 0, semi: 0, dur: 0.95, long: true },
            ]
          : isMatsuri
          ? [
              // お祭り: 「ソレ・ソレ！（短×2）＋わっしょーい！（長）」
              { b: 0.0, slot: aSlot, pan: -0.34, semi: 0, dur: 0.22 },
              { b: 0.25, slot: aSlot, pan: 0.34, semi: 1 + lift, dur: 0.22 },
              { b: 0.5, slot: aSlot, pan: 0, semi: 0, dur: 1.25, long: true },
              { b: 2.0, slot: bSlot, pan: 0.34, semi: 2 + lift, dur: 0.22 },
              { b: 2.25, slot: bSlot, pan: -0.34, semi: 2 + lift, dur: 0.22 },
              { b: 2.5, slot: bSlot, pan: 0.34, semi: 1 + lift, dur: 0.22 },
              { b: 3.0, slot: aSlot, pan: 0, semi: 0, dur: 0.95, long: true },
            ]
          : [
              { b: 0.0, slot: aSlot, pan: -0.36, semi: 0, dur: 0.20 },
              { b: 0.25, slot: aSlot, pan: 0.36, semi: 0, dur: 0.20 },
              { b: 0.5, slot: aSlot, pan: -0.36, semi: 1 + lift, dur: 0.20 },
              { b: 0.75, slot: aSlot, pan: 0.36, semi: 2 + lift, dur: 0.20 },
              { b: 1.0, slot: aSlot, pan: 0, semi: 0, dur: 1.35, long: true, dubEcho: isHyper },
              { b: 2.5, slot: bSlot, pan: -0.34, semi: 1 + lift, dur: 0.20 },
              { b: 2.75, slot: bSlot, pan: 0.34, semi: 2 + lift, dur: 0.20 },
              { b: 3.0, slot: bSlot, pan: 0, semi: 0, dur: 0.95, long: true },
            ];
      } else if (v === 1) {
        // 型D「ダッタタ・ダタタ・ダァー！」: 声自身が付点・16分・4分の緩急でリズムを歌う！
        notes = [
          { b: 0.0, slot: aSlot, pan: 0, semi: 0, dur: 0.70, long: true },
          { b: 0.75, slot: aSlot, pan: -0.34, semi: 1 + lift, dur: 0.20 },
          { b: 1.0, slot: bSlot, pan: 0.34, semi: 2 + lift, dur: 0.22 },
          { b: 1.5, slot: aSlot, pan: -0.34, semi: 0, dur: 0.45, long: true },
          { b: 2.0, slot: aSlot, pan: -0.36, semi: 1 + lift, dur: 0.20 },
          { b: 2.25, slot: bSlot, pan: 0.36, semi: 2 + lift, dur: 0.20 },
          { b: 2.5, slot: aSlot, pan: 0, semi: 0, dur: 1.35, long: true, dubEcho: isHyper },
        ];
      } else if (v === 2) {
        // 型B「ダダダダ・（ッ休符）・おぎゃーー！」: 刻みの直後に一瞬の休符の「間」を置いてから解放！
        notes = [
          { b: 0.0, slot: aSlot, pan: -0.36, semi: 0, dur: 0.20 },
          { b: 0.25, slot: aSlot, pan: 0.36, semi: 1 + lift, dur: 0.20 },
          { b: 0.5, slot: aSlot, pan: -0.36, semi: 2 + lift, dur: 0.20 },
          // 0.75〜1.5 は休符の「間」！
          { b: 1.5, slot: aSlot, pan: 0, semi: 0, dur: 1.35, long: true },
          { b: 3.0, slot: bSlot, pan: -0.34, semi: 1 + lift, dur: 0.20, reverse: isHip },
          { b: 3.25, slot: bSlot, pan: 0.34, semi: 2 + lift, dur: 0.20, reverse: isHip },
          { b: 3.5, slot: aSlot, pan: 0, semi: 0, dur: 0.48, long: true, dubEcho: isHyper },
        ];
      } else {
        // 型C「ダダダダ・他の音・おぎゃーー！」: 主役を短く刻み→別の声を差し込み→主役を最後までドーンと解放！
        notes = [
          { b: 0.0, slot: aSlot, pan: -0.36, semi: 0, dur: 0.20 },
          { b: 0.25, slot: aSlot, pan: 0.36, semi: 0, dur: 0.20 },
          { b: 0.5, slot: aSlot, pan: -0.36, semi: 1 + lift, dur: 0.20 },
          { b: 0.75, slot: aSlot, pan: 0.36, semi: 1 + lift, dur: 0.20 },
          { b: 1.0, slot: bSlot, pan: 0.36, semi: 2 + lift, dur: 0.42, long: true },
          { b: 1.5, slot: bSlot, pan: -0.36, semi: 2 + lift, dur: 0.22, reverse: isHip },
          { b: 2.0, slot: aSlot, pan: 0, semi: 0, dur: 1.80, long: true, dubEcho: isHyper },
        ];
      }
      emitNotes(bs, notes, 1.16, 1.24);
    };

    // ドロップ用A: 16分刻みと4分/2分フルフレーズ解放を大胆に対比させる2小節フック！
    const playPentatonicHook2Bars = (
      startBar: number,
      punchSlot: number,
      transpose = 0,
      aSlot = leadA,
      bSlot = subA
    ) => {
      const b0 = startBar * 4;
      const b1 = (startBar + 1) * 4;
      const lift = Math.min(1, transpose);
      const isHip = pat.id === "otomat_hiphop";
      const isHyper = pat.id === "otomat_hyper";
      const isMatsuri = pat.id === "otomat_matsuri";

      const hookBar1: OtomatNote[] = isHyper
        ? [
            // やまびこダブ: 超高速16分ピンポン×4 → 長フレーズ解放＋やまびこダブ！
            { b: 0.0, slot: aSlot, pan: -0.40, semi: 0 + lift, dur: 0.18 },
            { b: 0.25, slot: bSlot, pan: 0.40, semi: 2 + lift, dur: 0.18 },
            { b: 0.5, slot: aSlot, pan: -0.40, semi: 0 + lift, dur: 0.18 },
            { b: 0.75, slot: bSlot, pan: 0.40, semi: 3 + lift, dur: 0.18 },
            { b: 1.0, slot: aSlot, pan: 0, semi: 0, dur: 1.35, long: true, dubEcho: true },
            { b: 2.5, slot: bSlot, pan: -0.40, semi: 2 + lift, dur: 0.18 },
            { b: 2.75, slot: aSlot, pan: 0.40, semi: 3 + lift, dur: 0.18 },
            { b: 3.0, slot: bSlot, pan: 0, semi: 0, dur: 0.95, long: true, dubEcho: true },
          ]
        : isHip
        ? [
            // ヒップホップ: 4分でゆったり語ってから、16分で跳ねて解放！
            { b: 0.0, slot: aSlot, pan: 0, semi: 0, dur: 1.15, long: true },
            { b: 1.25, slot: bSlot, pan: 0.34, semi: 2 + lift, dur: 0.22 },
            { b: 1.5, slot: bSlot, pan: -0.34, semi: 2 + lift, dur: 0.22 },
            { b: 2.0, slot: aSlot, pan: -0.32, semi: 0 + lift, dur: 0.22 },
            { b: 2.25, slot: aSlot, pan: 0.32, semi: 1 + lift, dur: 0.22 },
            { b: 2.5, slot: aSlot, pan: 0, semi: 0, dur: 1.40, long: true },
          ]
        : isMatsuri
        ? [
            // お祭り: 「ド・ド・ドーン！」「ソ・レ・わっしょい！」の緩急！
            { b: 0.0, slot: aSlot, pan: -0.34, semi: 0 + lift, dur: 0.22 },
            { b: 0.25, slot: aSlot, pan: 0.34, semi: 2 + lift, dur: 0.22 },
            { b: 0.5, slot: aSlot, pan: 0, semi: 0, dur: 1.25, long: true },
            { b: 2.0, slot: bSlot, pan: 0.36, semi: 2 + lift, dur: 0.22 },
            { b: 2.5, slot: aSlot, pan: -0.36, semi: 3 + lift, dur: 0.22 },
            { b: 3.0, slot: bSlot, pan: 0, semi: 0, dur: 0.95, long: true },
          ]
        : [
            // クラブ4つ打ち: 「ダ・ダ・ダ・ダ・おぎゃーー！」＋「ダッタタ・ダァー！」
            { b: 0.0, slot: aSlot, pan: -0.34, semi: 0 + lift, dur: 0.20 },
            { b: 0.25, slot: aSlot, pan: 0.34, semi: 0 + lift, dur: 0.20 },
            { b: 0.5, slot: aSlot, pan: -0.34, semi: 2 + lift, dur: 0.20 },
            { b: 0.75, slot: aSlot, pan: 0.34, semi: 2 + lift, dur: 0.20 },
            { b: 1.0, slot: aSlot, pan: 0, semi: 0, dur: 1.30, long: true },
            { b: 2.5, slot: bSlot, pan: -0.34, semi: 2 + lift, dur: 0.20 },
            { b: 2.75, slot: aSlot, pan: 0.34, semi: 0 + lift, dur: 0.20 },
            { b: 3.0, slot: bSlot, pan: 0, semi: 0, dur: 0.95, long: true },
          ];
      emitNotes(b0, hookBar1, 1.18, 1.24);

      const hookBar2: OtomatNote[] = isHip
        ? [
            { b: 0.0, slot: aSlot, pan: -0.32, semi: 0 + lift, dur: 0.22 },
            { b: 0.25, slot: aSlot, pan: 0.32, semi: 2 + lift, dur: 0.22 },
            // 0.5〜1.0 休符のタメ → 1.0 で長フレーズ
            { b: 1.0, slot: bSlot, pan: 0, semi: 0, dur: 1.15, long: true },
            { b: 2.25, slot: aSlot, pan: -0.36, semi: 2 + lift, dur: 0.22, reverse: true },
            { b: 2.5, slot: bSlot, pan: 0.36, semi: 0 + lift, dur: 0.22, reverse: true },
          ]
        : [
            // 「ダッタタ・他の音・（タメ）→決め声オチ！」
            { b: 0.0, slot: aSlot, pan: 0, semi: 0, dur: 0.70, long: true },
            { b: 0.75, slot: bSlot, pan: 0.34, semi: 2 + lift, dur: 0.20 },
            { b: 1.0, slot: aSlot, pan: -0.34, semi: 3 + lift, dur: 0.20 },
            { b: 1.25, slot: bSlot, pan: 0.34, semi: 2 + lift, dur: 0.20 },
            { b: 1.5, slot: aSlot, pan: 0, semi: 0, dur: 0.85, long: true, dubEcho: isHyper },
            { b: 2.5, slot: bSlot, pan: 0.38, semi: 2 + lift, dur: 0.20, dubEcho: isHyper },
            { b: 2.75, slot: aSlot, pan: -0.38, semi: 0 + lift, dur: 0.20 },
          ];
      emitNotes(b1, hookBar2, 1.18, 1.24);
      pushOtomatDrop(punchSlot, b1 + 3.0, 0.92, 1.26);
    };

    // ドロップ用B: ラスサビ掛け合い（4分コール＆16分レスポンスの極上緩急！）
    const playClimaxHook2Bars = (
      startBar: number,
      punchSlot: number,
      transpose = 0,
      aSlot = leadA,
      bSlot = leadB
    ) => {
      const b0 = startBar * 4;
      const b1 = (startBar + 1) * 4;
      const lift = Math.min(1, transpose);
      const isHyper = pat.id === "otomat_hyper";
      const climax1: OtomatNote[] = [
        // 16分×4連打 → 同じ声を最後まで解放 → 相方が16分×2＋4分で返す！
        { b: 0.0, slot: aSlot, pan: -0.36, semi: 0 + lift, dur: 0.20 },
        { b: 0.25, slot: aSlot, pan: 0.36, semi: 1 + lift, dur: 0.20 },
        { b: 0.5, slot: aSlot, pan: -0.36, semi: 2 + lift, dur: 0.20 },
        { b: 0.75, slot: aSlot, pan: 0.36, semi: 2 + lift, dur: 0.20 },
        { b: 1.0, slot: aSlot, pan: 0, semi: 0, dur: 1.25, long: true, dubEcho: isHyper },
        { b: 2.5, slot: bSlot, pan: -0.36, semi: 2 + lift, dur: 0.20 },
        { b: 2.75, slot: bSlot, pan: 0.36, semi: 3 + lift, dur: 0.20 },
        { b: 3.0, slot: bSlot, pan: 0, semi: 0, dur: 0.95, long: true },
      ];
      emitNotes(b0, climax1, 1.18, 1.26);

      const climax2: OtomatNote[] = [
        // 「ダッタタ・ダタタ」＋「他の音」＋休符の溜め→特大決め声！
        { b: 0.0, slot: bSlot, pan: 0, semi: 0, dur: 0.70, long: true },
        { b: 0.75, slot: aSlot, pan: -0.36, semi: 2 + lift, dur: 0.20 },
        { b: 1.0, slot: bSlot, pan: 0.36, semi: 3 + lift, dur: 0.20 },
        { b: 1.25, slot: aSlot, pan: -0.36, semi: 2 + lift, dur: 0.20 },
        { b: 1.5, slot: aSlot, pan: 0, semi: 0, dur: 0.90, long: true, dubEcho: isHyper },
        { b: 2.5, slot: bSlot, pan: 0.38, semi: 2 + lift, dur: 0.20 },
        { b: 2.75, slot: aSlot, pan: -0.38, semi: 0 + lift, dur: 0.20 },
      ];
      emitNotes(b1, climax2, 1.20, 1.26);
      pushOtomatDrop(punchSlot, b1 + 3.0, 0.92, 1.28);
    };

    // ビルドアップ共通（2小節: 8分→16分加速＋オプションで最後32分連打・音程は0→+4半音の自然な範囲！）
    const playBuildUp2Bars = (
      startBar: number,
      punchSlot: number,
      superFast = false,
      transpose = 0,
      aSlot = leadA,
      bSlot = subA
    ) => {
      scheduleDrumBar(startBar, "buildup_1");
      scheduleDrumBar(startBar + 1, "buildup_2");
      const b0 = startBar * 4;
      const b1 = (startBar + 1) * 4;
      const lift = Math.min(1, transpose);
      for (const [b, sIdx, pan, semi] of [
        [0.0, aSlot, -0.36, 0],
        [0.5, bSlot, 0.36, 0],
        [1.0, aSlot, -0.36, 0],
        [1.5, bSlot, 0.36, 1],
        [2.0, aSlot, -0.38, 1],
        [2.25, bSlot, 0.38, 2],
        [2.5, aSlot, -0.38, 2],
        [2.75, bSlot, 0.38, 2],
        [3.0, aSlot, -0.40, 2],
        [3.25, bSlot, 0.40, 3],
        [3.5, aSlot, -0.42, 3],
        [3.75, bSlot, 0.42, 3],
      ] as [number, number, number, number][]) {
        pushOtomatHit(sIdx, b0 + b, 0.20, pan, semi + lift, 1.16);
      }
      const fastBeats = superFast
        ? [0.0, 0.25, 0.5, 0.75, 1.0, 1.25, 1.375, 1.5, 1.625, 1.75, 1.875]
        : [0.0, 0.25, 0.5, 0.75, 1.0, 1.25, 1.5, 1.75];
      for (const [idx, b] of fastBeats.entries()) {
        const sIdx = idx % 2 === 0 ? aSlot : bSlot;
        const stair = Math.min(4, Math.floor((idx / fastBeats.length) * 4) + lift);
        pushOtomatHit(sIdx, b1 + b, superFast && b >= 1.25 ? 0.12 : 0.16, idx % 2 === 0 ? -0.44 : 0.44, stair, 1.18, { dubEcho: false });
      }
      // 2拍目〜2.5拍目は完全無音の「溜め」→ 2.5拍目に決め声オチ！
      pushOtomatDrop(punchSlot, b1 + 2.5, 1.45, 1.26);
    };

    const dropBassRoots = [36, 41, 43, 36]; // C, F, G, C

    // ===== PART 0: コールドオープン（Bars 0-1） =====
    // 最初は普通の動画のように「子どもの原音フレーズ」をゆったり2回そのまま聞かせ、
    // 2小節目後半から突然その声がビートを刻み始めるギャップで一気に引き込む！
    const introLeadDurB = Math.min(2.0, Math.max(1.15, (slots[leadA].durationSec * bpm) / 60));
    const introSubSlot = subA !== leadA ? subA : punchA;
    const introSubDurB = Math.min(1.6, Math.max(1.0, (slots[introSubSlot].durationSec * bpm) / 60));
    pushOtomatIntro(leadA, 0.0, introLeadDurB, 1.18);
    pushOtomatIntro(introSubSlot, 2.4, introSubDurB, 1.16);
    // Bar 1 後半（2拍目〜）: 一瞬の「間」のあと、さっきの声で急に刻み始める！
    for (const [b, sIdx, pan, semi] of [
      [2.0, leadA, -0.32, 0],
      [2.5, subA, 0.32, 0],
      [3.0, leadA, -0.38, 0],
      [3.25, subA, 0.38, 2],
      [3.5, leadA, -0.42, 4],
      [3.75, subA, 0.42, 5],
    ] as [number, number, number, number][]) {
      pushOtomatHit(sIdx, 4 + b, 0.22, pan, semi, 1.16);
    }

    // ===== PART 1: 1番・第1陣キャスト（Bars 2-13） =====
    // 1. Acapella Intro (Bars 2-3): 完全アカペラで「ダダダダ・おぎゃーー！」＋「ダッタタ・ダタタ」突入！
    playBeatboxBar(2, 0, leadA, subA, 0);
    playBeatboxBar(3, 1, leadA, subA, 1);

    // 2. Verse 1 (Bars 4-7): 最小限の4つ打ちキック＋2・4拍クラップの上で4つの緩急型を展開！
    scheduleDrumBar(4, "kick_clap");
    scheduleDrumBar(5, "kick_clap");
    scheduleDrumBar(6, "kick_clap");
    scheduleDrum(ctx, bank, "kick", b2s(7 * 4 + 0), 0.88);
    scheduleDrum(ctx, bank, "kick", b2s(7 * 4 + 1), 0.88);
    scheduleDrum(ctx, bank, "clap", b2s(7 * 4 + 1), 0.68);
    playBeatboxBar(4, 0, leadA, subA, 0);
    playBeatboxBar(5, 1, leadA, subA, 1);
    playBeatboxBar(6, 0, leadA, subA, 2);
    for (const [b, sIdx, pan, semi] of [
      [0.0, leadA, -0.36, 0],
      [0.25, leadA, 0.36, 0],
      [0.5, leadA, -0.36, 1],
      [0.75, leadA, 0.36, 2],
      [1.0, subA, 0.36, 2],
      [1.5, subA, -0.36, 3],
    ] as [number, number, number, number][]) {
      pushOtomatHit(sIdx, 7 * 4 + b, 0.20, pan, semi);
    }
    pushOtomatDrop(punchA, 7 * 4 + 2.0, 1.9, 1.24);

    // 3. Build-up 1 (Bars 8-9)
    playBuildUp2Bars(8, punchA, false, 0, leadA, subA);

    // 4. Drop 1 (Bars 10-13): ベースなし！裏打ちオープンハイハット＆シェイカー解禁で一気に踊れるビートへ！
    scheduleDrum(ctx, bank, "crash", b2s(10 * 4), 0.62);
    for (let i = 0; i < 4; i++) {
      scheduleDrumBar(10 + i, "hihat_groove");
    }
    playPentatonicHook2Bars(10, punchA, 0, leadA, subA);
    playPentatonicHook2Bars(12, punchA, 0, leadA, subA);

    // ===== PART 2: 後半・別場面の第2陣キャストへバトンタッチ！（Bars 14-26） =====
    // 5. Scene Switch (Bars 14-15): 無伴奏に戻さず、軽快なキック＆ハイハットの上で新場面(leadB)が登場→直後はsubBから刻み突入（同音2連打を防止）！
    scheduleDrumBar(14, "transition_hat");
    scheduleDrumBar(15, "transition_hat");
    const introLeadBDurB = Math.min(1.5, Math.max(0.9, (slots[leadB].durationSec * bpm) / 60));
    pushEv(leadB, 14 * 4 + 0.0, introLeadBDurB, 0, 1.18, {
      chop: false,
      pitchSemis: 0,
      backingGain: 0.55,
      kind: "otomat_intro",
    });
    for (const [b, sIdx, pan, semi] of [
      [2.0, subB, 0.36, 2],
      [2.5, leadB, -0.36, 0],
      [3.0, subB, 0.38, 2],
      [3.25, leadB, -0.38, 0],
      [3.5, subB, 0.40, 4],
      [3.75, leadB, -0.40, 5],
    ] as [number, number, number, number][]) {
      pushOtomatHit(sIdx, 14 * 4 + b, 0.20, pan, semi, 1.18);
    }
    playBeatboxBar(15, 1, leadB, subB, 3);

    // 6. Verse 2 (Bars 16-19): 一貫した気持ちいい4つ打ち＋裏打ちハイハット＆シェイカーで第2陣(leadB, subB)が長短の緩急で歌い刻む！
    scheduleDrum(ctx, bank, "crash", b2s(16 * 4), 0.62);
    scheduleDrumBar(16, "drive_4");
    scheduleDrumBar(17, "drive_4");
    scheduleDrumBar(18, "drive_4");
    scheduleDrum(ctx, bank, "kick", b2s(19 * 4 + 0), 0.92);
    scheduleDrum(ctx, bank, "kick", b2s(19 * 4 + 1), 0.92);
    scheduleDrum(ctx, bank, "clap", b2s(19 * 4 + 1), 0.74);
    playBeatboxBar(16, 0, leadB, subB, 0);
    playBeatboxBar(17, 1, leadB, subB, 2);
    playBeatboxBar(18, 0, leadB, subB, 3);
    for (const [b, sIdx, pan, semi] of [
      [0.0, leadB, -0.38, 0],
      [0.5, subB, 0.38, 2],
      [1.0, leadB, -0.40, 4],
      [1.5, subB, 0.40, 5],
    ] as [number, number, number, number][]) {
      pushOtomatHit(sIdx, 19 * 4 + b, 0.22, pan, semi);
    }
    pushOtomatDrop(punchB, 19 * 4 + 2.0, 1.9, 1.24);

    // 7. Final Build-up (Bars 20-21): 第1陣(leadA)×第2陣(leadB)のオールスター32分超加速ロール → +2転調へ！
    playBuildUp2Bars(20, punchA, true, 2, leadA, leadB);

    // 8. Final Drop (Bars 22-25): 王道4つ打ち＋裏打ちハイハット＋16分シェイカー＆ライド全開フィナーレ！
    scheduleDrum(ctx, bank, "crash", b2s(22 * 4), 0.70);
    for (let i = 0; i < 4; i++) {
      scheduleDrumBar(22 + i, "final_drop");
    }
    playPentatonicHook2Bars(22, punchB, 2, leadB, subB);
    playClimaxHook2Bars(24, punchA, 2, leadA, leadB);

    // 9. Outro (Bar 26): ストップヒット＋直前のクライマックス(punchA)とは別動画のハッピーな笑い声で爽快に締める！
    scheduleDrumBar(26, "stop_hit");
    const punchAVid = slots[punchA]?.videoId;
    const distinctFinalePool = slots.filter((c) => c.videoId !== punchAVid);
    const fallbackFinalePool = slots.filter((c) => c.id !== slots[punchA]?.id);
    const finalePool = distinctFinalePool.length
      ? distinctFinalePool
      : fallbackFinalePool.length
      ? fallbackFinalePool
      : slots;
    const finaleClip = pickHappyFinaleClip(finalePool, playOrder);
    const longestSlotIdx = Math.max(0, slots.findIndex((c) => c.id === finaleClip.id));
    placements.push({
      clip: slots[longestSlotIdx],
      tSec: b2s(26 * 4 + 0.35),
      maxSec: Math.max(2.4, slots[longestSlotIdx].durationSec),
      gain: 1.18,
      pan: 0,
      kind: "otomat_drop",
      slotIndex: longestSlotIdx,
    });
  } else {
  // 1. Intro (2小節): 声と最小ドラムだけでテーマを提示！
  const introCast = getCastForSection(0);
  if (bank) {
    scheduleBandBar(ctx, bank, 0, chords[0], bpm, keyShift, style.groove, style, { mode: "intro", crash: true });
    scheduleBandBar(ctx, bank, 1, chords[1], bpm, keyShift, style.groove, style, { mode: pat.id === "stop_and_go" ? "stop_hit" : "full", fill: true });
  }
  pushSynco3(introCast.c1, 4.0, -0.34, [0, 0, 2]);
  pushEv(introCast.k1, 5.5, 2.2, 0, 1.14, { echo: true });

  // 2. Verse (4小節): ベース＆グルーヴが乗ってメインリフを2回刻む
  let cur = 2;
  if (bank) {
    for (let i = 0; i < 4; i++) {
      const isStop = (pat.id === "stop_and_go" && (i === 1 || i === 3)) || i === 3;
      scheduleBandBar(ctx, bank, cur + i, chords[i], bpm, keyShift, style.groove, style, {
        mode: isStop ? "stop_hit" : "full",
        crash: i === 0,
        fill: i === 2,
      });
    }
  }
  playMainRiff2Bars(cur, 0, "verse", 1);
  playMainRiff2Bars(cur + 2, 1, "verse", 2);
  cur += 4;

  // 3. Hook サビ (4小節): ブラス＆コード全開＋メインリフ＋BPM同期エコー！
  if (bank) {
    for (let i = 0; i < 4; i++) {
      scheduleBandBar(ctx, bank, cur + i, chords[i], bpm, keyShift, style.groove, style, {
        mode: i === 3 || (pat.id === "stop_and_go" && i === 1) ? "stop_hit" : "hook",
        crash: i === 0,
        fill: i === 2,
      });
    }
  }
  playMainRiff2Bars(cur, 0, "hook", 3);
  playMainRiff2Bars(cur + 2, 1, "hook", 4);
  cur += 4;

  // 4. Break (2小節): 伴奏がスッと抜けて、声とやまびこだけが際立つ！
  if (bank) {
    scheduleBandBar(ctx, bank, cur, ["F", "F"], bpm, keyShift, style.groove, style, { mode: "stop_hit" });
    scheduleBandBar(ctx, bank, cur + 1, ["G", "G"], bpm, keyShift, style.groove, style, { mode: "stop_hit" });
  }
  playMainRiff2Bars(cur, 0, "break", 5);
  cur += 2;

  // 5. Final Hook (4小節: Bars 12-15 で4小節フレーズを綺麗に完結！)
  if (bank) {
    for (let i = 0; i < 4; i++) {
      scheduleBandBar(ctx, bank, cur + i, chords[i], bpm, keyShift, style.groove, style, {
        mode: "hook",
        crash: i === 0,
        fill: i === 3,
      });
    }
  }
  playMainRiff2Bars(cur, 0, "hook", 6);
  playMainRiff2Bars(cur + 2, 1, "hook", 7);
  cur += 4; // cur === 16 -> Bar 16 1拍目でDAWトラックの「ジャーーーン！」と完全同期！

  if (bank) {
    scheduleBandBar(ctx, bank, cur, ["C", "C"], bpm, keyShift, style.groove, style, { mode: "stop_hit" });
  }
  const ob = cur * 4;
  // アウトロ: Bar 16「ジャーーーン！」の余韻の中で、泣き声を避けた笑い声（なければおしゃべり）がノーカットで流れてハッピーに締める！
  const finaleClip = pickHappyFinaleClip(slots, playOrder);
  const longestSlotIdx = Math.max(0, slots.findIndex((c) => c.id === finaleClip.id));
  placements.push({
    clip: slots[longestSlotIdx],
    tSec: b2s(ob + 0.35),
    maxSec: Math.max(2.6, slots[longestSlotIdx].durationSec),
    gain: 1.14,
    pan: 0,
    kind: `slot_${longestSlotIdx}`,
    slotIndex: longestSlotIdx,
  });
  }

  let renderedBacking: AudioBuffer;
  if (hasDawBacking && style.backingUrl) {
    const ab = await fetchCompositionAudio(style.backingUrl);
    const decCtx = new AudioContext({ sampleRate: 48000 });
    try {
      renderedBacking = await decCtx.decodeAudioData(ab);
    } catch (reason) {
      throw new CompositionAssetError(style.backingUrl, false, reason);
    } finally {
      await decCtx.close();
    }
  } else {
    renderedBacking = await renderBacking(ctx);
  }
  const { mixed, timeline } = mixBackingWithVoices(renderedBacking, placements);
  const usedIds = Array.from(new Set(timeline.map((e) => e.clipId)));
  const layoutLbl = opts.mvLayout === "grid_2x2" ? "2×2・4音源" : "1画面";
  const scopeTag = scope === "with_family" ? "家族" : "子ども";
  const orderTag = playOrder === "chronological" ? "・成長順" : "";

  return {
    id: `song_${Date.now().toString(36)}`,
    title: isOtomat
      ? `キッズラップ / ${pat.name}（${scopeTag}${orderTag}・BPM ${bpm}）`
      : `キッズラップ / ${style.name}（${pat.name}・${scopeTag}${orderTag}・${layoutLbl}・BPM ${bpm}）`,
    mode: "baby_rap",
    beatStyle: isOtomat ? pat.id : undefined,
    mvLayout: opts.mvLayout,
    playOrder,
    videoFit: opts.videoFit,
    fastMode: opts.fastMode,
    bpm,
    durationSec: Number(mixed.duration.toFixed(2)),
    usedClipIds: usedIds,
    timeline,
    audioBuffer: mixed,
    wavUrl: encodeStereoWavUrl(mixed),
    mp4Url: null,
    createdAt: Date.now(),
  };
}
