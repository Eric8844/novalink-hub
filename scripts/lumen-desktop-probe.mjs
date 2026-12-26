// 对着真实桌面应用（WebView2）跑一遍 Lumen Next 卡片：验证的是 Rust 核心直连 GitHub 的结果，
// 不是浏览器里的示例数据。跑之前先启动带调试端口的应用：
//
//   $env:WEBVIEW2_ADDITIONAL_BROWSER_ARGUMENTS = "--remote-debugging-port=9333"
//   .\src-tauri\target\release\novalink-hub.exe
//   node scripts/lumen-desktop-probe.mjs
import { mkdirSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { setTimeout as sleep } from "node:timers/promises";

const DEBUG = process.env.HUB_DEBUG ?? "http://127.0.0.1:9333";
const SHOTS = join(tmpdir(), "hub-shots");
mkdirSync(SHOTS, { recursive: true });

const results = [];
const problems = [];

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

const targets = await (await fetch(`${DEBUG}/json/list`)).json();
const page = targets.find((t) => t.type === "page");
if (!page) {
  console.error("没有找到应用窗口，先按上面的命令启动桌面端");
  process.exit(1);
}

const ws = new WebSocket(page.webSocketDebuggerUrl);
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
  await sleep(420);
  const res = await send("Page.captureScreenshot", { format: "png", fromSurface: true });
  if (!res.result?.data) {
    problems.push(`截图失败：${name}`);
    return;
  }
  const file = join(SHOTS, name);
  writeFileSync(file, Buffer.from(res.result.data, "base64"));
  console.log(`SHOT  ${file}`);
}

async function waitFor(expression, timeout = 20000) {
  const started = Date.now();
  while (Date.now() - started < timeout) {
    if (await evaluate(expression)) return true;
    await sleep(200);
  }
  return false;
}

await send("Runtime.enable");
await send("Page.enable");

// 真实核心：确认页面里接的是 TauriCore，而不是浏览器演示数据
check("跑的是真实应用", await evaluate(`!!window.__TAURI__`), true);

await evaluate(`document.querySelector('[data-view="import"]').click()`);
await sleep(500);
const appeared = await waitFor(`!!document.querySelector("#lumen-region .lumen-card, #lumen-region .series-note")`, 25000);
check("卡片或兜底提示出现", appeared, true);

const info = await evaluate(`(() => {
  const region = document.querySelector("#lumen-region");
  const text = (region?.innerText ?? "").replace(/\\s+/g, " ").trim();
  return {
    text,
    install: !!region?.querySelector('[data-act="lumen-install"]'),
    update: !!region?.querySelector('[data-act="lumen-update"]'),
    detail: !!region?.querySelector('[data-act="lumen-detail"]'),
    badge: region?.querySelector(".lumen-badge")?.textContent?.trim() ?? "",
    installed: text.includes("已安装"),
  };
})()`);

console.log(`\n卡片实际内容：${info.text}\n`);

const missing = /没公开|取不到|问不到/.test(info.text);

if (missing) {
  // 仓库私有或网络不通：必须是一句人话 + 没有安装按钮
  check("取不到安装包时不显示安装按钮", info.install || info.update, false);
  check("仍能打开说明", info.detail, true);
  check("给出状态标记", ["未公开", "暂时取不到"].includes(info.badge), true);
} else {
  checkMatch("卡片读到真实版本号", info.text, /v\d+\.\d+/);
  checkMatch("卡片读到仓库简介", info.text, /Minecraft|启动器|launcher/i);
  if (info.installed) {
    // 这台机器上已经装过：要么提示可更新，要么显示已装好，不能还挂着「一键安装」
    check("装过之后不再显示一键安装", info.install, false);
    check("装过之后给出下一步", info.update || /已装好/.test(info.text), true);
  } else {
    check("没装时给出一键安装", info.install, true);
  }
}

await shot("10-desktop-lumen-card.png");

// 说明弹层走的是真实 README 请求
if (info.detail) {
  await evaluate(`document.querySelector('[data-act="lumen-detail"]').click()`);
  const opened = await waitFor(`!!document.querySelector(".overlay.is-open .md")`);
  check("说明弹层打开", opened, true);
  await sleep(800);
  const shape = await evaluate(`(() => {
    const md = document.querySelector(".md");
    return {
      length: (md?.innerText ?? "").replace(/\\s+/g, " ").trim().length,
      heads: md?.querySelectorAll("h2, h3").length ?? 0,
      body: (md?.innerText ?? "").replace(/\\s+/g, " ").trim().slice(0, 90),
    };
  })()`);
  check("说明里有内容（不是空白）", shape.length > 20, true);
  console.log(`说明正文前 90 字：${shape.body}`);
  console.log(`说明里的二级/三级标题：${shape.heads} 个`);
  await shot("11-desktop-lumen-detail.png");
}

console.log("");
if (problems.length) {
  console.log(`页面问题 ${problems.length} 个：`);
  problems.forEach((p) => console.log("  - " + p));
} else {
  console.log("运行时无异常、无 console 报错");
}

const failed = results.filter((r) => !r.ok).length;
console.log(`\n合计 ${results.length} 项，失败 ${failed} 项`);
ws.close();
process.exit(failed || problems.length ? 1 : 0);
