// 验收脚本：连上桌面应用（WebView2），把关键界面上的实际文字取出来核对
const PORT = 9333;
const targets = await (await fetch(`http://127.0.0.1:${PORT}/json/list`)).json();
const page = targets.find((t) => t.type === "page" && t.webSocketDebuggerUrl);
if (!page) {
  console.error("no debuggable page");
  process.exit(1);
}

const ws = new WebSocket(page.webSocketDebuggerUrl);
await new Promise((r) => ws.addEventListener("open", r, { once: true }));
let seq = 0;
const pending = new Map();
ws.addEventListener("message", (e) => {
  const m = JSON.parse(e.data);
  if (m.id && pending.has(m.id)) {
    pending.get(m.id)(m.result);
    pending.delete(m.id);
  }
});

function evaluate(expression) {
  return new Promise((resolve) => {
    const id = ++seq;
    pending.set(id, (r) => {
      if (r.exceptionDetails) resolve("EXC " + r.exceptionDetails.exception?.description);
      else resolve(r.result.value);
    });
    ws.send(
      JSON.stringify({
        id,
        method: "Runtime.evaluate",
        params: { expression, awaitPromise: true, returnByValue: true },
      }),
    );
  });
}

const wait = (ms) => new Promise((r) => setTimeout(r, ms));
const text = (sel) =>
  evaluate(
    `(document.querySelector(${JSON.stringify(sel)})?.textContent ?? "").replace(/\\s+/g, " ").trim()`,
  );
const count = (sel) => evaluate(`document.querySelectorAll(${JSON.stringify(sel)}).length`);

const report = [];
const check = (label, actual, expected) => {
  const ok = String(actual) === String(expected);
  report.push({ label, actual, expected, ok });
  console.log(`${ok ? "PASS" : "FAIL"}  ${label}  →  ${actual}`);
};

const nav = (view) => evaluate(`document.querySelector('[data-act="nav"][data-view="${view}"]').click()`);

await nav("library");
await wait(500);
const libraryRows = await count("#list-region .row");
check("侧栏收录数", await text(".rail-note"), `已收录 ${libraryRows} 个应用`);
check("页面标题", await text(".head-title h1"), "库");
check("库中行数", libraryRows >= 6, true);

await evaluate(`(() => {
  const i = document.querySelector('#q');
  i.value = '7-zip';
  i.dispatchEvent(new Event('input', { bubbles: true }));
})()`);
await wait(400);
check("搜索 7-zip", await count("#list-region .row"), 1);

await evaluate(`(() => {
  const i = document.querySelector('#q');
  i.value = 'zzzz';
  i.dispatchEvent(new Event('input', { bubbles: true }));
})()`);
await wait(400);
check("搜索无结果提示", await text(".empty h2"), "没有匹配的应用");
await evaluate(`(() => {
  const i = document.querySelector('#q');
  i.value = '';
  i.dispatchEvent(new Event('input', { bubbles: true }));
})()`);
await wait(400);
check("清空搜索后恢复", await count("#list-region .row"), libraryRows);

// 导入页：入口 → 扫描
await nav("import");
await wait(500);
check("导入页入口卡", await count(".opt"), 2);
await evaluate(`document.querySelector('[data-act="scan"]').click()`);
let scanned = false;
for (let i = 0; i < 50; i++) {
  await wait(400);
  if ((await count(".cand-foot")) > 0) {
    scanned = true;
    break;
  }
}
check("扫描出候选", scanned, true);
check("候选行数", await count(".row-cand"), 48);
const existsRows = await count(".row-cand.is-exists");
check("候选标题含已在库数量", (await text(".sect")).includes(`其中 ${existsRows} 个已在库中`), true);
report.push({ label: "候选底栏", actual: await text(".cand-foot"), ok: true });
console.log("候选底栏:", await text(".cand-foot"));

// 加入一个程序（挑候选表里第一个还能加的），跑完再移除，别把真实库越跑越长
const addedNames = await evaluate(`(() => {
  const rows = Array.from(document.querySelectorAll('.row-cand:not(.is-exists)'));
  const target = rows[0];
  if (!target) return [];
  // 默认已经勾上的行再点一次会取消，只对没勾的点一下
  if (!target.classList.contains('is-picked')) target.click();
  return [...document.querySelectorAll('.row-cand.is-picked')]
    .map((r) => ((r.querySelector('.row-name')?.textContent) || '').trim());
})()`);
await wait(300);
console.log("勾选后底栏:", await text(".cand-foot"));
await evaluate(`document.querySelector('[data-act="add-selected"]').click()`);
await wait(900);
check("加入后页面", await text(".head-title h1"), "库");
const afterAdd = await count("#list-region .row");
report.push({ label: "加入后行数", actual: afterAdd, ok: afterAdd >= 7 });
console.log("加入后行数:", afterAdd);

// 收尾：把这次验收加进去的记录逐条移除，库回到原样
for (const name of addedNames) {
  await evaluate(`(() => {
    const row = [...document.querySelectorAll('#list-region .row')]
      .find((r) => ((r.querySelector('.row-name')?.textContent || '').trim()) === ${JSON.stringify(name)});
    row?.querySelector('[data-act="remove"]')?.click();
  })()`);
  await wait(500);
}
await wait(300);
console.log("清理后行数:", await count("#list-region .row"));

// 打开一个应用：界面只刷新数据，不该重放入场
await evaluate(`document.querySelector('.row[data-act="open"]').click()`);
await wait(450);
check(
  "打开后不重放入场",
  await evaluate(`(() => {
    const panel = document.querySelector('.panel');
    const rows = [...document.querySelectorAll('.row')];
    const running = rows.filter((r) => r.getAnimations().some((a) => a.playState === 'running')).length;
    return panel.classList.contains('is-enter') || running > 0;
  })()`),
  false,
);

// 设置页
await nav("settings");
await wait(500);
check("设置页标题", await text(".head-title h1"), "设置");
const setRows = await evaluate(
  "Array.from(document.querySelectorAll('.set-row')).map(r => (r.querySelector('.row-name')?.textContent||'').trim()).join('|')",
);
console.log("设置项:", setRows);
report.push({ label: "设置项完整", actual: setRows, ok: setRows.includes("数据目录") && setRows.includes("扫描范围") });

const failed = report.filter((r) => !r.ok);
console.log(`\n合计 ${report.length} 项，失败 ${failed.length} 项`);
ws.close();