// 用真实浏览器把 Lumen Next 卡片从头到尾点一遍：正常、可更新、仓库没公开、取不到。
// 只读不写工程文件，截图落到 %TEMP%\hub-shots，供人工确认。
import { spawn } from "node:child_process";
import { existsSync, mkdirSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { setTimeout as sleep } from "node:timers/promises";

const PORT = 9223;
// 默认就是 pnpm dev 的地址；dev server 换了端口时用 HUB_APP 指过去
const APP = process.env.HUB_APP ?? "http://127.0.0.1:5173/";
const SHOTS = join(tmpdir(), "hub-shots");
const DEBUG = `http://127.0.0.1:${PORT}`;

mkdirSync(SHOTS, { recursive: true });

const EDGE_CANDIDATES = [
  `${process.env["PROGRAMFILES(X86)"]}\\Microsoft\\Edge\\Application\\msedge.exe`,
  `${process.env.PROGRAMFILES}\\Microsoft\\Edge\\Application\\msedge.exe`,
  `${process.env.LOCALAPPDATA}\\Microsoft\\Edge\\Application\\msedge.exe`,
];

const problems = [];
const results = [];

function check(name, actual, expected) {
  const ok = JSON.stringify(actual) === JSON.stringify(expected);
  results.push({ name, ok, actual, expected });
  console.log(`${ok ? "PASS" : "FAIL"}  ${name}  →  ${JSON.stringify(actual)}`);
}

function checkMatch(name, actual, pattern) {
  const ok = typeof actual === "string" && pattern.test(actual);
  results.push({ name, ok, actual, expected: String(pattern) });
  console.log(`${ok ? "PASS" : "FAIL"}  ${name}  →  ${JSON.stringify(actual)}`);
}

async function waitFor(url, timeout = 20000) {
  const started = Date.now();
  while (Date.now() - started < timeout) {
    try {
      const res = await fetch(url);
      if (res.ok) return await res.json();
    } catch {
      /* 还没起来，接着等 */
    }
    await sleep(250);
  }
  return null;
}

const edge = EDGE_CANDIDATES.find((path) => existsSync(path));
if (!edge) {
  console.error("没找到 Edge，无法做浏览器验证");
  process.exit(1);
}

// 端口上已经有一个浏览器的话，新起的这个连不上端口，脚本会悄悄操作到别人那个页面上，
// 报出来的错会跟真实原因毫无关系——所以先明确拦住。
const taken = await waitFor(`${DEBUG}/json/version`, 900);
if (taken) {
  console.error(`调试端口 ${PORT} 已被占用（${taken.Browser ?? "另一个浏览器"}）。`);
  console.error(`先把它关掉再跑：Stop-Process -Name msedge -Force`);
  process.exit(1);
}

const child = spawn(
  edge,
  [
    "--headless=new",
    `--remote-debugging-port=${PORT}`,
    `--user-data-dir=${join(tmpdir(), "hub-probe-profile")}`,
    "--no-first-run",
    "--no-default-browser-check",
    "--disable-extensions",
    "--hide-scrollbars",
    "about:blank",
  ],
  { stdio: "ignore" },
);
child.on("error", (err) => {
  console.error(`启动浏览器失败：${err.message}`);
  process.exit(1);
});

const version = await waitFor(`${DEBUG}/json/version`);
if (!version) {
  console.error("调试端口没有起来");
  child.kill();
  process.exit(1);
}

const target = await (
  await fetch(`${DEBUG}/json/new?${encodeURIComponent("about:blank")}`, { method: "PUT" })
).json();

const ws = new WebSocket(target.webSocketDebuggerUrl);
await new Promise((resolve) => ws.addEventListener("open", resolve, { once: true }));

let seq = 0;
const pending = new Map();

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
  const res = await send("Runtime.evaluate", { expression, returnByValue: true, awaitPromise: true });
  if (res.result?.exceptionDetails) {
    throw new Error(`${res.result.exceptionDetails.text} :: ${expression}`);
  }
  return res.result?.result?.value;
}

async function shot(name) {
  // 入场/进度动画还在跑的时候截图会拍到半透明的一帧，等它落定
  await sleep(420);
  const res = await send("Page.captureScreenshot", { format: "png", fromSurface: true });
  const data = res.result?.data;
  if (!data) {
    problems.push(`截图失败：${name}`);
    return;
  }
  const file = join(SHOTS, name);
  writeFileSync(file, Buffer.from(data, "base64"));
  console.log(`SHOT  ${file}`);
}

/** 等到某个选择器出现（界面是异步填数据的，不能只看固定延时） */
async function waitForSelector(selector, timeout = 8000) {
  const started = Date.now();
  while (Date.now() - started < timeout) {
    if (await evaluate(`!!document.querySelector(${JSON.stringify(selector)})`)) return true;
    await sleep(120);
  }
  return false;
}

async function goto(flag) {
  const url = flag ? `${APP}?lumen=${flag}` : APP;
  await send("Page.navigate", { url });
  // 等页面真的落到 5173 上再清缓存：导航还没完就发第二次导航，第二次会被丢掉，
  // 后面所有选择器都会落在一个空白页上，报出来的错跟真实原因完全对不上。
  if (!(await waitForSelector(".row, .lumen-card, .opt", 15000))) {
    const where = await evaluate(`({ href: location.href, title: document.title, body: document.body.innerText.slice(0, 200) })`);
    throw new Error(`页面没有加载出来：${APP} —— ${JSON.stringify(where)}`);
  }
  await evaluate(`localStorage.clear()`);
  await send("Page.navigate", { url });
  if (!(await waitForSelector(".row", 15000))) {
    const where = await evaluate(`({ href: location.href, title: document.title, body: document.body.innerText.slice(0, 200) })`);
    throw new Error(`清掉本地数据后页面没有回来：${JSON.stringify(where)}`);
  }
}

await send("Runtime.enable");
await send("Page.enable");
await send("Emulation.setDeviceMetricsOverride", {
  width: 1280,
  height: 880,
  deviceScaleFactor: 2,
  mobile: false,
});

/* ---------- 1. 正常状态：卡片 + 说明弹层 ---------- */

await goto("");
check("库页仍是 6 条应用", await evaluate(`document.querySelectorAll(".row").length`), 6);

await evaluate(`document.querySelector('[data-view="import"]').click()`);
await sleep(400);
check("导入页两个入口不受影响", await evaluate(`document.querySelectorAll(".opt").length`), 2);
check("最近加入仍是 4 条", await evaluate(`document.querySelectorAll(".row-mini").length`), 4);

await waitForSelector("#lumen-region .lumen-card:not(.is-skel)");
check("卡片渲染出 Lumen Next", await evaluate(`document.querySelector(".lumen-name")?.textContent.trim().split(" ")[0]`), "NovaLink");
check(
  "卡片有最新版本与安装包大小",
  await evaluate(`Array.from(document.querySelectorAll(".lumen-chip")).map(n => n.textContent.trim())`),
  ["最新 v0.1.1 · 测试版", "安装包 3.5 MB"],
);
check("未安装时主按钮是「一键安装」", await evaluate(`document.querySelector('[data-act="lumen-install"]')?.textContent.trim()`), "一键安装");
checkMatch(
  "卡片介绍来自仓库简介",
  await evaluate(`document.querySelector(".lumen-intro")?.textContent ?? ""`),
  /把 Minecraft 的版本、整合包与启动参数收进一个界面/,
);
await shot("01-lumen-card.png");

await evaluate(`document.querySelector('[data-act="lumen-detail"]').click()`);
await waitForSelector(".overlay.is-open .md .md-h");
await sleep(520); // 等弹层入场动画走完再截图，否则拍到半透明的一帧
check("说明弹层打开", await evaluate(`!!document.querySelector(".overlay.is-open")`), true);
check("弹层标题是产品名", await evaluate(`document.querySelector("#sheet-title")?.textContent`), "NovaLink Lumen Next");
check("正文不再重复一级标题", await evaluate(`!!document.querySelector(".md h1.md-h")`), false);
check("Markdown 渲染出标题", await evaluate(`document.querySelectorAll(".md .md-h").length >= 2`), true);
check("Markdown 渲染出列表", await evaluate(`document.querySelectorAll(".md .md-list li").length >= 3`), true);
check("Markdown 渲染出代码块", await evaluate(`!!document.querySelector(".md .md-code")`), true);
checkMatch(
  "相对图片改成 raw 绝对地址",
  await evaluate(`(() => {
    const srcs = [
      ...Array.from(document.querySelectorAll(".md .md-img")).map((n) => n.getAttribute("src")),
      ...Array.from(document.querySelectorAll(".md-img-note")).map((n) => n.dataset.mdSrc),
    ];
    return srcs.find((s) => (s ?? "").startsWith("https://raw.")) ?? "";
  })()`),
  /^https:\/\/raw\.githubusercontent\.com\/Eric8844\/novalink-lumen-next\/main\/docs\//,
);
check("内嵌图正常显示（不是碎图标）", await evaluate(`document.querySelectorAll(".md .md-img").length >= 1`), true);
check("表格也能渲染", await evaluate(`document.querySelectorAll(".md .md-table tbody tr").length`), 2);
await shot("02-lumen-detail.png");

// 网络慢的时候截图可能一直在转圈，这里直接触发一次加载失败，
// 确认「取不到图」的兜底文案真的会出现在该出现的位置
checkMatch(
  "取不到的截图换成一句说明",
  await evaluate(`(() => {
    const img = document.querySelector(".md .md-img");
    if (!img) return "";
    const src = img.getAttribute("src");
    img.dispatchEvent(new Event("error", { bubbles: true }));
    const note = document.querySelector(".md-img-note");
    return note ? note.textContent + "|" + (note.dataset.mdSrc === src ? "src kept" : "src lost") : "";
  })()`),
  /这张截图暂时取不到，发布后会补上\|src kept/,
);

await send("Input.dispatchKeyEvent", { type: "keyDown", key: "Escape", code: "Escape", windowsVirtualKeyCode: 27 });
await send("Input.dispatchKeyEvent", { type: "keyUp", key: "Escape", code: "Escape", windowsVirtualKeyCode: 27 });
await sleep(300);
check("Esc 关掉弹层", await evaluate(`!!document.querySelector(".overlay.is-open")`), false);

/* ---------- 2. 一键安装：进度 → 安装中 → 已安装 ---------- */

await evaluate(`document.querySelector('[data-act="lumen-install"]').click()`);
await waitForSelector(".lumen-progress");
// 第一条进度回来之前只有「正在准备」，速度/剩余时间要等到有真实数据才有
const started = Date.now();
while (Date.now() - started < 6000) {
  if (await evaluate(`/还剩/.test(document.querySelector(".lumen-stat")?.textContent ?? "")`)) break;
  await sleep(80);
}
const mid = await evaluate(`(() => {
  const bar = document.querySelector(".lumen-progress .lumen-bar > span");
  return {
    width: bar?.style.width ?? "",
    pct: document.querySelector(".lumen-pct")?.textContent ?? "",
    threads: document.querySelector(".lumen-threads")?.textContent ?? "",
    stat: document.querySelector(".lumen-stat")?.textContent ?? "",
  };
})()`);
checkMatch("进度条出现并前进", mid.width, /%$/);
checkMatch("显示百分比", mid.pct, /%$/);
check("显示 64 个连接并行", mid.threads, "64 个连接并行");
checkMatch("显示速度与剩余时间", mid.stat, /MB\/s|KB\/s/);
checkMatch("显示剩余时间", mid.stat, /还剩/);
await shot("03-lumen-progress.png");

await waitForSelector(".lumen-badge.is-on", 12000);
check("装好后标记「已安装」", await evaluate(`document.querySelector(".lumen-badge.is-on")?.textContent.trim()`), "已安装");
check("装好后按钮变「已装好」", await evaluate(`document.querySelector(".lumen-card .btn.is-ghost")?.textContent.trim()`), "已装好");
checkMatch(
  "装好后卡片显示已装版本",
  await evaluate(`document.querySelector(".lumen-chip.is-on")?.textContent ?? ""`),
  /已安装 v0\.1\.1/,
);
check("装好后进度条收起", await evaluate(`!!document.querySelector(".lumen-progress")`), false);
await shot("04-lumen-installed.png");

/* ---------- 3. 有新版：标「可更新」+ 一键更新 ---------- */

await goto("update");
await evaluate(`document.querySelector('[data-view="import"]').click()`);
await waitForSelector("#lumen-region .lumen-card:not(.is-skel)");
check("有新版时标记「可更新」", await evaluate(`document.querySelector(".lumen-badge.is-update")?.textContent.trim()`), "可更新");
check("有新版时主按钮是「一键更新」", await evaluate(`document.querySelector('[data-act="lumen-install"]')?.textContent.trim()`), "一键更新");
checkMatch(
  "卡片同时显示已装旧版",
  await evaluate(`document.querySelector(".lumen-chip.is-on")?.textContent ?? ""`),
  /已安装 v0\.0\.9/,
);
await shot("05-lumen-update.png");

/* ---------- 4. 仓库没公开：兜底文案 + 禁用安装 ---------- */

await goto("private");
await evaluate(`document.querySelector('[data-view="import"]').click()`);
await waitForSelector("#lumen-region .lumen-card");
check(
  "仓库没公开时给出人能看懂的说明",
  await evaluate(`document.querySelector(".lumen-intro")?.textContent.trim()`),
  "仓库还没公开，等发布后这里会自动出现说明。",
);
check("仓库没公开时标记「未公开」", await evaluate(`document.querySelector(".lumen-badge.is-off")?.textContent.trim()`), "未公开");
check("仓库没公开时没有安装按钮", await evaluate(`!!document.querySelector('[data-act="lumen-install"]')`), false);
check("说明按钮仍然可用", await evaluate(`!!document.querySelector('[data-act="lumen-detail"]')`), true);
await shot("06-lumen-private.png");

await evaluate(`document.querySelector('[data-act="lumen-detail"]').click()`);
await waitForSelector(".overlay.is-open .md");
await sleep(520);
checkMatch(
  "没公开时说明弹层也有内容",
  await evaluate(`document.querySelector(".md")?.textContent ?? ""`),
  /仓库还没有公开/,
);
await shot("07-lumen-private-detail.png");
await evaluate(`document.querySelector('[data-act="lumen-detail-close"]').click()`);
await sleep(250);
check("关闭按钮能关掉弹层", await evaluate(`!!document.querySelector(".overlay.is-open")`), false);

/* ---------- 5. 取不到（网络/接口失败）：报错卡片 + 重试 ---------- */

await goto("error");
await evaluate(`document.querySelector('[data-view="import"]').click()`);
await waitForSelector("#lumen-region .series-note");
checkMatch(
  "取不到时说明原因而不是空白",
  await evaluate(`document.querySelector("#lumen-region .series-note")?.textContent ?? ""`),
  /Lumen Next 的仓库/,
);
check("取不到时给「重试」", await evaluate(`document.querySelector('[data-act="reload-lumen"]')?.textContent.trim()`), "重试");
await shot("08-lumen-error.png");

await evaluate(`document.querySelector('[data-act="reload-lumen"]').click()`);
await sleep(600);
check("重试后仍显示可读提示（不崩）", await evaluate(`!!document.querySelector("#lumen-region .series-note")`), true);

/* ---------- 6. 窄窗口：卡片不溢出 ---------- */

await goto("");
await evaluate(`document.querySelector('[data-view="import"]').click()`);
await waitForSelector("#lumen-region .lumen-card:not(.is-skel)");
await send("Emulation.setDeviceMetricsOverride", { width: 560, height: 820, deviceScaleFactor: 2, mobile: false });
await sleep(500);
const overflow = await evaluate(`(() => {
  const card = document.querySelector(".lumen-card");
  const panel = document.querySelector(".panel") ?? document.body;
  const off = card.getBoundingClientRect().right - panel.getBoundingClientRect().right;
  return { overflowPx: Math.round(off), cardWidth: Math.round(card.getBoundingClientRect().width) };
})()`);
check("窄窗口下卡片不横向溢出", overflow.overflowPx <= 0, true);
await shot("09-lumen-narrow.png");

/* ---------- 收尾 ---------- */

console.log("");
if (problems.length) {
  console.log(`发现 ${problems.length} 个页面错误：`);
  for (const p of problems) console.log(`  - ${p}`);
} else {
  console.log("页面没有未捕获异常，也没有 console.error");
}

const failed = results.filter((r) => !r.ok);
console.log("");
console.log(failed.length ? `FAILED ${failed.length}/${results.length}` : `ALL PASS ${results.length}/${results.length}`);
console.log(`截图目录：${SHOTS}`);

ws.close();
child.kill();
process.exit(failed.length || problems.length ? 1 : 0);
