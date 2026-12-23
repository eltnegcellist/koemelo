import { readLocalVideoRange } from "./readLocalVideoRange";

const SAMPLE_BYTES = 64 * 1024;
const LEGACY_V2_THRESHOLD = SAMPLE_BYTES * 5;

// Single-read fast digest (file size + first 64 KB).
// Android SAF/ContentProvider incurs ~200ms per File.slice() seek; reading only
// offset 0 once cuts fingerprint time by 5x while keeping file identity intact.
export async function sourceFingerprintFromHead(fileSize: number, headBytes: ArrayBuffer): Promise<string> {
  const digest = await crypto.subtle.digest("SHA-256", headBytes);
  return "v3:" + fileSize + ":" + Array.from(new Uint8Array(digest), (b) => b.toString(16).padStart(2, "0")).join("");
}

export async function sourceFingerprint(file: File): Promise<string> {
  const len = Math.min(file.size, SAMPLE_BYTES);
  const bytes = await readLocalVideoRange(file, 0, len);
  return sourceFingerprintFromHead(file.size, bytes);
}

// Legacy v2 sampled digest (for videos saved with v2).
export async function v2SourceFingerprint(file: File): Promise<string> {
  if (file.size <= LEGACY_V2_THRESHOLD) {
    const bytes = await readLocalVideoRange(file, 0, file.size);
    const digest = await crypto.subtle.digest("SHA-256", bytes);
    return "v2:" + file.size + ":" + Array.from(new Uint8Array(digest), (b) => b.toString(16).padStart(2, "0")).join("");
  }
  const maxStart = file.size - SAMPLE_BYTES;
  const offsets = [
    0,
    Math.floor(maxStart * 0.25),
    Math.floor(maxStart * 0.5),
    Math.floor(maxStart * 0.75),
    maxStart,
  ];
  const combined = new Uint8Array(SAMPLE_BYTES * offsets.length);
  for (let i = 0; i < offsets.length; i++) {
    const chunk = await readLocalVideoRange(file, offsets[i], offsets[i] + SAMPLE_BYTES);
    combined.set(new Uint8Array(chunk), i * SAMPLE_BYTES);
  }
  const digest = await crypto.subtle.digest("SHA-256", combined);
  return "v2:" + file.size + ":" + Array.from(new Uint8Array(digest), (b) => b.toString(16).padStart(2, "0")).join("");
}

// Legacy full-file digest used only to verify videos saved before v2.
export async function fullSourceFingerprint(file: File): Promise<string> {
  const chunkSize = 4 * 1024 * 1024;
  let chain = new ArrayBuffer(32);
  for (let from = 0; from < file.size; from += chunkSize) {
    const bytes = await readLocalVideoRange(file, from, Math.min(from + chunkSize, file.size));
    const payload = new Uint8Array(32 + bytes.byteLength);
    payload.set(new Uint8Array(chain));
    payload.set(new Uint8Array(bytes), 32);
    chain = await crypto.subtle.digest("SHA-256", payload);
  }
  return "v1:" + file.size + ":" + Array.from(new Uint8Array(chain), (byte) => byte.toString(16).padStart(2, "0")).join("");
}

export async function matchesSourceFingerprint(file: File, expected: string): Promise<boolean> {
  const expectedSize = Number(expected.split(":")[1]);
  if (Number.isFinite(expectedSize) && expectedSize !== file.size) return false;
  if (expected.startsWith("v1:")) return (await fullSourceFingerprint(file)) === expected;
  if (expected.startsWith("v2:")) return (await v2SourceFingerprint(file)) === expected;
  return (await sourceFingerprint(file)) === expected;
}
