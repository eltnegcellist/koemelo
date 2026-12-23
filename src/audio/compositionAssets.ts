// Only public, bundled accompaniment files go through this loader. Voice and
// video blobs stay in the browser and are never sent to this endpoint.
export class CompositionAssetError extends Error {
  constructor(readonly url: string, readonly transient: boolean, cause: unknown) {
    super("Could not load a composition asset", { cause });
    this.name = "CompositionAssetError";
  }
}

export function canRetryCompositionAssets() {
  return (typeof navigator === "undefined" || navigator.onLine !== false) &&
    (typeof document === "undefined" || !document.hidden);
}

async function fetchAsset<T>(url: string, read: (response: Response) => Promise<T>): Promise<T> {
  for (let attempt = 0; ; attempt++) {
    const controller = new AbortController();
    const timeout = setTimeout(() => controller.abort(), url.startsWith("/tracks/") ? 20000 : 10000);
    try {
      const response = await fetch(url, { signal: controller.signal, cache: attempt ? "reload" : "default" });
      if (!response.ok) {
        throw new CompositionAssetError(url, response.status === 408 || response.status === 429 ||
          response.status >= 500, new Error(`HTTP ${response.status}`));
      }
      return await read(response);
    } catch (reason) {
      const failure = reason instanceof CompositionAssetError ? reason
        : new CompositionAssetError(url, controller.signal.aborted || reason instanceof TypeError, reason);
      if (attempt || !failure.transient || !canRetryCompositionAssets()) throw failure;
    } finally {
      clearTimeout(timeout);
    }
    await new Promise((resolve) => setTimeout(resolve, 250));
    if (!canRetryCompositionAssets()) throw new CompositionAssetError(url, true, new Error("App unavailable for retry"));
  }
}

export function fetchCompositionJson(url: string): Promise<unknown> {
  return fetchAsset(url, (response) => response.json());
}

export function fetchCompositionAudio(url: string): Promise<ArrayBuffer> {
  return fetchAsset(url, (response) => response.arrayBuffer());
}

// Avoid launching dozens of requests at once on mobile. On error allow the
// already started work to settle before the caller closes the audio decoder.
export async function loadCompositionSamples(tasks: (() => Promise<void>)[]): Promise<void> {
  let next = 0;
  let failure: { reason: unknown } | undefined;
  const worker = async () => {
    while (!failure && next < tasks.length) {
      try { await tasks[next++](); }
      catch (reason) { failure ??= { reason }; }
    }
  };
  await Promise.all(Array.from({ length: Math.min(4, tasks.length) }, () => worker()));
  if (failure) throw failure.reason;
}
