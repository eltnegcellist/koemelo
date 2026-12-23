import assert from "node:assert/strict";
import { createServer } from "vite";

const server = await createServer({server:{middlewareMode:true,hmr:false},appType:"custom"});
const originalFetch=globalThis.fetch;
try {
  const {CompositionAssetError,fetchCompositionAudio,fetchCompositionJson,loadCompositionSamples}=await server.ssrLoadModule("/src/audio/compositionAssets.ts");
  let attempts=0;
  globalThis.fetch=async (url,init)=>{
    assert.equal(url,"/samples/example.mp3");
    assert.equal(init.cache,attempts===0?"default":"reload");
    if(++attempts===1) throw new TypeError("Failed to fetch");
    return new Response(new Uint8Array([1,2,3]));
  };
  assert.equal((await fetchCompositionAudio("/samples/example.mp3")).byteLength,3);
  assert.equal(attempts,2);
  attempts=0;
  globalThis.fetch=async ()=>{attempts++;return new Response("",{status:503});};
  await assert.rejects(fetchCompositionJson("/samples/manifest.json"),e=>e instanceof CompositionAssetError && e.transient);
  assert.equal(attempts,2);
  attempts=0;
  globalThis.fetch=async ()=>{attempts++;return new Response("",{status:404});};
  await assert.rejects(fetchCompositionJson("/samples/manifest.json"),e=>e instanceof CompositionAssetError && !e.transient);
  assert.equal(attempts,1);
  globalThis.document={hidden:true};
  attempts=0;
  globalThis.fetch=async ()=>{attempts++;throw new TypeError("Failed to fetch");};
  await assert.rejects(fetchCompositionJson("/samples/manifest.json"),e=>e instanceof CompositionAssetError && e.transient);
  assert.equal(attempts,1);
  delete globalThis.document;
  globalThis.fetch=async ()=>new Response(JSON.stringify({drums:{},instruments:{}}));
  assert.deepEqual(await fetchCompositionJson("/samples/manifest.json"),{drums:{},instruments:{}});
  let active=0, peak=0, processed=0;
  const tasks=Array.from({length:16},(_,i)=>async ()=>{
    active++; peak=Math.max(peak,active); processed++;
    try {
      if(i===1) throw Error("failure");
      await new Promise(resolve=>setTimeout(resolve,20));
    } finally {active--;}
  });
  await assert.rejects(loadCompositionSamples(tasks),/failure/);
  assert.equal(active,0,"drain started loads before decoder closure");
  assert(peak<=4 && processed<=4,"bound concurrent requests and stop picking up jobs");
  console.log("PASS transient fetch, HTTP 503/404, hidden no-retry, later successful fetch, and bounded concurrency");
} finally {globalThis.fetch=originalFetch; await server.close();}
