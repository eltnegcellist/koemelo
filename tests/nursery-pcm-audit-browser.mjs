import {strict as assert} from "node:assert";
import {spawn} from "node:child_process";
import {mkdtempSync, readFileSync, rmSync} from "node:fs";
import {tmpdir} from "node:os";
import {join} from "node:path";
import {createServer} from "vite";

// Run: node tests/nursery-pcm-audit-browser.mjs [--all-keys | --melody-render]
// macOS Chrome by default; set CHROME_BIN to use another installation.
const app = await createServer({logLevel:"warn",server:{host:"127.0.0.1",port:0}});
const profile = mkdtempSync(join(tmpdir(),"bb-score-pcm-"));
let chrome, ws;
const wait = ms => new Promise(r=>setTimeout(r,ms));
const poll = async (fn, seconds) => {
  for (let i=0;i<seconds*10;i++) {
    try { const v=await fn(); if (v) return v; } catch(e) { if(i===seconds*10-1) throw e; }
    await wait(100);
  }
  throw Error("browser status timed out");
};
try {
  await app.listen();
  const port=app.httpServer.address().port;
  chrome=spawn(process.env.CHROME_BIN || "/Applications/Google Chrome.app/Contents/MacOS/Google Chrome", [
    "--headless=new","--disable-gpu","--autoplay-policy=no-user-gesture-required",
    "--remote-debugging-port=0","--user-data-dir="+profile,"about:blank"
  ],{stdio:"ignore"});
  const debugPort=await poll(()=>readFileSync(join(profile,"DevToolsActivePort"),"utf8").split("\n")[0],10);
  const pages=await poll(async()=>await (await fetch(`http://127.0.0.1:${debugPort}/json/list`)).json(),10);
  ws=new WebSocket(pages.find(x=>x.type==="page").webSocketDebuggerUrl);
  await new Promise((ok,bad)=>{ws.onopen=ok;ws.onerror=bad});
  let id=0;
  const pending=new Map();
  ws.onmessage=e=> {
    const evt=JSON.parse(e.data);
    const p=pending.get(evt.id);
    if (!p) return;
    pending.delete(evt.id); clearTimeout(p.timer);
    evt.error ? p.bad(Error(evt.error.message)) : p.ok(evt.result);
  };
  const cdp=(method,params={})=>new Promise((ok,bad)=>{
    const n=++id;
    const timer=setTimeout(()=>{pending.delete(n);bad(Error(method+" timeout"));},10000);
    pending.set(n,{ok,bad,timer});ws.send(JSON.stringify({id:n,method,params}));
  });
  const allKeys = process.argv.includes("--all-keys");
  const melodyRender = process.argv.includes("--melody-render");
  await cdp("Page.navigate",{url:`http://127.0.0.1:${port}/tests/${melodyRender ? "melody-render" : "nursery-pcm-audit"}.html${allKeys ? "?allKeys=1" : ""}`});
  let last="";
  const status=await poll(async()=>{
    const res=await cdp("Runtime.evaluate",{expression:"document.querySelector('#result')?.textContent",returnByValue:true});
    const value=res.result.value;
    if (value && value!==last && value.startsWith("RUNNING ")) console.error(value);
    last=value;
    return value && !value.startsWith("RUNNING") ? value : null;
  },allKeys?300:120);
  assert.match(status,/^PASS /,status);
  const rows=JSON.parse(status.slice(5));
  if (melodyRender) {
    console.log(JSON.stringify(rows,null,2));
  } else {
    assert.equal(new Set(rows.map(r=>r.keySemitones)).size,4,"four real key transpositions");
    assert.equal(new Set(rows.filter(r=>r.song!=="__audit_subdivisions").map(r=>r.song)).size,13,"audit all selectable song scores");
    assert.equal(rows.filter(r=>r.song==="__audit_subdivisions").length,1,"test the triplet/long-short fixture once");
    console.log(JSON.stringify(rows,null,2));
  }
} finally {
  ws?.close();
  if (chrome && chrome.exitCode===null) {
    chrome.kill("SIGTERM");
    await Promise.race([new Promise(ok=>chrome.once("exit",ok)),wait(3000)]);
  }
  await app.close();
  rmSync(profile,{recursive:true,force:true,maxRetries:3});
}
