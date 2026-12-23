import assert from "node:assert/strict";
import { spawn } from "node:child_process";
import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { createServer } from "vite";

// Test the real import input, the React UI and IndexedDB with deterministic
// extraction/encoder stubs (not a test of model accuracy or codec support).
const app = await createServer({
  server: { host: "127.0.0.1", port: 4418, strictPort: true },
  plugins: [{
    name: "batch-save-fixtures",
    enforce: "pre",
    load(id) {
      if (id.endsWith("/src/audio/extractor.ts")) return `
        export async function warmYamnet() {}
        export const encodeMonoWavUrl = () => URL.createObjectURL(new Blob(["audio"]));
        export const encodeStereoWavUrl = encodeMonoWavUrl;

        export async function extractBabyVoicesFromVideo(file) {
          const video = { id: file.name, name: file.name, objectUrl: URL.createObjectURL(file), durationSec: 10, dateLabel: "" };
          const clips = Array.from({length: file.name === "silent.mp4" ? 0 : 2}, (_, i) => ({
            id: video.id + "-" + i, videoId: video.id, videoName: video.name, dateLabel: "",
            startSec: i, endSec: i+1, durationSec: 1, trimOffsetSec: 0, category: "babble",
            score: 1, speakerType: "family", status: "approved", pcm: new Float32Array(10),
            sampleRate: 48000, wavUrl: encodeMonoWavUrl(),
          }));
          return {video, clips};
        }
      `;
      if (id.endsWith("/src/video/clipVideoTrimmer.ts")) return `
        export async function trimClipVideosForMobile(url, clips, progress, opts) {
          const out = [];
          for (const [i, c] of clips.entries()) {
            await opts.waitIfPaused();
            await new Promise(resolve => setTimeout(resolve, 300));
            if (c.videoName === "partial.mp4" && i === 1) { out.push(c); continue; }
            const clipVideoBlob = new Blob(["fragment"], {type:"video/mp4"});
            const updated = {...c, clipVideoBlob, clipVideoUrl: URL.createObjectURL(clipVideoBlob), clipVideoOffsetSec: 0};
            out.push(updated);
            await opts.onClipReady(updated);
          }
          return out;
        }
      `;
    },
  }],
});
const profile = mkdtempSync(join(tmpdir(), "bb-progress-chrome-"));
const browser = spawn(process.env.CHROME_BIN || "/Applications/Google Chrome.app/Contents/MacOS/Google Chrome", [
  "--headless=new", "--disable-gpu", "--remote-debugging-port=9479",
  "--user-data-dir=" + profile, "about:blank",
], { stdio: "ignore" });
const wait = ms => new Promise(r => setTimeout(r, ms));
const poll = async (fn, label) => {
  for (let i=0;i<100;i++) {
    try { const v=await fn(); if (v) return v; } catch (err) { if (i === 99) throw err; }
    await wait(100);
  }
  throw new Error("Timed out: " + label);
};

try {
  await app.listen();
  const wsUrl = await poll(async () => (await (await fetch("http://127.0.0.1:9479/json/list")).json()).find(x => x.type==="page").webSocketDebuggerUrl, "Chrome");
  const ws = new WebSocket(wsUrl);
  await new Promise((resolve, reject) => {ws.onopen=resolve; ws.onerror=reject;});
  try {
    const pending = new Map(); let id = 0;
    ws.onmessage = e => {
      const m=JSON.parse(e.data);
      if (!m.id) return;
      const target=pending.get(m.id); pending.delete(m.id);
      if(m.error) target.reject(m.error); else target.resolve(m.result);
    };
    const send = (method, params={}) => new Promise((resolve, reject) => {
      pending.set(++id,{resolve,reject}); ws.send(JSON.stringify({id,method,params}));
    });
    const evaluate = async expression => {
      const result = await send("Runtime.evaluate",{expression,awaitPromise:true,returnByValue:true});
      if (result.exceptionDetails) throw new Error(result.exceptionDetails.exception?.description ?? result.exceptionDetails.text);
      return result.result.value;
    };
    await send("Network.setUserAgentOverride", {
      userAgent:"Mozilla/5.0 (Linux; Android 13; Pixel 7) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/140.0.0.0 Mobile Safari/537.36",
      platform:"Android",
    });
    await send("Page.navigate",{url:"http://127.0.0.1:4418"});
    await poll(() => evaluate("Boolean(document.querySelector('input[type=file][accept]'))"), "import input");
    await evaluate(`document.querySelector(".quality").open=true;[...document.querySelectorAll("button")].find(b=>b.innerText.includes("通常（高画質）")).click()`);
    await poll(() => evaluate(`[...document.querySelectorAll(".seg-btn.active")].some(b=>b.innerText.includes("通常（高画質）"))`), "ordinary mode selected");
    await evaluate(`(() => {
      window.renderedProgress = [];
      new MutationObserver(() => {
        for (const node of document.querySelectorAll('[role=status]')) {
          const t = node.textContent;
          if (t.includes('動画断片の保存処理') && window.renderedProgress.at(-1) !== t) window.renderedProgress.push(t);
        }
      }).observe(document.body,{subtree:true,characterData:true,childList:true});
      const input = document.querySelector('input[type=file][accept]');
      const files = new DataTransfer();
      for (const [name, data] of [['good.mp4','video1'],['partial.mp4','video2'],['silent.mp4','video3'],['copy.mp4','video1'], ['empty.mp4','']]){
        files.items.add(new File([data],name,{type:'video/mp4'}));
      }
      input.files = files.files;
      input.dispatchEvent(new Event('change',{bubbles:true}));
    })()`);
    await poll(() => evaluate("document.body.innerText.includes('5/5本 完了')"), "batch completed")
      .catch(async (err) => { console.error(await evaluate("document.body.innerText")); throw err; });
    const statuses = await evaluate("window.renderedProgress");
    assert.ok(statuses.some(t => t.includes("0/5本") && t.includes("保存済み 0本")), statuses.join("\n"));
    assert.ok(statuses.some(t => t.includes("1/5本") && t.includes("保存済み 1本")), statuses.join("\n"));
    assert.match(statuses.at(-1), /5\/5本 完了.*保存済み 1本.*保存不要 2本.*取り込み失敗 1本.*保存未完了 1本/);
    const persisted = await evaluate(`import('/src/storage/localDb.ts').then(async db => (await db.loadAllLocalData()).clips.filter(c => c.clipVideoBlob).map(c => c.id).sort())`);
    assert.deepEqual(persisted,["good.mp4-0","good.mp4-1","partial.mp4-0"]);
    console.log("PASS 5-file mobile UI: " + statuses.join(" -> ") + "; 3 expected clips persisted in IndexedDB");
  } finally { ws.close(); }
} finally {
  browser.kill();
  await app.close();
  if (browser.exitCode === null && browser.signalCode === null) await new Promise(resolve => browser.once("exit", resolve));
  rmSync(profile,{recursive:true,force:true});
}
