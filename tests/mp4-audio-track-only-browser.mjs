import assert from 'node:assert/strict';
import { mkdtempSync, openSync, closeSync, ftruncateSync, writeSync, readFileSync, rmSync } from 'node:fs';
import { join, resolve } from 'node:path';
import { tmpdir } from 'node:os';

// Start Vite and a disposable headless Chrome with a debugging port.
// Arguments: a known synthetic H.264/AAC MP4 (short non-silent audio), a silent MP4,
// and a small, long fragmented MP4. Never use personal video as test input.
const [normal, silent, fragmented] = process.argv.slice(2).map(f => resolve(f));
if (!normal || !silent || !fragmented) throw Error('Pass a short non-silent H.264/AAC fixture, a silent fixture, and a small long fragmented fixture');
const scratch = mkdtempSync(join(tmpdir(), 'bb-opaque-'));
let ws;
try {
  const data = readFileSync(normal);
  const videoStsd = data.indexOf('stsd');
  const videoCodec = data.indexOf('avc1', videoStsd);
  assert.ok(videoStsd >= 0 && videoCodec === videoStsd + 16, 'fixture starts with an avc1 video track');
  data.write('zzv1', videoCodec, 4, 'ascii');
  const opaque = join(scratch, 'large-opaque-video.mp4');
  const fd = openSync(opaque, 'w');
  try {
    writeSync(fd, data);
    const padding = 261 * 1024 * 1024;
    const freeBox = Buffer.from([0,0,0,0,0x66,0x72,0x65,0x65]);
    freeBox.writeUInt32BE(padding, 0);
    writeSync(fd, freeBox);
    ftruncateSync(fd, data.length + padding);
  } finally { closeSync(fd); }

  const [tab] = (await (await fetch(process.env.CDP_URL || 'http://127.0.0.1:9547/json/list')).json()).filter(t => t.type === 'page');
  assert.ok(tab, 'Chrome debug tab');
  ws = new WebSocket(tab.webSocketDebuggerUrl);
  await new Promise((ok, fail) => { ws.addEventListener('open', ok, { once:true }); ws.addEventListener('error', fail, { once:true }); });
  const requests = new Map();
  let id = 0;
  ws.addEventListener('message', e => {
    const m = JSON.parse(e.data), req = requests.get(m.id);
    if (req) { requests.delete(m.id); m.error ? req[1](Error(m.error.message)) : req[0](m.result); }
  });
  function cdp(method, params = {}) {
    const n = ++id;
    return new Promise((ok, fail) => {
      const t = setTimeout(() => { requests.delete(n); fail(Error('CDP timeout: ' + method)); }, 30000);
      requests.set(n, [r => { clearTimeout(t); ok(r); }, err => { clearTimeout(t); fail(err); }]);
      ws.send(JSON.stringify({id:n, method, params}));
    });
  }
  async function evaluate(expression) {
    const r = await cdp('Runtime.evaluate', {expression, returnByValue:true, awaitPromise:true});
    if (r.exceptionDetails) throw Error(JSON.stringify(r.exceptionDetails));
    return r.result.value;
  }
  const sleep = () => new Promise(ok => setTimeout(ok, 200));
  async function until(expr, label) {
    for (let i = 0; i < 200; i++) { if (await evaluate(expr)) return; await sleep(); }
    throw Error(label + ': ' + (await evaluate('document.body.innerText')).slice(0, 1300));
  }
  async function setFiles(selector, files) {
    const {root} = await cdp('DOM.getDocument');
    const {nodeId} = await cdp('DOM.querySelector', {nodeId:root.nodeId, selector});
    assert.ok(nodeId);
    await cdp('DOM.setFileInputFiles', {nodeId, files});
  }
  await cdp('Page.enable');
  await cdp('Runtime.enable');
  await cdp('Emulation.setDeviceMetricsOverride', {width:393,height:852,deviceScaleFactor:2,mobile:true});
  await cdp('Page.navigate', {url:process.env.TEST_URL || 'http://127.0.0.1:4437/'});
  await until('!!document.querySelector("input[type=file]") || !!document.querySelector("button")', 'app loaded');
  await evaluate(`
    window.fullReads=[];
    const original = Blob.prototype.arrayBuffer;
    Blob.prototype.arrayBuffer = function(...a) {
      if (this instanceof File) window.fullReads.push(this.name);
      return original.apply(this,a);
    };
    const input = document.createElement('input'); input.type='file'; input.id='fixture'; input.multiple=true;
    document.body.append(input);
  `);
  await setFiles('#fixture', [normal, opaque, silent, fragmented]);
  const stats = await evaluate(`(async()=>{
    const {openMp4Audio}=await import('/src/audio/mp4Audio.ts');
    const [normal,opaque,silent,fragmented] = document.querySelector('#fixture').files;
    const [a,b] = await Promise.all([openMp4Audio(normal),openMp4Audio(opaque)]);
    const to = Math.min(a.durationSec,b.durationSec,2);
    const [x,y] = await Promise.all([a.read(0,to),b.read(0,to)]);
    // A picker-backed read failure is mocked on the exact same File bytes:
    // the ftyp's declared end normally comes from topBox's 16-byte peek.
    const end = new DataView(await normal.slice(0,16).arrayBuffer()).getUint32(0);
    const slice = normal.slice.bind(normal);
    if (end <= 16) throw Error('fixture needs the ordinary ftyp larger than the peek');
    const retry = {};
    for (const mode of ['partial-once','not-readable-once','partial-always']) {
      let calls = 0;
      const input = {
        name:normal.name, size:normal.size, type:normal.type,
        slice(from,to) {
          if (from !== 0 || to !== end) return slice(from,to);
          calls++;
          if (mode === 'partial-always' || (mode === 'partial-once' && calls === 1)) return slice(from,to-1);
          if (mode === 'not-readable-once' && calls === 1) {
            return {arrayBuffer:async()=>{throw new DOMException('temporary read failed','NotReadableError')}};
          }
          return slice(from,to);
        },
      };
      try {
        const r = await openMp4Audio(input);
        retry[mode] = {calls, duration:r.durationSec};
      } catch (error) {
        retry[mode] = {calls, error:error.message};
      }
    }
    const {sourceFingerprint}=await import('/src/utils/sourceFingerprint.ts');
    let fingerprintReads = 0;
    const providerFile = {
      size:normal.size,
      slice(from,to) { return slice(from, ++fingerprintReads === 1 ? to-1 : to); },
    };
    const sameFingerprint = await sourceFingerprint(providerFile) === await sourceFingerprint(normal);
    const errors = [];
    for (const file of [silent,fragmented]) {
      try { await openMp4Audio(file); errors.push(null); }
      catch (e) { errors.push(String(e.message)); }
    }
    return {equal:a.durationSec===b.durationSec&&x.length===y.length&&x.every((v,i)=>v===y[i]),
      nonzero:x.some(v=>Math.abs(v)>.01),duration:b.durationSec, size:opaque.size,errors,retry,sameFingerprint,fingerprintReads,fullReads:window.fullReads};
  })()`);
  assert.ok(stats.equal && stats.nonzero, JSON.stringify(stats));
  assert.ok(stats.size > 260*1024*1024);
  assert.match(stats.errors[0], /音声トラックがありません/);
  assert.match(stats.errors[1], /分割型 MP4/);
  assert.deepEqual(stats.retry['partial-once'], {calls:2,duration:stats.duration});
  assert.deepEqual(stats.retry['not-readable-once'], {calls:2,duration:stats.duration});
  assert.equal(stats.retry['partial-always'].calls, 2);
  assert.equal(stats.sameFingerprint, true);
  assert.equal(stats.fingerprintReads, 2);
  assert.match(stats.retry['partial-always'].error, /端末に保存してから選び直して/);
  assert.deepEqual(stats.fullReads, []);
  await evaluate(`document.querySelector('#fixture').remove();
    [...document.querySelectorAll('button')].find(b=>b.textContent.includes('1. 取り込み'))?.click();`);
  await until('!!document.querySelector("input[type=file][accept]")', 'import input');
  await setFiles('input[type=file][accept]', [opaque, silent, fragmented]);
  await until('/取り込み 1本・失敗 2本/.test(document.body.innerText)', 'file import report');
  const report = await evaluate('document.body.innerText');
  assert.match(report, /音声トラックがありません/);
  assert.match(report, /分割型 MP4/);
  assert.deepEqual(await evaluate('window.fullReads'), []);
  console.log('PASS 261 MiB opaque video entry: identical streamed audio, real UI accepted it, zero full-file reads; silent and fragmented fixtures got distinct errors.', stats);
} finally {
  ws?.close();
  rmSync(scratch, {recursive:true,force:true});
}
