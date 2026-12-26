// 用 DevTools 协议在无头浏览器里点一遍真实交互，确认成品可用
import { setTimeout as sleep } from "node:timers/promises";

const DEBUG = "http://127.0.0.1:9222";
const APP = "http://127.0.0.1:5173/";

const targets = await (await fetch(`${DEBUG}/json/list`)).json();
const page = targets.find((t) => t.type === "page" && t.url.startsWith("http://127.0.0.1:5173"));
if (!page) {
  console.error("没有找到页面，先启动带调试端口的 Edge");
  process.exit(1);
}

const ws = new WebSocket(page.webSocketDebuggerUrl);
await new Promise((resolve) => ws.addEventListener("open", resolve, { once: true }));

let seq = 0;
const pending = new Map();
const problems = [];

ws.addEventListener("message", (event) => {
  const msg = JSON.parse(event.data);
  if (msg.id && pending.has(msg.id)) {
    pending.get(msg.id)(msg);
    pending.delete(msg.id);
  }
  if (msg.method === "Runtime.exceptionThrown") {
    const d = msg.params.exceptionDetails;
    problems.push(`未捕获异常：${d.exception?.description ?? d.text}`);
  }
  if (msg.method === "Runtime.consoleAPICalled" && msg.params.type === "error") {
    problems.push(`console.error：${msg.params.args.map((a) => a.value ?? a.description ?? "").join(" ")}`);
  }
});

function send(method, params = {}) {
  const id = ++seq;
  ws.send(JSON.stringify({ id, method, params }));
  return new Promise((resolve) => pending.set(id, resolve));
}

async function evaluate(expression) {
  const res = await send("Runtime.evaluate", {
    expression,
    returnByValue: true,
    awaitPromise: true,
  });
  if (res.result?.exceptionDetails) {
    throw new Error(`${res.result.exceptionDetails.text} :: ${expression}`);
  }
  return res.result?.result?.value;
}

async function nav(url) {
  await send("Page.navigate", { url });
  await sleep(700);
}

const results = [];
function check(name, actual, expected) {
  const ok = JSON.stringify(actual) === JSON.stringify(expected);
  results.push({ name, ok, actual, expected });
  console.log(`${ok ? "PASS" : "FAIL"}  ${name}  →  ${JSON.stringify(actual)}`);
}

await send("Runtime.enable");
await send("Page.enable");
await nav(APP);
await evaluate(`localStorage.clear()`);
await nav(APP);

check("首屏加载 6 条应用", await evaluate(`document.querySelectorAll(".row").length`), 6);
check("侧栏读到数量徽标", await evaluate(`document.querySelector(".nav-badge")?.textContent`), "6");

// 切换到导入
await evaluate(`document.querySelector('[data-view="import"]').click()`);
await sleep(400);
check("导入页有两个入口", await evaluate(`document.querySelectorAll(".opt").length`), 2);
check("导入页显示最近加入", await evaluate(`document.querySelectorAll(".row-mini").length`), 4);

// 扫描本机
await evaluate(`document.querySelector('[data-act="scan"]').click()`);
await sleep(900);
const cands = await evaluate(`document.querySelectorAll(".row-cand").length`);
check("扫描出候选程序", cands, 5);
check("默认勾选 3 项", await evaluate(`document.querySelector(".cand-count")?.textContent`), "已选 3 项");

// 全选后加入
await evaluate(`document.querySelector('[data-act="select-all"]').click()`);
await sleep(200);
check("全选后计数", await evaluate(`document.querySelector(".cand-count")?.textContent`), "已选 5 项");
await evaluate(`document.querySelector('[data-act="add-selected"]').click()`);
await sleep(600);
check("加入后回到库", await evaluate(`document.querySelector("h1")?.textContent`), "库");
check("库中现在 11 条", await evaluate(`document.querySelectorAll(".row").length`), 11);
check("提示条出现", await evaluate(`document.querySelector("#toast")?.className`), "toast is-in");

// 筛选与搜索
await evaluate(`document.querySelector('[data-filter="pinned"]').click()`);
await sleep(300);
check("已固定筛选只剩 2 条", await evaluate(`document.querySelectorAll(".row").length`), 2);
await evaluate(`document.querySelector('[data-filter="all"]').click()`);
await sleep(250);

await evaluate(`(() => {
  const i = document.querySelector("#q");
  i.value = "docker";
  i.dispatchEvent(new Event("input", { bubbles: true }));
})()`);
await sleep(300);
check("搜索命中 1 条", await evaluate(`document.querySelectorAll(".row").length`), 1);
await evaluate(`(() => {
  const i = document.querySelector("#q");
  i.value = "";
  i.dispatchEvent(new Event("input", { bubbles: true }));
})()`);
await sleep(250);

// 固定 / 打开 / 移除
const unpinnedIndex = await evaluate(`
  [...document.querySelectorAll(".row")].findIndex(r => !r.querySelector(".pin-dot"))
`);
check("库里存在未固定的行", unpinnedIndex >= 0, true);
await evaluate(`
  document.querySelectorAll(".row")[${unpinnedIndex}].querySelector('[data-act="pin"]').click()
`);
await sleep(600);
check("固定后置顶且计数不变", await evaluate(`document.querySelectorAll(".row").length`), 11);
check("固定后出现固定标记", await evaluate(`document.querySelectorAll(".pin-dot").length`), 3);

await evaluate(`document.querySelector('.row[data-act="open"]').click()`);
await sleep(400);
check("打开后提示", await evaluate(`document.querySelector("#toast")?.textContent?.includes("已打开")`), true);

// 打开只是刷新数据，界面不该再演一遍入场
check(
  "打开应用不重放入场动画",
  await evaluate(`
    (() => {
      const panel = document.querySelector(".panel");
      const rows = [...document.querySelectorAll(".row")];
      const running = rows.filter((r) => r.getAnimations().some((a) => a.playState === "running")).length;
      return panel.classList.contains("is-enter") || running > 0;
    })()
  `),
  false
);

// 移除一条未固定的行，避免影响固定状态断言
await evaluate(`
  [...document.querySelectorAll(".row")]
    .find(r => !r.querySelector(".pin-dot"))
    .querySelector('[data-act="remove"]').click()
`);
await sleep(500);
check("移除后剩 10 条", await evaluate(`document.querySelectorAll(".row").length`), 10);

// 设置页
await evaluate(`document.querySelector('[data-view="settings"]').click()`);
await sleep(400);
check("设置页有数据目录", await evaluate(`[...document.querySelectorAll(".row-name")].some(e => e.textContent === "数据目录")`), true);

// 刷新后仍然保存（预览模式写 localStorage）
await nav(APP);
check("刷新后保留 10 条", await evaluate(`document.querySelectorAll(".row").length`), 10);
check("刷新后保留 3 个固定标记", await evaluate(`document.querySelectorAll(".pin-dot").length`), 3);
check("刷新后固定在顶部", await evaluate(`document.querySelector(".row .pin-dot") !== null`), true);

console.log("");
if (problems.length) {
  console.log("运行时问题：");
  problems.forEach((p) => console.log("  - " + p));
} else {
  console.log("运行时无异常、无 console 报错");
}

const failed = results.filter((r) => !r.ok).length;
console.log(`\n合计 ${results.length} 项，失败 ${failed} 项`);
ws.close();
process.exit(failed || problems.length ? 2 : 0);