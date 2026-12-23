// Count visible, idle time only. A provider may suspend work while the
// picker or another app is in front. Never time out a whole video.
export function withInactivityLimit<T>(task: Promise<T>, message: string, reader?: FileReader): Promise<T> {
  return new Promise((resolve, reject) => {
    let idle = 0, last = performance.now();
    const progress = () => { idle = 0; last = performance.now(); };
    reader?.addEventListener("progress", progress);
    const clock = setInterval(() => {
      const now = performance.now();
      if (typeof document === "undefined" || !document.hidden) idle += Math.min(now - last, 1500);
      last = now;
      if (idle < 15000) return;
      cleanup();
      reject(new Error(message));
      reader?.abort();
    }, 1000);
    function cleanup() {
      clearInterval(clock);
      reader?.removeEventListener("progress", progress);
    }
    task.then(value => { cleanup(); resolve(value); }, err => { cleanup(); reject(err); });
  });
}

export async function readLocalVideoRange(file: File, from: number, to: number): Promise<ArrayBuffer> {
  const length = to - from;
  for (let attempt = 0; attempt < 2; attempt++) {
    try {
      const blob = file.slice(from, to);
      const reader = typeof FileReader !== "undefined" && blob instanceof Blob ? new FileReader() : undefined;
      const read = reader ? new Promise<ArrayBuffer>((resolve, reject) => {
        reader.onload = () => resolve(reader.result as ArrayBuffer);
        reader.onerror = () => reject(reader.error);
        reader.onabort = () => reject(new DOMException("Interrupted", "AbortError"));
        reader.readAsArrayBuffer(blob);
      }) : blob.arrayBuffer();
      const data = await withInactivityLimit(read, "動画の読み込みが停止しました。端末に保存して選び直してください。", reader);
      if (data.byteLength === length) return data;
    } catch (error) {
      if (error instanceof DOMException && error.name === "NotFoundError") break;
      if (!(error instanceof DOMException && ["NotReadableError", "AbortError"].includes(error.name))) throw error;
    }
  }
  throw new Error("動画データを途中までしか読み取れませんでした。端末に保存してから選び直してください。");
}
