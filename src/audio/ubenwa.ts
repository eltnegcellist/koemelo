import * as ort from "onnxruntime-web/wasm";

// セルフホストされた /ort/ の WASM (14MB) を使用（COOP/COEP 不要の single-thread SIMD）
ort.env.wasm.wasmPaths = "/ort/";
ort.env.wasm.numThreads = 1;
ort.env.wasm.simd = true;

// Ubenwa/sb-ecapa-vggsound (Apache-2.0) の VGGSound 308クラス定義
const BABY_BABBLE_IDX = 8; // 'baby babbling'
const BABY_CRY_IDX = 9; // 'baby crying'
const BABY_LAUGH_IDX = 10; // 'baby laughter'
const CHILD_IDXS = [43, 44, 45]; // child singing, child speech, children shouting
const ADULT_IDXS = [81, 82, 118, 119, 137, 139, 142, 145, 153, 155, 164, 165, 166, 245];

export interface UbenwaVerdict {
  decision: "baby" | "family" | "reject";
  babyScore: number;
  adultScore: number;
  nonVoiceScore: number;
  qualityScore: number;
  suggestedCategory?: "laugh" | "babble" | "cry";
}

let sessionPromise: Promise<ort.InferenceSession> | null = null;

async function getUbenwaSession(onProgress?: (msg: string) => void): Promise<ort.InferenceSession> {
  if (!sessionPromise) {
    sessionPromise = (async () => {
      const url = "/ubenwa/ubenwa_ecapa_q8.onnx";
      onProgress?.("2段目AIモデル (Ubenwa ECAPA・22MB) を読み込み中...");
      const cache =
        typeof caches !== "undefined" ? await caches.open("babybeat-ubenwa-v1").catch(() => null) : null;

      let bytes: Uint8Array;
      const cached = cache ? await cache.match(url) : null;
      if (cached) {
        onProgress?.("保存済みのUbenwaを読み込み中…");
        bytes = new Uint8Array(await cached.arrayBuffer());
      } else {
        onProgress?.("Ubenwaを取得中…");
        const res = await fetch(url);
        if (!res.ok) throw new Error(`Ubenwa モデル取得失敗 (${res.status})`);
        const clone = res.clone();
        bytes = new Uint8Array(await res.arrayBuffer());
        if (cache) {
          cache.put(url, clone).catch(() => {});
        }
      }

      onProgress?.("2段目AIモデル (Ubenwa ECAPA) を初期化中...");
      return await ort.InferenceSession.create(bytes, {
        executionProviders: ["wasm"],
        graphOptimizationLevel: "all",
      });
    })().catch((err) => {
      sessionPromise = null;
      throw err;
    });
  }
  return sessionPromise;
}

/**
 * 16kHz モノラル候補クリップを Ubenwa ECAPA (VGGSound 308クラス・Apache-2.0) で再採点し、
 * 「赤ちゃん確定 / 親・家族へ再分類 / おもちゃ・非声ノイズとして棄却」を判定する。
 */
export async function verifyClipWithUbenwa(
  clip16k: Float32Array,
  initialSpeaker: "baby" | "family",
  onProgress?: (msg: string) => void
): Promise<UbenwaVerdict> {
  if (clip16k.length < 4000) {
    return { decision: "reject", babyScore: 0, adultScore: 0, nonVoiceScore: 1, qualityScore: 0 };
  }

  const session = await getUbenwaSession(onProgress);
  onProgress?.("赤ちゃんの声を再判定中…");
  // 念のためピーク正規化してから投入（録音音量の大小に影響されにくくする）
  const norm = new Float32Array(clip16k.length);
  let peak = 1e-6;
  for (let i = 0; i < clip16k.length; i++) {
    const a = Math.abs(clip16k[i]);
    if (a > peak) peak = a;
  }
  const scale = 0.85 / peak;
  for (let i = 0; i < clip16k.length; i++) norm[i] = clip16k[i] * scale;

  const inputTensor = new ort.Tensor("float32", norm, [1, norm.length]);
  let outputs: Awaited<ReturnType<typeof session.run>> | undefined;
  let probs: Float32Array;
  try {
    outputs = await session.run({ audio: inputTensor });
    probs = Float32Array.from(outputs.probs.data as Float32Array);
  } finally {
    inputTensor.dispose();
    if (outputs) {
      for (const t of Object.values(outputs)) {
        if (t && typeof (t as { dispose?: () => void }).dispose === "function") {
          (t as { dispose: () => void }).dispose();
        }
      }
    }
  }

  const babyBabble = probs[BABY_BABBLE_IDX] || 0;
  const babyCry = probs[BABY_CRY_IDX] || 0;
  const babyLaugh = probs[BABY_LAUGH_IDX] || 0;
  const babyScore = babyBabble + babyCry + babyLaugh;

  let childScore = 0;
  for (const idx of CHILD_IDXS) childScore += probs[idx] || 0;

  let adultScore = 0;
  for (const idx of ADULT_IDXS) adultScore += probs[idx] || 0;

  const voiceTotal = babyScore + childScore + adultScore;
  const nonVoiceScore = Math.max(0, 1 - voiceTotal);

  let suggestedCategory: "laugh" | "babble" | "cry" | undefined;
  if (babyLaugh >= babyBabble && babyLaugh >= babyCry && babyLaugh >= 0.12) suggestedCategory = "laugh";
  else if (babyCry > babyBabble && babyCry > babyLaugh && babyCry >= 0.15) suggestedCategory = "cry";
  else if (babyBabble >= 0.10 || childScore >= 0.14) suggestedCategory = "babble";

  // おもちゃ・楽器・機械音・環境音など「非人声」が過半数なら棄却
  if (nonVoiceScore >= 0.62) {
    return { decision: "reject", babyScore, adultScore, nonVoiceScore, qualityScore: 0, suggestedCategory };
  }

  // 0〜6歳（乳児＋未就学児）の声として babyScore と childScore の両方を正当に評価
  const babyChild = babyScore + childScore;
  const babyQuality = Math.max(0, Math.min(0.99, babyChild * 0.85 - adultScore * 0.8 - nonVoiceScore * 0.25 + 0.25));
  const familyQuality = Math.max(0, Math.min(0.95, voiceTotal * 0.85 - nonVoiceScore * 0.2 + 0.15));

  if (initialSpeaker === "baby") {
    // YAMNetが子どもと判定しても、Ubenwa(VGGSound)が明確に大人優勢なら「家族」へ再分類
    if (adultScore >= 0.22 && adultScore >= babyChild * 0.95) {
      return { decision: "family", babyScore, adultScore, nonVoiceScore, qualityScore: familyQuality, suggestedCategory };
    }
    // 乳児(babyScore)だけでなく、2〜6歳の未就学児(childScore)の声もしっかり採用
    if (
      (babyScore >= 0.12 || childScore >= 0.18) &&
      nonVoiceScore < 0.55 &&
      adultScore < 0.18 &&
      babyChild >= 0.20 &&
      babyChild >= adultScore * 1.5
    ) {
      return { decision: "baby", babyScore, adultScore, nonVoiceScore, qualityScore: babyQuality, suggestedCategory };
    }
    return { decision: "reject", babyScore, adultScore, nonVoiceScore, qualityScore: 0, suggestedCategory };
  } else {
    // 初期判定が「家族」でも、Ubenwaが乳児・未就学児の声と判定したものは「子ども」へ救済
    if ((babyScore >= 0.18 || childScore >= 0.26) && adultScore < 0.16 && babyChild >= adultScore * 1.5 && nonVoiceScore < 0.50) {
      return { decision: "baby", babyScore, adultScore, nonVoiceScore, qualityScore: babyQuality, suggestedCategory };
    }
    if (voiceTotal >= 0.35 && nonVoiceScore < 0.60) {
      return { decision: "family", babyScore, adultScore, nonVoiceScore, qualityScore: familyQuality, suggestedCategory };
    }
    return { decision: "reject", babyScore, adultScore, nonVoiceScore, qualityScore: 0, suggestedCategory };
  }
}
