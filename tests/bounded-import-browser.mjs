import {createRequire} from 'node:module';
import assert from 'node:assert/strict';
import {statSync} from 'node:fs';
const {chromium} = createRequire(import.meta.url)(process.env.PLAYWRIGHT_MODULE || 'playwright');
const [fixture] = process.argv.slice(2);
assert.ok(fixture,'Provide a synthetic >250MiB AAC MP4');
const browser = await chromium.launch({channel:'chrome'});
try {
 const page = await browser.newPage();
 await page.addInitScript(() => {
  const source = new WeakSet(), slice = Blob.prototype.slice, read = Blob.prototype.arrayBuffer;
  window.__reads = { whole:0, bytes:0, max:0 };
  Blob.prototype.slice = function(...args) {
   const sub = slice.apply(this,args);
   if ((this instanceof File && this.size > 96*2**20) || source.has(this)) source.add(sub);
   return sub;
  };
  Blob.prototype.arrayBuffer = function(...args) {
   if (this instanceof File && this.size > 96*2**20) window.__reads.whole++;
   if (source.has(this)) {
    window.__reads.bytes += this.size;
    window.__reads.max = Math.max(window.__reads.max,this.size);
   }
   return read.apply(this,args);
  };
 });
 await page.goto(process.env.TEST_URL || 'http://127.0.0.1:4389');
 await page.locator('input[type=file][accept]').first().setInputFiles(fixture);
 await page.getByText(/取り込み 1本・失敗 0本/).waitFor({timeout:120000});
 const reads = await page.evaluate(()=>window.__reads);
 assert.equal(reads.whole,0);
 const fileBytes = statSync(fixture).size;
 // Deduplication fingerprints every byte in bounded 4 MiB slices.
 // After that, decoding must only read metadata and the relevant audio.
 assert.ok(reads.bytes > fileBytes && reads.bytes < fileBytes + 8*2**20);
 assert.ok(reads.max <= 4*2**20);
 console.log(JSON.stringify({reads,result:await page.getByText(/取り込み 1本・失敗 0本/).textContent()}));
} finally { await browser.close(); }
