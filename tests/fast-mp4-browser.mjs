import assert from "node:assert/strict";
import { spawn, execFileSync } from "node:child_process";
import { mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { build, preview } from "vite";

// Requires Chrome with H.264 WebCodecs plus ffmpeg/ffprobe. No private media.
const outDir = mkdtempSync(join(tmpdir(), "bb-mp4-"));
await build({publicDir:false, build:{outDir, rollupOptions:{
  input:{encoder:"src/video/mvEncoder.ts", trim:"src/video/clipVideoTrimmer.ts"},
  preserveEntrySignatures:"strict", output:{entryFileNames:"[name].js"},
}}});
writeFileSync(join(outDir,"index.html"), "<!doctype html><title>MV test</title>");
execFileSync("ffmpeg",["-loglevel","error","-f","lavfi","-i","testsrc2=size=1280x720:rate=30:duration=3",
  "-c:v","libx264","-preset","veryfast",join(outDir,"fixture.mp4")]);
const app = await preview({build:{outDir}, preview:{host:"127.0.0.1", port:4414, strictPort:true}});
const profile = mkdtempSync(join(tmpdir(), "bb-mp4-"));
const chrome = spawn(process.env.CHROME_BIN || "/Applications/Google Chrome.app/Contents/MacOS/Google Chrome", [
  "--headless=new", "--autoplay-policy=no-user-gesture-required", "--remote-debugging-port=9485", "--user-data-dir="+profile, "about:blank",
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
    await send("Emulation.setUserAgentOverride", {userAgent:"Mozilla/5.0 (Linux; Android 16) Chrome/140 Mobile"});
    await send("Emulation.setDeviceMetricsOverride", { width: 412, height: 820, deviceScaleFactor: 1, mobile: true });
    await send("Emulation.setFocusEmulationEnabled", { enabled: true });
    await send("Runtime.enable");
    await send("Page.navigate", { url: "http://127.0.0.1:4414" });
    await poll(() => evaluate("location.port === '4414' && document.readyState === 'complete'"), "test page");
    const result = await evaluate(`(async () => {
      const {buildMvInBrowser} = await import("/encoder.js");
      // Exercise Android's missing native AAC encoder even on a desktop with AAC.
      Object.defineProperty(window, "AudioEncoder", {value:undefined, configurable:true});
      const file = new File([await (await fetch("/fixture.mp4")).blob()], "fixture.mp4", {type:"video/mp4"});
      const source = {id:"a", name:file.name, file, durationSec:3, objectUrl:URL.createObjectURL(file)};
      const audioBuffer = new AudioBuffer({length:96000, sampleRate:48000, numberOfChannels:2});
      for (let i=0; i<audioBuffer.length; i++) audioBuffer.getChannelData(0)[i] = 0.2*Math.sin(i*0.05);
      const event = {videoId:"a", clipId:"x", tSec:0, durSec:1, sourceStartSec:1};
      const song = {createdAt:1, durationSec:2, audioBuffer, fastMode:true, mvLayout:"single",
        timeline:[event, {...event, tSec:0.2, kind:"melody_voice"}, {...event, tSec:1, sourceStartSec:0}]};
      const mv = await buildMvInBrowser(song,[source]);
      const video = document.createElement("video");
      video.src = mv.url;
      video.muted = true;
      const ended = new Promise((resolve,reject) => { video.onended=resolve; video.onerror=()=>reject(video.error.message); });
      await video.play();
      await ended;
      const data = await new Promise(resolve=>{
        const reader=new FileReader();
        reader.onload=()=>resolve(reader.result.split(",")[1]);
        fetch(mv.url).then(r=>r.blob()).then(blob=>reader.readAsDataURL(blob));
      });
      const {trimClipVideosForMobile} = await import("/trim.js");
      const [clip] = await trimClipVideosForMobile(source.objectUrl,
        [{startSec:0.4, trimOffsetSec:0, durationSec:1.4}], undefined, {fastMode:true});
      const snippet = await new Promise(resolve=>{
        const reader = new FileReader();
        reader.onload=()=>resolve(reader.result.split(",")[1]);
        reader.readAsDataURL(clip.clipVideoBlob);
      });
      const restored = await buildMvInBrowser(song,[{...source, file:undefined, objectUrl:clip.clipVideoUrl, durationSec:2.5}]);
      // A two-second snippet starts at source second 1. Only the first
      // shot is covered. The second must go back to the original.
      const [partial] = await trimClipVideosForMobile(source.objectUrl,
        [{videoId:"a",startSec:1.4,trimOffsetSec:0,durationSec:1}], undefined,
        {fastMode:true,sourceFile:file});
      const mixed = await buildMvInBrowser({...song,videoFit:"crop"}, [source], undefined,
        () => [{...partial,clipVideoBlob:new Blob(["corrupt"])},partial]);
      const mixedData = await new Promise(resolve=>{
        const reader = new FileReader();
        reader.onload=()=>resolve(reader.result.split(",")[1]);
        fetch(mixed.url).then(r=>r.blob()).then(blob=>reader.readAsDataURL(blob));
      });
      const high = await buildMvInBrowser({...song,fastMode:false},[source]);
      const highVideo = document.createElement("video");
      highVideo.src = high.url;
      await new Promise((resolve,reject)=>{highVideo.onloadedmetadata=resolve;highVideo.onerror=reject});
      if (highVideo.videoWidth!==540 || !high.method.includes("高速MP4")) throw Error("slow or reduced-quality export");
      const fallback = await buildMvInBrowser(song,[{...source,file:new File([], "bad.mp4")}]);
      return {mixed:mixed.method, mixedData, method:mv.method, restored:restored.method, fallback:fallback.method, data, snippet};
    })()`);
    assert.equal(result.method, "高速MP4（ソフトウェアAAC）");
    assert.match(result.mixed,/保存映像を50%使用/);
    const mixedPath = join(outDir,"mixed.mp4");
    writeFileSync(mixedPath,Buffer.from(result.mixedData,"base64"));
    const mixedVideo = JSON.parse(execFileSync("ffprobe", ["-v","error","-show_streams","-of","json",mixedPath])).streams.find(s=>s.codec_name==="h264");
    assert.equal(+mixedVideo.nb_frames,48);
    assert.equal(mixedVideo.avg_frame_rate,"24/1");
    assert.equal(result.restored, result.method);
    assert.equal(result.fallback, "互換録画（実時間）");
    const snippet = join(outDir,"snippet.mp4");
    writeFileSync(snippet, Buffer.from(result.snippet,"base64"));
    const [trim] = JSON.parse(execFileSync("ffprobe", ["-v","error","-show_streams","-of","json",snippet])).streams;
    assert.equal(+trim.nb_frames,60);
    assert.ok(Math.abs(+trim.duration-2.5)<0.03);
    const output = join(outDir,"output.mp4");
    writeFileSync(output, Buffer.from(result.data,"base64"));
    const {streams} = JSON.parse(execFileSync("ffprobe", ["-v","error","-show_streams","-of","json",output]));
    const video = streams.find(s=>s.codec_name==="h264");
    const audio = streams.find(s=>s.codec_name==="aac");
    const hashes = execFileSync("ffmpeg", ["-v","error","-i",output,"-map","0:v","-f","framemd5","-"], {encoding:"utf8"})
      .split("\n").filter(line=>line.startsWith("0,")).map(line=>line.split(",").at(-1));
    assert.ok(new Set(hashes).size >= 36,"moving images, not frozen frames");
    assert.equal(video.width,360);
    assert.equal(video.height,360);
    assert.equal(+video.nb_frames,48);
    assert.equal(video.avg_frame_rate,"24/1");
    assert.equal(+video.duration,2);
    assert.ok(Math.abs(+audio.duration-2)<0.03);
    assert.equal(audio.channels,2);
    console.log("Fast MP4, playback, frame count, audio sync and recorder fallback passed");
  } finally { ws.close(); }
} finally {
  chrome.kill();
  app.httpServer.close();
  rmSync(outDir, {recursive:true, force:true});
  if (chrome.exitCode === null && chrome.signalCode === null) await new Promise(resolve => chrome.once("exit", resolve));
  rmSync(profile, { recursive: true, force: true });
}
