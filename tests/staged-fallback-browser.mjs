import { createRequire } from 'node:module';
import { mkdtempSync, writeFileSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import assert from 'node:assert/strict';
const { chromium } = createRequire(import.meta.url)(process.env.PLAYWRIGHT_MODULE || 'playwright');
const [short, long, large, pcmMov, webm] = process.argv.slice(2);
const scratch = mkdtempSync(join(tmpdir(), 'bb-invalid-'));
const invalid = join(scratch,'bad.mp4');
writeFileSync(invalid,'corrupt mp4 fixture');
const browser = await chromium.launch({ channel: 'chrome' });
try {
  for (const fallback of [false, true]) {
    const page = await browser.newPage({isMobile:true,viewport:{width:393,height:851},hasTouch:true,
      userAgent:'Mozilla/5.0 (Linux; Android 13; Pixel 7) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/140.0.0.0 Mobile Safari/537.36'});
    await page.addInitScript(({fallback}) => {
      if (fallback) Object.defineProperty(window, 'AudioDecoder', { value:undefined });
      window.fullReads = [];
      const read = Blob.prototype.arrayBuffer;
      Blob.prototype.arrayBuffer = function(...args) {
        if (this instanceof File) window.fullReads.push(this.name);
        return read.apply(this,args);
      };
    }, {fallback});
    await page.goto(process.env.TEST_URL || 'http://127.0.0.1:4389/');
    const input = page.locator('input[type=file][accept]').first();
    await input.setInputFiles(short);
    await page.getByText(/取り込み 1本・失敗 0本/).waitFor({timeout:30000});
    assert.equal((await page.evaluate(()=>window.fullReads)).length, fallback ? 1 : 0);
    if (fallback) {
      await input.setInputFiles([long,large,invalid]);
      await page.getByText(/取り込み 0本・失敗 3本/).waitFor({timeout:30000});
      await page.getByText(/互換方式の容量・長さの上限/).waitFor();
      assert.equal((await page.evaluate(()=>window.fullReads)).length,1,'no fallback for long, large or malformed inputs');
    }
    if (!fallback && pcmMov && webm) {
      for (const fixture of [pcmMov, webm]) {
        await input.setInputFiles(fixture);
        // Wait for the prior "1 success" message to be replaced before asserting.
        await page.waitForFunction(name => window.fullReads.includes(name), fixture.split('/').at(-1), {timeout:30000});
        await page.getByText(/取り込み 1本・失敗 0本/).waitFor({timeout:30000});
      }
      assert.equal((await page.evaluate(()=>window.fullReads)).length, 2, 'verified small PCM MOV and WebM/Opus both import');
    }
    await page.close();
  }
  console.log('PASS normal small AAC uses bounded reader; simulated missing AudioDecoder only falls back for verified short AAC; long/large/corrupt rejected before whole-file reads');
} finally { await browser.close(); rmSync(scratch,{recursive:true,force:true}); }
