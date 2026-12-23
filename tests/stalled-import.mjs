import assert from "node:assert/strict";
import { createServer } from "vite";

const server = await createServer({optimizeDeps:{noDiscovery:true,include:[]},server:{middlewareMode:true,hmr:false},appType:"custom"});
try {
  const { readLocalVideoRange, withInactivityLimit } = await server.ssrLoadModule("/src/utils/readLocalVideoRange.ts");
  const { prepareImport, collectCameraFiles } = await server.ssrLoadModule("/src/utils/importQueue.ts");
  let calls=0;
  const short = {slice:(a,b)=>({arrayBuffer:async()=>new ArrayBuffer(++calls===1 ? 1 : b-a)})};
  assert.equal((await readLocalVideoRange(short,2,10)).byteLength,8);
  assert.equal(calls,2);
  const saved = {setInterval,clearInterval,performance};
  let clock=0;
  const timers=new Set();
  const advance=n=>{for(let i=0;i<n;i++){clock+=1000;for(const cb of timers)cb();}};
  try {
    globalThis.performance={now:()=>clock};
    globalThis.document={hidden:true};
    globalThis.setInterval=cb=>{timers.add(cb);return cb;};
    globalThis.clearInterval=cb=>timers.delete(cb);
    let aborted=false;
    const reader=Object.assign(new EventTarget(),{abort(){aborted=true;}});
    const stalled=withInactivityLimit(new Promise(()=>{}),"stalled",reader);
    advance(50);
    globalThis.document.hidden=false;
    for(let i=0;i<4;i++){advance(10); reader.dispatchEvent(new Event("progress"));}
    assert.equal(aborted,false);
    advance(16);
    await assert.rejects(stalled,/stalled/);
    assert.equal(aborted,true);
    const bad=prepareImport({handle:{getFile:()=>new Promise(()=>{})}});
    advance(16);
    assert.equal((await bad).kind,"error");
    assert.equal(timers.size,0);
  } finally {
    Object.assign(globalThis,saved);
    delete globalThis.document;
  }
  const file=new File(["data"],"camera.MP4");
  assert.equal((await prepareImport({file})).kind,"ready");
  const errors=[];
  const items=await collectCameraFiles({async *values(){
    yield {kind:"file",name:"photo.heic"};
    yield {kind:"directory",name:"bad",async *values(){throw Error("denied");}};
    yield {kind:"file",name:"ok.MOV"};
  }},errors);
  assert.equal(errors.length,1);
  assert.equal(items[0].handle.name,"ok.MOV");
  console.log("PASS hidden/active/idle reads, abort, short read retry, stalled handle, denied subfolder and next video");
} finally {await server.close();}
