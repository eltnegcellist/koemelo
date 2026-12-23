export type VoiceCategory = "laugh" | "babble" | "cry";
export type SpeakerType = "baby" | "family" | "unknown";
export type VoiceStatus = "approved" | "rejected";
export type MvFileExtension = "mp4" | "webm";
export type MvLayout = "single" | "grid_2x2";
export type ComposeMode = "melody" | "baby_rap";
export type VoiceScope = "baby_only" | "with_family";
export type VoiceVariety = "many" | "focused";
export type PlayOrder = "random" | "chronological";
export type VideoFit = "fit" | "crop";
export type MvQuality = "standard" | "high";

export interface SourceVideo {
  autoNormalPending?: boolean; // Set only by a successful new fast import.
  fingerprint?: string;
  id: string;
  file?: File;
  handle?: FileSystemFileHandle; // ゼロコピー参照（ブラウザへ動画本体を複製しない）
  name: string;
  objectUrl: string;
  durationSec: number;
  dateLabel: string; // "YYYY.MM.DD" or ""
}

export interface VoiceClip {
  id: string;
  videoId: string;
  videoName: string;
  dateLabel: string;
  startSec: number;
  endSec: number;
  durationSec: number;
  trimOffsetSec: number;
  category: VoiceCategory;
  speakerType?: SpeakerType; // "baby" = 赤ちゃん声特化 / "family" = 親・家族の声混在OK
  score: number;
  status: VoiceStatus;
  manuallyEdited?: boolean;
  confirmed?: boolean; // 声の整理で👍確認済みにしたフラグ（下へ移動・後で見返して除外も可）
  pcm: Float32Array; // 48kHz mono normalized trimmed audio
  sampleRate: number;
  wavUrl: string; // ObjectURL for instant preview
  clipVideoBlob?: Blob; // スマホ版のみ: 声の前後3〜4秒だけ切り出した軽量動画断片
  clipVideoUrl?: string; // clipVideoBlob の ObjectURL
  clipVideoOffsetSec?: number; // 切り出し動画の0秒が元動画の何秒に相当するか
}

export interface TimelineEvent {
  tSec: number;
  durSec: number;
  clipId: string;
  videoId: string;
  sourceStartSec: number; // exact start in source video (startSec + trimOffsetSec)
  kind: string;
  slotIndex?: number;
  hitIndex?: number; // 音MAD風の左右反転バウンス用ヒット連番
}

export interface ComposedSong {
  id: string;
  title: string;
  mode: ComposeMode;
  beatStyle?: string; // 音MAD系ビートスタイルID（映像演出パターンの切替に使用）
  mvLayout: MvLayout;
  playOrder?: PlayOrder;
  videoFit?: VideoFit;
  mvQuality?: MvQuality;
  fastMode?: boolean; // Legacy persisted flag (true = standard, false = high)
  bpm: number;
  durationSec: number;
  usedClipIds: string[];
  timeline: TimelineEvent[];
  audioBuffer: AudioBuffer;
  wavUrl: string;
  mp4Url: string | null; // Legacy field name: the MV may also be WebM.
  mvFileExtension?: MvFileExtension;
  createdAt: number;
}
