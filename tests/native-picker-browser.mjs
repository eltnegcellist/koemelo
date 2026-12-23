import assert from "node:assert/strict";
import { spawn } from "node:child_process";
import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { createServer } from "vite";

const app = await createServer({
  server: { host: "127.0.0.1", port: 4414, strictPort: true },
  plugins: [{
    name: "native-picker-fixtures",
    enforce: "pre",
    transformIndexHtml() {
      return [{ tag: "script", injectTo: "head-prepend", children: `
        window.pickerCalls = [];
        const deferred = kind => new Promise((resolve, reject) => {
          window.pickerCalls.push(kind);
          window.pickerResult = {resolve, reject};
        });
        window.showDirectoryPicker = () => deferred("folder");
        window.showOpenFilePicker = () => deferred("video");
        window.folderButton = () => [...document.querySelectorAll("button")].find(b=>b.innerText.includes("フォルダから選ぶ"));
        window.videoButton = () => document.querySelector('[data-testid=first-mv-select-videos]');
        window.stubFallback = () => {
          window.showDirectoryPicker = undefined;
          window.showOpenFilePicker = undefined;
          const click = HTMLInputElement.prototype.click;
          HTMLInputElement.prototype.click = function(){
            if (this.type !== "file") return click.call(this);
            window.pickerCalls.push(this.hasAttribute("webkitdirectory") ? "fallback-folder" : "fallback-video");
            window.fallbackInput = this;
          };
        };
      ` }];
    },
    load(id) {
      if (id.endsWith("/src/audio/extractor.ts")) return `
        export async function warmYamnet() {}
        export const encodeMonoWavUrl = () => "";
        export const encodeStereoWavUrl = encodeMonoWavUrl;
        export async function extractBabyVoicesFromVideo(file, _p, _id, handle) {
          return {video:{id:file.name,file,handle,name:file.name,durationSec:3,dateLabel:"2026.12.19",objectUrl:URL.createObjectURL(file)},clips:[]};
        }
      `;
    },
  }],
});
const profile = mkdtempSync(join(tmpdir(), "bb-native-picker-"));
const chrome = spawn(process.env.CHROME_BIN || "/Applications/Google Chrome.app/Contents/MacOS/Google Chrome", [
  "--headless=new", "--disable-gpu", "--remote-debugging-port=9485", "--user-data-dir="+profile, "about:blank",
], { stdio: "ignore" });
const wait = ms => new Promise(resolve => setTimeout(resolve, ms));
async function poll(fn, label) {
  for (let i = 0; i < 100; i++) {
    const result = await fn().catch(() => false);
    if (result) return result;
    await wait(100);
  }
  throw new Error("Timed out: " + label);
}

try {
  await app.listen();
  const url = await poll(async () => (await (await fetch("http://127.0.0.1:9485/json/list")).json())
    .find(t => t.type === "page")?.webSocketDebuggerUrl, "Chrome debugger");
  const ws = new WebSocket(url);
  try {
    await new Promise((resolve, reject) => { ws.onopen = resolve; ws.onerror = reject; });
    const pending = new Map();
    let id = 0;
    ws.onmessage = event => {
      const response = JSON.parse(event.data);
      if (response.method === "Runtime.exceptionThrown") {
        const details = response.params.exceptionDetails;
        console.error(details.exception?.description ?? details.text);
      }
      if (!response.id) return;
      const callbacks = pending.get(response.id);
      pending.delete(response.id);
      if (response.error) callbacks.reject(response.error); else callbacks.resolve(response.result);
    };
    function send(method, params = {}) {
      return new Promise((resolve, reject) => {
        pending.set(++id, { resolve, reject });
        ws.send(JSON.stringify({ id, method, params }));
      });
    }
    async function evaluate(expression) {
      const result = await send("Runtime.evaluate", { expression, awaitPromise: true, returnByValue: true });
      if (result.exceptionDetails) throw new Error(result.exceptionDetails.exception?.description ?? result.exceptionDetails.text);
      return result.result.value;
    }

    await send("Network.setUserAgentOverride", {
      userAgent: "Mozilla/5.0 (Linux; Android 13; Pixel 7) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/140.0.0.0 Mobile Safari/537.36",
      platform: "Android",
    });
    await send("Emulation.setDeviceMetricsOverride", { width: 412, height: 820, deviceScaleFactor: 1, mobile: true });
    await send("Emulation.setFocusEmulationEnabled", { enabled: true });
    await send("Runtime.enable");
    await send("Page.navigate", { url: "http://127.0.0.1:4414" });
    await poll(() => evaluate("Boolean(window.folderButton?.() && window.videoButton?.())"), "first import controls");
    await evaluate(`document.querySelector(".quality").open=true;[...document.querySelectorAll("button")].find(b=>b.innerText.includes("通常（高画質）")).click()`);

    // The shared lock must apply even before React's busy render.
    await evaluate("window.folderButton().click(); window.folderButton().click(); window.videoButton().click()");
    assert.deepEqual(await evaluate("window.pickerCalls"), ["folder"]);
    await poll(() => evaluate("window.folderButton().disabled && window.videoButton().disabled"), "both launchers locked");
    await evaluate(`window.pickerResult.reject(new DOMException("user cancelled", "AbortError"))`);
    await poll(() => evaluate("!window.folderButton().disabled && !window.videoButton().disabled"), "lock released after cancel");
    assert.equal(await evaluate("Boolean(document.querySelector('.alert-error'))"), false);
    await evaluate("window.folderButton().click()");
    await evaluate(`window.pickerResult.reject(new DOMException("Failed to execute 'showDirectoryPicker' on 'Window': File picker already active.", "NotAllowedError"))`);
    await poll(() => evaluate("document.querySelector('.alert-error')?.innerText.includes('先に開いている画面を閉じて')"), "already-active recovery");
    assert.doesNotMatch(await evaluate("document.querySelector('.alert-error').innerText"), /NotAllowedError|showDirectoryPicker/);
    await evaluate("window.videoButton().click(); window.folderButton().click()");
    assert.deepEqual(await evaluate("window.pickerCalls"), ["folder", "folder", "video"]);
    await evaluate(`(async () => {
      const dir = await navigator.storage.getDirectory();
      const handle = await dir.getFileHandle("native.mp4",{create:true});
      const stream = await handle.createWritable(); await stream.write("synthetic media"); await stream.close();
      window.pickerResult.resolve([handle]);
    })()`);
    await poll(() => evaluate("document.body.innerText.includes('native.mp4') && !window.folderButton().disabled"), "native import after recovery");
    assert.equal(await evaluate("Boolean(document.querySelector('.alert-error'))"), false);

    // The input fallback is still shared across folder and video; cancellation
    // and a successful selection release it without launching another chooser.
    await evaluate("window.stubFallback(); window.folderButton().click(); window.videoButton().click()");
    assert.deepEqual(await evaluate("window.pickerCalls.slice(-1)"), ["fallback-folder"]);
    await evaluate(`window.fallbackInput.dispatchEvent(new Event("cancel",{bubbles:true}))`);
    await poll(() => evaluate("!window.videoButton().disabled"), "fallback cancel releases lock");
    await evaluate("window.folderButton().click(); window.dispatchEvent(new Event('focus'))");
    assert.equal(await evaluate("window.videoButton().disabled"), true, "focus alone cannot unlock the fallback");
    await evaluate("window.dispatchEvent(new Event('blur')); window.dispatchEvent(new Event('focus'))");
    await poll(() => evaluate("!window.videoButton().disabled"), "fallback releases after a round trip when cancel is omitted");
    await evaluate("window.videoButton().click(); window.folderButton().click()");
    assert.deepEqual(await evaluate("window.pickerCalls.slice(-3)"), ["fallback-folder", "fallback-folder", "fallback-video"]);
    await evaluate(`(() => {
      const files = new DataTransfer();
      files.items.add(new File(["other synthetic media"],"fallback.mp4",{type:"video/mp4"}));
      window.fallbackInput.files = files.files;
      window.fallbackInput.dispatchEvent(new Event("change",{bubbles:true}));
    })()`);
    await poll(() => evaluate("document.body.innerText.includes('fallback.mp4') && !window.videoButton().disabled"), "fallback import and unlock");
    assert.equal(await evaluate(`import("/src/storage/localDb.ts").then(async db=>(await db.loadAllLocalData()).videos.length)`), 2);
    // An unavailable provider entry must not discard either neighbour.
    await evaluate(`(async()=>{
      const root=await navigator.storage.getDirectory();
      const camera=await root.getDirectoryHandle("Camera",{create:true});
      window.camera=camera;
      window.addCamera=async name=>{
        const h=await camera.getFileHandle(name,{create:true});
        const w=await h.createWritable();await w.write(name);await w.close();return h;
      };
      const a=await addCamera("a.MP4"),b=await addCamera("b.mov");
      const lost=await addCamera("lost.mp4");await camera.removeEntry("lost.mp4");
      await addCamera("photo.jpg");
      window.showOpenFilePicker=async()=>[a,lost,b];
      window.videoButton().click();
    })()`);
    const count = 'import("/src/storage/localDb.ts").then(async db=>(await db.loadAllLocalData()).videos.length)';
    await poll(()=>evaluate("document.querySelector('.alert-error')?.textContent.includes('lost.mp4') && !window.videoButton().disabled"),"partial picker failure");
    assert.equal(await evaluate(count),4);
    await evaluate(`(async()=>{
      await addCamera("c.mp4");window.showDirectoryPicker=async()=>camera;
      window.folderButton().click();
    })()`);
    await poll(()=>evaluate("document.body.textContent.includes('c.mp4') && !window.folderButton().disabled"),"camera import");
    assert.equal(await evaluate(count),5);
    await evaluate(`(async()=>{
      await addCamera("d.mp4");
      [...document.querySelectorAll("button")].find(b=>b.textContent.includes("前回のフォルダ")).click();
    })()`);
    await poll(()=>evaluate("document.body.textContent.includes('d.mp4') && !window.folderButton().disabled"),"camera rescan");
    assert.equal(await evaluate(count),6);
    await evaluate(`[...document.querySelectorAll("button")].find(b=>b.textContent.includes("端末のファイル")).click()`);
    assert.equal(await evaluate("fallbackInput.multiple && !fallbackInput.accept && !fallbackInput.webkitdirectory"),true);
    await evaluate("fallbackInput.dispatchEvent(new Event('cancel'))");
    await evaluate(`(async()=>{
      for(let day=1;day<=31;day++) await addCamera("202612"+String(day).padStart(2,"0")+"_120000.mp4");
      const duplicate=await addCamera("20270101_120000.mp4");
      const w=await duplicate.createWritable();await w.write("d.mp4");await w.close();
      window.showDirectoryPicker=()=>{throw Error("should reuse folder")};
      document.querySelector("[data-testid=recent-videos]").click();
    })()`);
    await poll(()=>evaluate(count+" .then(n=>n===36 && !window.videoButton().disabled)"),"30 unique recent videos");
    const names=await evaluate('import("/src/storage/localDb.ts").then(async db=>(await db.loadAllLocalData()).videos.map(v=>v.name))');
    assert.ok(names.includes("20261231_120000.mp4") && names.includes("20261202_120000.mp4"));
    assert.ok(!names.includes("20261201_120000.mp4") && !names.includes("20270101_120000.mp4"));
    console.log("PASS newest 30, duplicate refill and previous directory");
    console.log("PASS camera folder, photos excluded, rescan, inaccessible single entry and alternate Android multi-select");
    console.log("PASS mobile Chrome: cross-launch lock, cancellation, already-active recovery, and native/fallback imports");
  } finally { ws.close(); }
} finally {
  chrome.kill();
  await app.close();
  if (chrome.exitCode === null && chrome.signalCode === null) await new Promise(resolve => chrome.once("exit", resolve));
  rmSync(profile, { recursive: true, force: true });
}
