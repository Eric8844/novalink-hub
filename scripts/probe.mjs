// 探查：刷新后固定状态与 localStorage 实际内容
import { setTimeout as sleep } from "node:timers/promises";

const targets = await (await fetch("http://127.0.0.1:9222/json/list")).json();
const page = targets.find((t) => t.type === "page" && t.url.startsWith("http://127.0.0.1:5173"));
const ws = new WebSocket(page.webSocketDebuggerUrl);
await new Promise((r) => ws.addEventListener("open", r, { once: true }));

let seq = 0;
const pending = new Map();
ws.addEventListener("message", (e) => {
  const m = JSON.parse(e.data);
  if (m.id && pending.has(m.id)) {
    pending.get(m.id)(m);
    pending.delete(m.id);
  }
});
const send = (method, params = {}) => {
  const id = ++seq;
  ws.send(JSON.stringify({ id, method, params }));
  return new Promise((res) => pending.set(id, res));
};
const evaluate = async (expression) => {
  const r = await send("Runtime.evaluate", { expression, returnByValue: true, awaitPromise: true });
  return r.result?.result?.value;
};

await send("Page.enable");
await send("Page.navigate", { url: "http://127.0.0.1:5173/" });
await sleep(800);

const raw = await evaluate(`localStorage.getItem("novalink.library.v1")`);
console.log("存储内 pinned 数量:", JSON.parse(raw).filter((a) => a.pinned).length);
console.log("DOM 中 pin-dot 数量:", await evaluate(`document.querySelectorAll(".pin-dot").length`));
console.log("前 3 行:", await evaluate(`[...document.querySelectorAll(".row")].slice(0,3).map(r => r.querySelector(".row-name")?.textContent.trim()).join(" | ")`));
console.log("已固定筛选:", await evaluate(`(() => { document.querySelector('[data-filter="pinned"]').click(); return "clicked"; })()`));
await sleep(300);
console.log("筛选后行数:", await evaluate(`document.querySelectorAll(".row").length`));
ws.close();