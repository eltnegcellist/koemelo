import { createRequire } from 'node:module';
const {chromium} = createRequire(import.meta.url)(process.env.PLAYWRIGHT_MODULE || 'playwright');
import assert from 'node:assert/strict';
const browser = await chromium.launch({channel:'chrome'});
try {
const p = await browser.newPage();
await p.goto(process.env.TEST_URL || 'http://127.0.0.1:4389/');
const input = p.locator('input[type=file]').first();
const [a,b] = process.argv.slice(2);
assert.ok(a && b, 'Provide two distinct synthetic same.mp4 files');
await input.setInputFiles([a,b]);
await p.getByText(/取り込み 2本・失敗 0本/).waitFor({timeout:8000}).catch(async e=>{console.log(await p.locator("body").innerText());throw e});
await p.getByText('取り込み済み動画 (2本)',{exact:true}).waitFor();
await p.locator('select').first().selectOption('off');
await p.reload();
await p.getByText('取り込み済み動画 (2本)',{exact:true}).waitFor();
assert.equal(await p.locator('select').first().inputValue(),'off');
const relink=p.getByLabel('same.mp4 の元動画を再接続',{exact:true});
assert.equal(await relink.count(),2);
await relink.first().setInputFiles(b);
await p.getByText('選んだファイルは元の動画と一致しません。',{exact:true}).waitFor();
await relink.first().setInputFiles(a);
await p.getByText('same.mp4 を再接続しました。抽出済みの声はそのままです。',{exact:true}).waitFor();
assert.equal(await relink.count(),1);
await input.setInputFiles(b);
await p.getByText(/取り込み 0本・失敗 0本・再接続 1本/).waitFor();
assert.equal(await relink.count(),0);
console.log('PASS same basename, persisted setting, mismatched file rejected, exact explicit and batch reconnect');
} finally {await browser.close()}
