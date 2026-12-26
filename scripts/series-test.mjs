// 验 NovaLink 系列那一栏：清单能不能取到，下载能不能真的跑起来。
// 用法：node scripts/series-test.mjs [--download]
import { writeFileSync } from "node:fs";

const port = process.env.CDP_PORT || "9335";
const key = process.env.SERIES_KEY || "lumen";
const label = key === "desktop" ? "桌面端" : "Lumen";

const targets = await (await fetch(`http://127.0.0.1:${port}/json/list`)).json();
const page = targets.find((t) => t.type === "page");
if (!page) throw new Error("没有找到页面，应用开着调试端口吗？");

const ws = new WebSocket(page.webSocketDebuggerUrl);
let nextId = 0;
const pending = new Map();
ws.addEventListener("message", (ev) => {
  const m = JSON.parse(ev.data);
  if (m.id && pending.has(m.id)) {
    pending.get(m.id)(m);
    pending.delete(m.id);
  }
});
const send = (method, params = {}) =>
  new Promise((resolve) => {
    const id = ++nextId;
    pending.set(id, resolve);
    ws.send(JSON.stringify({ id, method, params }));
  });
await new Promise((r) => ws.addEventListener("open", r));
await send("Runtime.enable");

const ev = async (expr) => {
  const r = await send("Runtime.evaluate", { expression: expr, returnByValue: true, awaitPromise: true });
  if (r.result?.exceptionDetails) throw new Error(r.result.exceptionDetails.exception?.description);
  return r.result?.result?.value;
};
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
const shot = async (file) => {
  const s = await send("Page.captureScreenshot", { format: "png", fromSurface: true });
  writeFileSync(file, Buffer.from(s.result.data, "base64"));
  console.log("截图:", file);
};

await ev(`document.querySelector('[data-act="nav"][data-view="import"]')?.click(); true`);

let rows = [];
for (let i = 0; i < 30; i += 1) {
  await sleep(500);
  rows = await ev(`[...document.querySelectorAll('#series-region .series-row')].map(r => r.innerText.replace(/\\s+/g, ' ').trim())`);
  if (Array.isArray(rows) && rows.length) break;
}
console.log("系列行数:", rows?.length ?? 0);
for (const row of rows ?? []) console.log("  -", row);

if (process.argv.includes("--download")) {
  const ok = await ev(`!!document.querySelector('[data-act="series-download"][data-key="` + key + `"]')`);
  console.log("Lumen 可下载:", ok);
  if (ok) {
    await ev(`document.querySelector('[data-act="series-download"][data-key="` + key + `"]').click(); true`);
    let last = "";
    for (let i = 0; i < 90; i += 1) {
      await sleep(2000);
      const state = await ev(`(() => {
        const row = [...document.querySelectorAll('#series-region .series-row')].find(r => r.innerText.includes('${label}'));
        const bar = row?.querySelector('.series-bar > span');
        const pct = row?.querySelector('.row-size')?.textContent?.trim() || '';
        const toast = document.querySelector('.toast')?.textContent?.trim() || '';
        return (bar ? bar.style.width : '') + ' ' + pct + ' ' + toast;
      })()`);
      if (state !== last) {
        console.log("进度:", state);
        last = state;
      }
      if (/已下载好/.test(state) || /没有完成/.test(state)) break;
    }
  }
}

await shot(process.env.SHOT || "shot-series.png");
ws.close();