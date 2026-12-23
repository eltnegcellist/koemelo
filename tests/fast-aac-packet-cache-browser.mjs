import assert from "node:assert/strict";
import { resolve } from "node:path";

// Run a local Vite server and disposable Chrome CDP profile. Pass synthetic
// H.264/AAC-LC MP4 fixtures (at least 3 seconds, with nonzero sound).
const paths = process.argv.slice(2).map(p => resolve(p));
assert.ok(paths.length >= 1, "pass synthetic H.264/AAC fixture(s), never personal media");
const tab = (await (await fetch(process.env.CDP_URL || "http://127.0.0.1:9547/json/list")).json())
  .find(t => t.type === "page");
assert.ok(tab);
const ws = new WebSocket(tab.webSocketDebuggerUrl);
await new Promise((ok, fail) => {
  ws.addEventListener("open", ok, { once: true });
  ws.addEventListener("error", fail, { once: true });
});
const pending = new Map();
let id = 0;
ws.addEventListener("message", ({ data }) => {
  const msg = JSON.parse(data);
  pending.get(msg.id)?.(msg);
});
function cdp(method, params = {}) {
  const n = ++id;
  return new Promise((ok, fail) => {
    const timer = setTimeout(() => { pending.delete(n); fail(Error(method + " timed out")); }, 30000);
    pending.set(n, msg => {
      clearTimeout(timer);
      pending.delete(n);
      if (msg.error) fail(Error(msg.error.message));
      else ok(msg.result);
    });
    ws.send(JSON.stringify({ id: n, method, params }));
  });
}
async function evaluate(expression) {
  const r = await cdp("Runtime.evaluate", { expression, returnByValue: true, awaitPromise: true });
  assert.ok(!r.exceptionDetails, JSON.stringify(r.exceptionDetails));
  return r.result.value;
}
try {
  await cdp("Page.navigate", { url: (process.env.TEST_URL || "http://127.0.0.1:4437") + "/tests/fast-aac-packet-cache.html" });
  let loaded;
  for (let i = 0; i < 100; i++) {
    loaded = await evaluate("!!window.verifyPacketCache");
    if (loaded) break;
    await new Promise(r => setTimeout(r, 100));
  }
  assert.ok(loaded, "packet-cache test page loaded");
  const { root } = await cdp("DOM.getDocument");
  const { nodeId } = await cdp("DOM.querySelector", { nodeId: root.nodeId, selector: "#fixtures" });
  await cdp("DOM.setFileInputFiles", { nodeId, files: paths });
  const results = await evaluate("window.verifyPacketCache()");
  for (const result of results) {
    assert.ok(result.sampleExact && result.nonzero, JSON.stringify(result));
    assert.ok(result.cached.calls < result.base.calls && result.cached.bytes < result.base.bytes, JSON.stringify(result));
    assert.ok(result.cached.max <= 524288 && result.base.max <= 524288, JSON.stringify(result));
    assert.ok(result.firstCached.calls === result.base.callsFirst, "fresh single range must still use standard reads");
  }
  console.log(JSON.stringify(results, null, 2));
} finally {
  ws.close();
}
