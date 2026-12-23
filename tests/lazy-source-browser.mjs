import { createRequire } from 'node:module';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
const { chromium } = createRequire(import.meta.url)(process.env.PLAYWRIGHT_MODULE || 'playwright');
const [original, changed] = process.argv.slice(2).map(path => readFileSync(path).toString('base64'));
const base = process.env.TEST_URL || 'http://127.0.0.1:4389/';
const browser = await chromium.launch({channel:'chrome'});
try {
  const page = await browser.newPage();
  page.on('dialog', dialog => dialog.accept());
  await page.addInitScript(() => {
    window.opens = [];
    const getFile = FileSystemFileHandle.prototype.getFile;
    FileSystemFileHandle.prototype.getFile = function() {
      window.opens.push(this.name);
      return getFile.call(this);
    };
  });
  await page.goto(base + 'tests/state-regression.html?synthetic=1');
  await page.getByText(/^PASS /).waitFor();
  await page.evaluate(async ({ original, changed }) => {
    const { saveVideoAndClips } = await import('/src/storage/localDb.ts');
    const { sourceFingerprint } = await import('/src/utils/sourceFingerprint.ts');
    const blob = (text) => Uint8Array.from(atob(text), c => c.charCodeAt(0));
    const dir = await navigator.storage.getDirectory();
    const handles = await Promise.all(['used.mp4','unused.mp4'].map(name => dir.getFileHandle(name,{create:true})));
    async function write(handle, bytes) {
      const writer = await handle.createWritable(); await writer.write(blob(bytes)); await writer.close();
    }
    for (const handle of handles) {
      await write(handle, original);
      const file = await handle.getFile(), fingerprint = await sourceFingerprint(file);
      const id = handle.name;
      await saveVideoAndClips({id,name:id,durationSec:3,dateLabel:'',fingerprint,handle,objectUrl:''},
        id !== 'used.mp4' ? [] : [{id:'voice', videoId:id, videoName:id, dateLabel:'', startSec:0.25, endSec:1.25,
          durationSec:1, trimOffsetSec:0, category:'babble', speakerType:'baby', score:0.95,
          status:'approved', confirmed:true, pcm:Float32Array.from({length:48000},(_,i)=>Math.sin(i/55)*0.24),
          sampleRate:48000,wavUrl:''}]);
    }
    await write(handles[1], changed);
    const db = await new Promise((resolve,reject) => {
      const req = indexedDB.open('babybeat_web_db');
      req.onsuccess=()=>resolve(req.result); req.onerror=()=>reject(req.error);
    });
    await new Promise((resolve,reject) => {
      const tx = db.transaction('videos','readwrite');
      tx.objectStore('videos').put({id:'legacy', name:'legacy.mp4',durationSec:3,dateLabel:'',
        file:new Blob([blob(original)], {type:'video/mp4'})});
      tx.oncomplete=resolve; tx.onerror=reject;
    });
    db.close();
  }, { original, changed });
  await page.goto(base);
  await page.getByRole('button',{name:'2. 曲をつくる'}).click();
  await page.getByRole('button',{name:/童謡をつくる|ベビーラップをつくる/}).last().waitFor();
  assert.deepEqual(await page.evaluate(()=>window.opens), [], 'no file handles opened at startup');
  const custom = page.getByRole('button',{name:/個別設定/});
  await custom.click();
  async function compose(fit) {
    await page.getByLabel('映像サイズ').selectOption(fit);
    const previous = await page.locator('.spotlight-player video').getAttribute('src',{timeout:80}).catch(()=>null);
    await page.locator('button').filter({hasText:/童謡をつくる|ベビーラップをつくる/}).last().click();
    await page.waitForFunction(prev => {
      const v = document.querySelector('.spotlight-player video');
      return v && v.src !== prev && v.readyState >= 2 && Number.isFinite(v.duration);
    },previous,{timeout:90000});
    return await page.locator('.spotlight-player video').evaluate(v => ({duration:v.duration,width:v.videoWidth}));
  }
  for (const fit of ['fit','crop']) {
    const out = await compose(fit);
    assert.ok(out.duration > 1 && out.width > 100);
  }
  assert.deepEqual(await page.evaluate(()=>window.opens), ['used.mp4','used.mp4']);
  await page.evaluate(async changed => {
    const dir=await navigator.storage.getDirectory();
    const file=await dir.getFileHandle('used.mp4');
    const writer=await file.createWritable();
    await writer.write(Uint8Array.from(atob(changed),c=>c.charCodeAt(0)));
    await writer.close();
  },changed);
  await page.reload();
  assert.deepEqual(await page.evaluate(()=>window.opens), []);
  await page.locator('button').filter({hasText:/童謡をつくる|ベビーラップをつくる/}).last().click();
  await page.locator('.spotlight-player audio').waitFor({timeout:90000});
  assert.deepEqual(await page.evaluate(()=>window.opens), ['used.mp4']);
  await page.getByText(/1. 取り込み/).first().click();
  await page.getByRole('button',{name:/最新AIで声を再抽出/}).click();
  await page.getByText(/再抽出 1本・失敗 2本/).waitFor({timeout:90000});
  assert.equal(await page.locator('body').getByText(/旧方式の動画コピー/).count(),1);
  console.log('PASS: zero startup handle reads; exact used source only per fit/crop export; overwritten used source → audio only; legacy blob remains usable during re-extraction');
} finally { await browser.close(); }
