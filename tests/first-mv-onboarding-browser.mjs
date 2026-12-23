import assert from "node:assert/strict";
import { spawn } from "node:child_process";
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { createServer } from "vite";

// Chrome exercises the actual first-use UI, import queue, scroll, and IndexedDB.
// Deterministic media stubs control callback order; model/codec fidelity is out of scope.
const app = await createServer({
  server: {host: "127.0.0.1", port: 4429, strictPort: true},
  plugins: [{
    name: "first-mv-fixtures",
    enforce: "pre",
    load(id) {
      if (id.endsWith("/src/audio/extractor.ts")) return `
        export async function warmYamnet() {}
        export const encodeMonoWavUrl = () => URL.createObjectURL(new Blob(["audio"], {type:"audio/wav"}));
        export async function extractBabyVoicesFromVideo(file, progress, existing, handle, denoise, fast) {
          const id = file.name;
          window.extractCalls.push(id);
          progress?.("音声を解析中");
          if (id === "silent-fast.mp4" && !fast) await window.releaseTail.promise;
          if (id === "one.mp4") await window.releaseVoice.promise;
          if (id === "tail-0.mp4") await window.releaseTail.promise;
          if (id === "fail.mp4") throw new Error("synthetic invalid video");
          const video = {id,name:id,file,objectUrl:URL.createObjectURL(file),durationSec:30,dateLabel:""};
          const types = id === "late.mp4" && !fast ? [["baby","approved"]]
            : id === "quota.mp4" ? Array(5).fill(["baby","approved"])
            : id === "four.mp4" ? Array(4).fill(["baby","approved"]).concat([["family","approved"],["baby","excluded"]])
            : id === "one.mp4" ? [["baby","approved"]] : [];
          const clips = types.map(([speakerType,status],i)=>({
            id:id+"-"+i,videoId:id,videoName:id,dateLabel:"",
            startSec:i,endSec:i+1,durationSec:1,trimOffsetSec:0,
            category:"babble",score:1,speakerType,status,pcm:new Float32Array(10),
            sampleRate:48000,wavUrl:encodeMonoWavUrl(),
          }));
          return {video,clips};
        }
      `;
      if (id.endsWith("/src/audio/composer.ts")) return `
        import {fetchCompositionAudio} from "/src/audio/compositionAssets.ts";
        export const BAND_PRESETS=[], SELECTABLE_NURSERY_MELODIES=[], RAP_PATTERNS=[], RAP_STYLES=[];
        export async function composeBabyRapInBrowser(clips) {
          window.compositions.push(clips.map(({speakerType,status})=>[speakerType,status]));
          await window.releaseCompose.promise;
          if (window.testBackingFetch) await fetchCompositionAudio("/samples/drum_clap.mp3");
          if(window.simulateComposeFailure){window.simulateComposeFailure=false;throw new Error("synthetic compose failure");}
          return {
            id:"synthetic-"+window.compositions.length,title:"Synthetic first MV",durationSec:1,
            wavUrl:URL.createObjectURL(new Blob(["audio"],{type:"audio/wav"})),
            timeline:clips.map((clip)=>({clipId:clip.id,videoId:clip.videoId}))
          };
        }
        export const composeMelodySongInBrowser = composeBabyRapInBrowser;
      `;
      if (id.endsWith("/src/video/mvEncoder.ts")) return `
        import {setRecordedWebmDuration} from "/src/video/webmDuration.ts";
        export function resolveMvSources(song,videos) {return {song,videos};}
        export async function buildMvInBrowser(song,videos,progress) {
          progress(24,"動画を作成中 24%");
          await window.releaseEncode.promise;
          progress(79,"動画を作成中 79%");
          if(window.simulateVideoFailure) throw new Error("synthetic MV encoding failure");
          const canvas = document.createElement("canvas");
          canvas.width=96; canvas.height=54;
          const ctx = canvas.getContext("2d");
          const stream=canvas.captureStream(10);
          const recorder=new MediaRecorder(stream,{mimeType:"video/webm"});
          const chunks=[];
          const done=new Promise(resolve=>recorder.onstop=resolve);
          recorder.ondataavailable=e=>chunks.push(e.data);
          recorder.start();
          const begin=performance.now();
          const draw=()=>{
            ctx.fillStyle="#234865";
            ctx.fillRect(0,0,96,54);
            ctx.fillStyle="white";
            ctx.fillRect(Math.min(90,(performance.now()-begin)/5),14,6,26);
          };
          draw();
          const timer=setInterval(draw,50);
          await new Promise(r=>setTimeout(r,2200));
          clearInterval(timer);
          recorder.stop();
          await done;
          stream.getTracks().forEach(track=>track.stop());
          const clip=await setRecordedWebmDuration(new Blob(chunks,{type:"video/webm"}),2.2);
          return {url:URL.createObjectURL(clip),extension:"webm"};
        }
      `;
      if (id.endsWith("/src/video/clipVideoTrimmer.ts")) return `
        export async function trimClipVideosForMobile(url,clips) {return clips.map(c=>({...c,clipVideoBlob:new Blob(["video"]),clipVideoOffsetSec:0}));}
      `;
    }
  }],
});
const profile = mkdtempSync(join(tmpdir(), "bb-first-mv-chrome-"));
const browser = spawn(process.env.CHROME_BIN || "/Applications/Google Chrome.app/Contents/MacOS/Google Chrome", [
  "--headless=new", "--disable-gpu", "--remote-debugging-port=9489", "--user-data-dir="+profile, "about:blank",
], {stdio:"ignore"});
const wait = ms=>new Promise(resolve=>setTimeout(resolve,ms));
const poll = async (fn,label) => {
  let lastError;
  for(let i=0;i<150;i++){
    try {const value=await fn(); if(value) return value;}catch(error){lastError=error;}
    await wait(100);
  }
  throw new Error("Timed out: "+label,{cause:lastError});
};

try {
  await app.listen();
  const url = "http://127.0.0.1:4429";
  const wsUrl = await poll(async()=>(await(await fetch("http://127.0.0.1:9489/json/list")).json()).find(x=>x.type==="page")?.webSocketDebuggerUrl,"Chrome");
  const ws = new WebSocket(wsUrl);
  try {
    await new Promise((resolve,reject)=>{ws.onopen=resolve;ws.onerror=reject;});
    const pending = new Map(); let id = 0;
    ws.onmessage=e=>{
      const m=JSON.parse(e.data); if(!m.id)return;
      const p=pending.get(m.id); pending.delete(m.id);
      if(m.error)p.reject(m.error); else p.resolve(m.result);
    };
    const send=(method,params={})=>new Promise((resolve,reject)=>{
      pending.set(++id,{resolve,reject}); ws.send(JSON.stringify({id,method,params}));
    });
    const evaluate=async expression=>{
      const r=await send("Runtime.evaluate",{expression,awaitPromise:true,returnByValue:true});
      if(r.exceptionDetails)throw new Error(r.exceptionDetails.exception?.description??r.exceptionDetails.text);
      return r.result.value;
    };
    await send("Network.setUserAgentOverride",{
      userAgent:"Mozilla/5.0 (Linux; Android 13; Pixel 7) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/140.0.0.0 Mobile Safari/537.36",
      platform:"Android",
    });
    await send("Emulation.setDeviceMetricsOverride",{width:412,height:820,deviceScaleFactor:1,mobile:true});
    await send("Emulation.setEmulatedMedia",{features:[{name:"prefers-reduced-motion",value:"reduce"}]});
    const visit = async () => {
      await send("Page.navigate",{url});
      await poll(()=>evaluate("document.body?.innerText.includes('まずは一曲作ってみよう')"),"first-MV CTA");
      await evaluate(`
        document.querySelector(".quality").open=true; [...document.querySelectorAll("button")].find(b=>b.innerText.includes("通常（高画質）"))?.click();document.querySelector(".quality").open=false;
        window.compositions = [];
        window.extractCalls = [];
        window.playerScrolls = [];
        const defer = () => {let release; const promise = new Promise(r => release=r); return {promise,release};};
        for(const name of ["releaseVoice","releaseCompose","releaseEncode","releaseTail"]) window[name]=defer();
        const scroll = Element.prototype.scrollIntoView;
        Element.prototype.scrollIntoView=function(options){
          if(this.matches("video.mv-video") || this.querySelector("video.mv-video")) window.playerScrolls.push(this.tagName);
          return scroll.call(this,options);
        };
      `);
    };
    await visit();
    assert.match(await evaluate("document.body.innerText"),/5件|5個/);
    const shot = async name => {
      const dir=process.env.BABYBEAT_TEST_SCREENSHOTS;
      if(!dir) return;
      mkdirSync(dir,{recursive:true});
      const {data}=await send("Page.captureScreenshot",{format:"png",captureBeyondViewport:false});
      writeFileSync(join(dir,name+".png"),Buffer.from(data,"base64"));
    };
    await poll(()=>evaluate("Boolean(document.querySelector('[data-testid=first-mv-select-videos]:not(:disabled)'))"),"enabled picker");
    assert.equal(await evaluate("document.querySelector('.first-mv-card .importing-bar-track, .first-mv-card .importing-live-pct, .first-mv-card .importing-live-meta')"),null);
    assert.equal(await evaluate("document.querySelector('[data-testid=first-mv-select-folder]').getBoundingClientRect().bottom <= innerHeight"),true);
    await shot("01-first-mv-cta");
    const cta = await evaluate(`(() => {
      const cta=document.querySelector('[data-testid=first-mv-select-videos]');
      let picker = null;
      const nativePicker=window.showOpenFilePicker;
      window.showOpenFilePicker=undefined;
      const native=HTMLInputElement.prototype.click;
      HTMLInputElement.prototype.click=function() {
        if(this.type==="file" && this.accept){picker={multiple:this.multiple,accept:this.accept};return;}
        return native.call(this);
      };
      try { cta.click(); } finally {HTMLInputElement.prototype.click=native; window.showOpenFilePicker=nativePicker;}
      return picker;
    })()`);
    assert.deepEqual(cta,{multiple:true,accept:"video/*"},"CTA opens the multi-video picker");
    const pick=names=>evaluate(`(() => {
      const input=document.querySelector('input[type=file][accept]');
      const transfer=new DataTransfer();
      for(const name of ${JSON.stringify(names)}) transfer.items.add(new File(["unique fixture "+name],name,{type:"video/mp4"}));
      input.files=transfer.files;
      input.dispatchEvent(new Event("change",{bubbles:true}));
    })()`);
    const meterExpr = "document.querySelector('[data-testid=first-mv-progress]')";
    await evaluate(`window.meterSamples=[];
      new MutationObserver(()=>{
        const bar = ${meterExpr};
        if(!bar) return;
        const value=Number(bar.getAttribute("aria-valuenow"));
        if(window.firstMeter && bar!==window.firstMeter) window.meterReplaced=true;
        window.firstMeter??=bar;
        if(window.meterSamples.at(-1)!==value)window.meterSamples.push(value);
      }).observe(document.body,{subtree:true,childList:true,attributes:true,characterData:true});`);
    await pick(["four.mp4","fail.mp4","one.mp4",...Array.from({length:97},(_,i)=>"tail-"+i+".mp4"),"four.mp4"]);
    await poll(()=>evaluate("window.extractCalls.includes('one.mp4')"),"4 voices processed before last approval");
    assert.deepEqual(await evaluate("window.compositions"),[],"family and excluded clips don't reach 5");
    assert.match(await evaluate("document.body.innerText"),/4\s*(?:\/\s*5|件|個)/);
    await evaluate("window.releaseVoice.release()");
    const sample=await poll(()=>evaluate("window.compositions[0]"),"composition begins with 5 approved baby voices");
    assert.equal(sample.length,5);
    assert.ok(sample.every(([type,status])=>type==="baby"&&status==="approved"));
    assert.equal(await evaluate("window.extractCalls.length"),3,"remaining 97 files pause while composing");
    await evaluate("window.releaseCompose.release()");
    await poll(()=>evaluate("document.body.innerText.includes('動画を作成中 24%')"),"MV encoding progress");
    assert.equal(await evaluate("document.querySelectorAll('[role=progressbar]').length"),1);
    assert.equal(await evaluate("Boolean(window.meterReplaced)"),false,"same primary progress DOM node");
    const values = await evaluate("window.meterSamples");
    assert.ok(values.length>=3 && values.every((v,i)=>i===0||v>=values[i-1]),JSON.stringify(values));
    await evaluate("window.releaseEncode.release()");
    await poll(()=>evaluate(`(() => {
      const video=document.querySelector('video.mv-video');
      if(!video || video.readyState<1 || !video.videoWidth)return false;
      const bounds=video.getBoundingClientRect();
      return bounds.top>=0 && bounds.bottom<=innerHeight && bounds.top<innerHeight && bounds.height>0;
    })()`),"finished MV player fully in viewport");
    await poll(()=>evaluate("window.extractCalls.includes('tail-0.mp4')"),"background queue resumes");
    assert.equal(await evaluate(`Boolean(${meterExpr})`),false,"onboarding is gone immediately when the first MV is playable");
    const openImport = () => poll(()=>evaluate(`(() => {
      const button=[...document.querySelectorAll(".nav-tab")].find(b=>b.textContent.includes("取り込み"));
      if(!button) return false;
      button.click();
      return true;
    })()`),"open normal import tab");
    await openImport();
    const fileMeter = "document.querySelector('[data-testid=video-import-progress]')";
    await poll(()=>evaluate(`Boolean(${fileMeter})`),"ordinary import gauge on return to the ingest tab");
    assert.equal(await evaluate(`Boolean(${meterExpr})`),false,"going back during import must not resurrect onboarding");
    assert.equal(await evaluate(`${fileMeter}.getAttribute('aria-label')`),"通常取り込み");
    assert.equal(await evaluate(`${fileMeter}.getAttribute('aria-valuetext')`),"3/101本 処理済み","count includes the failure, excludes the blocked fourth video");
    assert.equal(await evaluate(`${fileMeter}.getAttribute('aria-valuenow')`),"2");
    await shot("03-post-first-mv-import");
    await evaluate(`[...document.querySelectorAll(".nav-tab")].find(b=>b.innerText.includes("アルバム")).click()`);
    await evaluate("window.releaseTail.release()");
    await poll(()=>evaluate("window.extractCalls.length===100"),"all remaining files analyzed");
    await poll(()=>evaluate("document.body.innerText.includes('fail.mp4')"),"prior failed file is reported");
    await poll(()=>evaluate("Boolean([...document.querySelectorAll('[role=progressbar]')].find(b=>b.getAttribute('aria-valuetext')==='101/101本 処理済み' && b.getAttribute('aria-valuenow')==='100'))"),"including duplicate skip, all 101 inputs finish");
    assert.equal(await evaluate("window.playerScrolls.length"),1,"no repeat scroll when queue completes");
    if(process.env.BABYBEAT_TEST_SCREENSHOTS){
      await evaluate(`(() => {
        const video=document.querySelector("video.mv-video");
        if(!Number.isFinite(video.duration)) throw new Error("Fixture duration is invalid");
        video.pause();
        return new Promise(resolve=>{
          video.addEventListener("seeked",resolve,{once:true});
          video.currentTime=.35;
        });
      })()`);
      await shot("02-first-mv-player");
    }
    assert.equal(await evaluate("window.compositions.length"),1);
    await send("Page.reload");
    await poll(()=>evaluate("document.body?.innerText.includes('Synthetic first MV')"),"returning user sees original song");
    assert.equal(await evaluate("Boolean(document.querySelector('[data-testid=first-mv-progress]'))"),false);
    await openImport();
    assert.equal(await evaluate(`Boolean(${meterExpr})`),false,"warm reload and then import tab still shows regular intake");
    await evaluate("document.querySelector('[aria-label=設定を開く]').click();window.confirm=()=>true");
    await evaluate(`(() => {
      document.querySelector(".danger-zone").open=true;
      document.querySelector(".danger-check input").click();
      [...document.querySelectorAll("button")].find(x=>x.innerText.includes("全データを消去する")).click();
    })()`);
    await poll(()=>evaluate(`!${meterExpr} && document.body.innerText.includes('保存データをすべてクリア')`),"explicit full reset can start onboarding again");
    await visit();
    await pick(["fail.mp4"]);
    await poll(()=>evaluate("document.body.innerText.includes('動画を取り込めませんでした')"),"unreadable batch");
    assert.equal(await evaluate("document.body.innerText.includes('赤ちゃんの声が見つかりませんでした')"),false);
    await pick(["empty.mp4"]);
    await poll(()=>evaluate("document.body.innerText.includes('empty.mp4') && Boolean(document.querySelector('[data-testid=first-mv-select-videos]:not(:disabled)'))"),"zero voices");
    assert.equal(await evaluate("window.compositions.length"),0);
    assert.equal(await evaluate("document.body.innerText.includes('赤ちゃんの動画を追加する') && document.body.innerText.includes('赤ちゃんの声が見つかりませんでした')"),true);
    await shot("04-no-voices");
    await evaluate("window.simulateComposeFailure=true;window.releaseCompose.release();window.releaseEncode.release()");
    await pick(["four.mp4"]);
    await poll(()=>evaluate("document.body.innerText.includes('最初のMVを再作成')"),"last-file threshold attempts composition; failure offers retry");
    assert.equal(await evaluate("window.compositions.length"),1);
    await evaluate(`[...document.querySelectorAll(".nav-tab")].find(b=>b.innerText.includes("声の整理")).click()`);
    await openImport();
    await evaluate(`[...document.querySelectorAll("button")].find(x=>x.innerText.includes("最初のMVを再作成")).click()`);
    await poll(()=>evaluate("Boolean(document.querySelector('video.mv-video'))"),"manual retry after first-MV error");
    assert.equal(await evaluate("window.compositions.length"),2);
    // A visible player precedes the async song write. Do not race the
    // isolated next fixture against that write when clearing IndexedDB.
    await poll(()=>evaluate("import('/src/storage/localDb.ts').then(async db=>(await db.loadAllLocalData()).songs.length===1)"),"retry song persisted");
    await evaluate("import('/src/storage/localDb.ts').then(db=>db.clearAllLocalData())");
    await visit();
    await evaluate("window.simulateVideoFailure=true;window.releaseVoice.release();window.releaseCompose.release();window.releaseEncode.release()");
    await pick(["one.mp4"]);
    await poll(()=>evaluate("document.querySelector('.nav-tab.active')?.innerText.includes('アルバム') && document.body.innerText.includes('音声の作曲は完了しました')"),"audio-only composition is still a successful first song");
    await openImport();
    assert.equal(await evaluate(`Boolean(${meterExpr})`),false,"audio-only success exits onboarding");
    for(const names of [["quota.mp4","one.mp4"],["four.mp4","one.mp4"],["late.mp4"]]){
      await evaluate("import('/src/storage/localDb.ts').then(db=>db.clearAllLocalData())");
      await visit();
      await evaluate(`
        window.releaseVoice.release();
        const put=IDBObjectStore.prototype.put;
        IDBObjectStore.prototype.put=function(v,...args){
          if(this.name==="clips" && v.videoId==="quota.mp4") throw new DOMException("synthetic quota","QuotaExceededError");
          return put.call(this,v,...args);
        };
      `);
      if(names.includes("late.mp4")) await evaluate(`document.querySelector('.quality').open=true; [...document.querySelectorAll('button')].find(b=>b.innerText.includes('標準画質')).click()`);
      await pick(names);
      const n=await poll(()=>evaluate("window.compositions[0]?.length"),"auto-create "+names);
      assert.equal(n,names.includes("four.mp4")?5:1);
      assert.equal(await evaluate("window.compositions.length"),1);
      await evaluate("window.simulateComposeFailure=true;window.releaseCompose.release()");
      await poll(()=>evaluate("document.body.innerText.includes('最初のMVを再作成')"),"settle before next test");
    }
    await evaluate("import('/src/storage/localDb.ts').then(db=>db.clearAllLocalData())");
    await visit();
    await evaluate(`document.querySelector('.quality').open=true; [...document.querySelectorAll('button')].find(b=>b.innerText.includes('標準画質')).click()`);
    await pick(["silent-fast.mp4"]);
    await poll(()=>evaluate("document.body.innerText.includes('通常モードで声を確認中です')"),"normal scan pending");
    assert.equal(await evaluate("document.body.innerText.includes('赤ちゃんの声が見つかりませんでした')"),false);
    await evaluate("window.releaseTail.release()");
    await poll(()=>evaluate("document.body.innerText.includes('赤ちゃんの声が見つかりませんでした')"),"both scans silent");
    assert.equal(await evaluate("document.body.innerText.includes('通常取り込みを再試行') || Boolean(document.querySelector('[role=progressbar]'))"),false);
    await evaluate("import('/src/storage/localDb.ts').then(db=>db.clearAllLocalData())");
    await visit();
    await evaluate(`
      window.releaseVoice.release();window.releaseCompose.release();window.releaseEncode.release();
      window.testBackingFetch=true;
      window.fixtureOffline=true;
      window.fixtureFetchAttempts=0;
      Object.defineProperty(navigator,'onLine',{configurable:true,get:()=>!window.fixtureOffline});
      const nativeFetchForAssetTest=window.fetch;
      window.fetch=(url,init)=>{
        if(url==='/samples/drum_clap.mp3'){
          window.fixtureFetchAttempts++;
          if(window.fixtureOffline) return Promise.reject(new TypeError('Failed to fetch'));
        }
        return nativeFetchForAssetTest(url,init);
      };
    `);
    await pick(["four.mp4","one.mp4","tail-0.mp4","last.mp4"]);
    await poll(()=>evaluate("document.body.innerText.includes('伴奏用の音源を読み込めませんでした') && window.extractCalls.includes('tail-0.mp4')"),"typed asset failure releases importing while offline").catch(async e=>{console.error(await evaluate("JSON.stringify({text:document.body.innerText, calls:window.extractCalls, jobs:window.compositions, fetches:window.fixtureFetchAttempts, offline:window.fixtureOffline})"));throw e;});
    assert.equal(await evaluate("window.fixtureFetchAttempts"),1,"no in-place retry offline");
    assert.equal(await evaluate("document.body.innerText.includes('Failed to fetch')"),false);
    assert.equal(await evaluate("import('/src/storage/localDb.ts').then(async db=>(await db.loadAllLocalData()).clips.length)"),7,"saved clips survive accompaniment failure");
    await evaluate("window.fixtureOffline=false;window.dispatchEvent(new Event('online'))");
    await new Promise(r=>setTimeout(r,300));
    assert.equal(await evaluate("window.compositions.length"),1,"no restart until extraction relinquishes the queue");
    await evaluate("window.releaseTail.release()");
    await poll(()=>evaluate("Boolean(document.querySelector('video.mv-video'))"),"only one deferred first composition after recovery");
    assert.equal(await evaluate("window.compositions.length"),2);
    assert.equal(await evaluate("window.fixtureFetchAttempts"),2);
    console.log("PASS offline accompaniment failure retains saved voices, resumes importing, and composes once when online and idle");
    console.log("PASS idle, folder visible, failed import, normal zero and fast zero after normal scan");
    console.log("PASS 1 voice after quota failure, 5 on final file and first voice during normal upgrade");
    console.log("PASS short batch, final-file threshold, recoverable composition failure, and returning user.");
    console.log("PASS first MV mobile: CTA, 5 approved baby voices from 2 files, 100-file queue pauses/resumes, one monotonic bar, completed player scrolled once.");
  } finally {ws.close();}
} finally {
  browser.kill();
  await app.close();
  if(browser.exitCode===null && browser.signalCode===null) await new Promise(resolve=>browser.once("exit",resolve));
  rmSync(profile,{recursive:true,force:true});
}
