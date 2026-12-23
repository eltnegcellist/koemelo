/** スマホ・iOS判定と画面消灯防止（Screen Wake Lock）ヘルパー */

export function isMobileDevice(): boolean {
  if (typeof window === "undefined" || typeof navigator === "undefined") return false;
  const ua = navigator.userAgent || "";
  if (/iPhone|iPad|iPod|Android|Mobile/i.test(ua)) return true;
  // iPadOS Safari (MacIntel + タッチポイント複数)
  if (navigator.platform === "MacIntel" && navigator.maxTouchPoints > 1) return true;
  return false;
}

export function isIosDevice(): boolean {
  if (typeof navigator === "undefined") return false;
  const ua = navigator.userAgent || "";
  if (/iPhone|iPad|iPod/i.test(ua)) return true;
  if (navigator.platform === "MacIntel" && navigator.maxTouchPoints > 1) return true;
  return false;
}

/** 処理中にスマホの画面がスリープして解析・MV書き出しが止まるのを防ぐ */
export async function acquireWakeLock(): Promise<(() => void) | null> {
  try {
    const nav = navigator as unknown as {
      wakeLock?: { request: (type: "screen") => Promise<{ release: () => Promise<void> }> };
    };
    if (!nav.wakeLock) return null;
    const sentinel = await nav.wakeLock.request("screen");
    return () => {
      sentinel.release().catch(() => {});
    };
  } catch {
    return null;
  }
}
