import "./styles.css";
import type { AppRecord, FilterName, ScanCandidate, ViewName } from "./data";
import {
  createCore,
  IS_TAURI,
  watchCatalog,
  watchLumenNext,
  watchSeries,
  windowAction,
  type CatalogItem,
  type CatalogProgress,
  type HubCore,
  type LumenNextProgress,
  type SeriesProduct,
  type SeriesProgress,
} from "./core";
import { icon } from "./icons";
import { normalizeReadme, renderMarkdown, stripLeadingTitle } from "./markdown";
import {
  candidateList,
  catalogBadge,
  catalogCardActions,
  catalogSheet,
  catalogSheetFoot,
  libraryList,
  lumenCard,
  lumenSheet,
  panel,
  patchLumenCard,
  patchLumenLive,
  rail,
  seriesSection,
  seriesSide,
  syncCatalogProgress,
  type Store,
} from "./views";

const core: HubCore = createCore();

const store: Store = {
  view: "library",
  apps: [],
  candidates: null,
  picked: new Set<string>(),
  query: "",
  filter: "all",
  busy: null,
  scanning: false,
  env: null,
  series: null,
  seriesError: null,
  seriesBusy: null,
  seriesPercent: {},
  lumenNext: null,
  lumenNextError: null,
  lumenNextStage: "idle",
  lumenNextProgress: null,
  lumenDetail: { open: false, loading: false, html: "", error: null },
  detailKey: null,
  catalog: null,
  catalogError: null,
  catalogSource: "",
  catalogAt: null,
  catalogBusy: null,
  catalogStage: "idle",
  catalogProgress: null,
  catalogDetailId: null,
};

const root = document.getElementById("app")!;

root.innerHTML = `<div class="win">
  <header class="titlebar">
    <div class="titlebar-drag" data-tauri-drag-region></div>
    <div class="win-actions">
      <button class="win-btn" data-win="min" title="最小化">${icon("minus", 14)}</button>
      <button class="win-btn" data-win="max" title="最大化">${icon("square", 12)}</button>
      <button class="win-btn win-close" data-win="close" title="关闭">${icon("close", 13)}</button>
    </div>
  </header>
  <div class="shell">
    <aside class="rail" id="rail"></aside>
    <main class="panel" id="panel"></main>
  </div>
  <div class="toast" id="toast" role="status" aria-live="polite"></div>
  <div id="overlay-host"></div>
</div>`;

const railEl = document.getElementById("rail")!;
const panelEl = document.getElementById("panel")!;
const toastEl = document.getElementById("toast")!;
const overlayEl = document.getElementById("overlay-host")!;

// 说明里的截图可能因为网络或仓库没放图而加载失败：换成一句能读懂的话，
// 而不是让用户对着一枚碎图标猜这是不是页面坏了
overlayEl.addEventListener(
  "error",
  (event) => {
    const node = event.target as HTMLElement | null;
    if (!node || node.tagName !== "IMG") return;
    const note = document.createElement("span");
    note.className = "md-img-note";
    note.textContent = "这张截图暂时取不到，发布后会补上";
    // 留一份原地址：出问题时能一眼看出是哪张图没取到
    note.dataset.mdSrc = node.getAttribute("src") ?? "";
    node.replaceWith(note);
  },
  true,
);

if (!IS_TAURI) root.classList.add("is-preview");

/* ---------- 渲染 ---------- */

type PaintOptions = {
  /** 只在真正切换视图时播放入场，普通数据刷新不该重放 */
  animate?: boolean;
  /** 切视图时回到顶部，数据刷新时留在原位 */
  top?: boolean;
};

type FocusSnap = { selector: string; start: number | null; end: number | null } | null;

function snapFocus(scope: HTMLElement): FocusSnap {
  const active = document.activeElement as HTMLElement | null;
  if (!active || !scope.contains(active)) return null;
  if (active.id) {
    const field = active as HTMLInputElement;
    const hasRange = typeof field.selectionStart === "number";
    return {
      selector: `#${CSS.escape(active.id)}`,
      start: hasRange ? field.selectionStart : null,
      end: hasRange ? field.selectionEnd : null,
    };
  }
  const key = active.dataset.key;
  if (key) return { selector: `[data-key="${CSS.escape(key)}"]`, start: null, end: null };
  // 行内按钮：重绘后回到同一行的同一个动作上，键盘用户不会掉位置
  const row = active.closest<HTMLElement>("[data-id]");
  const act = active.dataset.act;
  if (row?.dataset.id && act) {
    return {
      selector: `[data-id="${CSS.escape(row.dataset.id)}"] [data-act="${CSS.escape(act)}"]`,
      start: null,
      end: null,
    };
  }
  return null;
}

function restoreFocus(snap: FocusSnap) {
  if (!snap) return;
  const next = panelEl.querySelector<HTMLElement>(snap.selector);
  if (!next) return;
  next.focus({ preventScroll: true });
  if (snap.start !== null && next instanceof HTMLInputElement) {
    next.setSelectionRange(snap.start, snap.end ?? snap.start);
  }
}

// 重绘会换掉 DOM 节点，光标位置得跟着人走，否则输入框会被"清空"
function swapHTML(scope: HTMLElement, html: string) {
  const snap = snapFocus(scope);
  scope.innerHTML = html;
  restoreFocus(snap);
}

function pulseEnter(el: HTMLElement) {
  el.classList.remove("is-enter");
  void el.offsetWidth;
  el.classList.add("is-enter");
  window.setTimeout(() => el.classList.remove("is-enter"), 720);
}

function navOffset(el: HTMLElement): number | null {
  const on = el.querySelector<HTMLElement>(".nav.is-on");
  return on ? on.offsetTop : null;
}

function paintRail() {
  const before = navOffset(railEl);
  railEl.innerHTML = rail(store);
  const ind = railEl.querySelector<HTMLElement>(".nav-ind");
  const after = navOffset(railEl);
  if (!ind) return;
  if (before === null || after === null || before === after) {
    ind.style.transform = `translateY(${after ?? 0}px)`;
    return;
  }
  // 先落到旧位置再滑到新位置，切换标签时底板是"移动"而不是"闪现"
  ind.style.transition = "none";
  ind.style.transform = `translateY(${before}px)`;
  void ind.offsetHeight;
  ind.style.transition = "";
  ind.style.transform = `translateY(${after}px)`;
}

function paintPanel(options: PaintOptions = {}) {
  const scrollTop = options.top ? 0 : panelEl.scrollTop;
  swapHTML(panelEl, panel(store));
  syncCandsClass();
  panelEl.scrollTop = scrollTop;
  // 上一轮入场的收尾计时器在窗口失焦时可能被系统拖后，重绘时顺手清掉，
  // 免得到时候这一轮数据刷新又把入场演一遍
  if (options.animate) pulseEnter(panelEl);
  else panelEl.classList.remove("is-enter");
}

function paint(options: PaintOptions = {}) {
  paintRail();
  paintPanel(options);
  paintSheet();
}

function repaintList() {
  const region = document.getElementById("list-region");
  if (region) swapHTML(region, libraryList(store));
}

// 候选列表的底栏要贴住面板下沿，所以这一态取消面板底部内边距
function syncCandsClass() {
  panelEl.classList.toggle("is-cands", store.view === "import" && !!store.candidates);
}

function paintSeries() {
  const region = document.getElementById("series-region");
  if (region) region.outerHTML = seriesSection(store);
}

async function loadSeries() {
  store.seriesError = null;
  store.series = null;
  if (store.view === "import") paintSeries();
  try {
    store.series = await core.series();
  } catch (err) {
    store.series = [];
    store.seriesError = friendly(err, "暂时问不到官网的软件清单，请稍后再试。");
  }
  if (store.view === "import") paintSeries();
}

function seriesItem(key: string): SeriesProduct | undefined {
  return store.series?.find((item) => item.key === key);
}

/** 系列行右侧的进度只换这一行的那一小块，不重建整个导入页 */
function patchSeriesSide(key: string) {
  if (store.view !== "import") return;
  const item = seriesItem(key);
  const side = item ? document.querySelector<HTMLElement>(`[data-series-side="${CSS.escape(key)}"]`) : null;
  if (item && side) side.innerHTML = seriesSide(item, store);
  else paintSeries();
}

async function downloadSeries(key: string) {
  const item = seriesItem(key);
  if (!item) return;
  if (!IS_TAURI) {
    store.seriesPercent[key] = 0;
    patchSeriesSide(key);
    await core.downloadSeries(item);
    store.seriesBusy = null;
    delete store.seriesPercent[key];
    patchSeriesSide(key);
    toast("预览模式下没有真的下载文件", "warn");
    return;
  }
  store.seriesBusy = key;
  store.seriesPercent[key] = 0;
  patchSeriesSide(key);
  try {
    await core.downloadSeries(item);
    toast(`${item.name} 已经下载好，安装包放在数据目录的 downloads 里`);
  } catch (err) {
    toast(friendly(err, "下载没有完成，检查网络后再试一次。"), "warn");
  } finally {
    store.seriesBusy = null;
    delete store.seriesPercent[key];
    patchSeriesSide(key);
  }
}

function openSeries(key: string) {
  const item = seriesItem(key);
  if (!item) return;
  void core.openSeries(item.page).catch((err) => {
    toast(friendly(err, "这个页面暂时打不开。"), "warn");
  });
}

function onSeriesProgress(p: SeriesProgress) {
  if (!store.series?.some((item) => item.key === p.key)) return;
  const percent = Math.max(0, Math.min(100, Math.round(p.percent)));
  const finished = p.state !== "running";
  if (store.seriesPercent[p.key] === percent && !finished) return;
  if (finished) {
    store.seriesBusy = store.seriesBusy === p.key ? null : store.seriesBusy;
    delete store.seriesPercent[p.key];
  } else {
    store.seriesPercent[p.key] = percent;
    store.seriesBusy = p.key;
  }
  patchSeriesSide(p.key);
}

/* ---------- Lumen Next ---------- */

function paintLumen() {
  const region = document.getElementById("lumen-region");
  // 整块换掉：卡片的状态（按钮 / 进度 / 已装版本）都在这一块里
  if (region) region.outerHTML = lumenCard(store);
}

function paintSheet() {
  overlayEl.innerHTML = catalogSheet(store) || lumenSheet(store);
}

/* ---------- 软件目录（NovaLink 服务器下发） ---------- */

// 服务器给的时间戳是秒，界面按毫秒比较；两种都兼容。
function catalogStamp(v: number | undefined): number {
  if (!v) return Date.now();
  return v < 1e12 ? v * 1000 : v;
}

async function loadCatalog(manual = false) {
  const had = store.catalog;
  store.catalogError = null;
  if (!had) paint();
  try {
    const res = await core.catalog();
    store.catalog = res.items;
    store.catalogSource = res.source || "";
    store.catalogAt = catalogStamp(res.fetched_at);
    store.catalogError = null;
  } catch (err) {
    const msg = friendly(err, "请检查网络，或确认 NovaLink 服务器正在运行。");
    if (had) toast(msg, "warn");
    else store.catalogError = msg;
  }
  if (store.view === "catalog" || store.catalogDetailId) paint();
  if (manual && !store.catalogError) toast("软件名单已是最新");
}

let catalogFrame = 0;

/** 只换某个软件卡片的动作区 / 弹层底栏，整页不重建，卡片不会重播入场动画 */
function catalogSlots(id: string): HTMLElement[] {
  return Array.from(
    document.querySelectorAll<HTMLElement>(
      `[data-catalog-slot="${CSS.escape(`card:${id}`)}"], [data-catalog-slot="${CSS.escape(`sheet:${id}`)}"]`,
    ),
  );
}

function catalogSlotHtml(slot: HTMLElement, item: CatalogItem, id: string): string {
  return slot.dataset.catalogSlot === `sheet:${id}` ? catalogSheetFoot(item, store) : catalogCardActions(item, store);
}

function paintCatalogProgress() {
  const id = store.catalogBusy;
  if (!id) return;
  const item = store.catalog?.find((i) => i.id === id);
  if (!item) return;
  // 正在下载且进度面板已经在页面上：只改进度条宽度和数字，保留节点
  if (store.catalogStage === "downloading" && syncCatalogProgress(document, item, store)) return;
  for (const card of document.querySelectorAll<HTMLElement>(`[data-catalog-id="${CSS.escape(id)}"]`)) {
    card.classList.add("is-busy");
  }
  for (const slot of catalogSlots(id)) slot.innerHTML = catalogSlotHtml(slot, item, id);
}

/** 同一帧里来多少条进度都只画一次 */
function scheduleCatalogProgress() {
  if (catalogFrame) return;
  catalogFrame = window.requestAnimationFrame(() => {
    catalogFrame = 0;
    paintCatalogProgress();
  });
}

/** 安装完成或失败后收尾：只刷新这张卡片与弹层里的状态 */
function settleCatalogCard(id: string) {
  const item = store.catalog?.find((i) => i.id === id);
  if (!item) return;
  for (const card of document.querySelectorAll<HTMLElement>(`[data-catalog-id="${CSS.escape(id)}"]`)) {
    card.classList.toggle("is-busy", store.catalogBusy === id);
  }
  for (const badge of document.querySelectorAll<HTMLElement>(`[data-catalog-badge="${CSS.escape(id)}"]`)) {
    badge.outerHTML = catalogBadge(item);
  }
  for (const slot of catalogSlots(id)) slot.innerHTML = catalogSlotHtml(slot, item, id);
}

function onCatalogProgress(p: CatalogProgress) {
  store.catalogBusy = p.id;
  store.catalogStage = p.state === "installing" ? "installing" : p.state === "resolving" ? "resolving" : "downloading";
  store.catalogProgress = p;
  // 安装完成的事件之后 installCatalogItem 会统一收尾并刷新，这里不再整页重绘
  if (p.state === "done") return;
  if (store.view === "catalog" || store.catalogDetailId === p.id) scheduleCatalogProgress();
}

async function installCatalogItem(id: string) {
  if (store.catalogBusy) {
    toast("还有一项正在下载或安装，等它完成再试。", "warn");
    return;
  }
  const item = store.catalog?.find((i) => i.id === id);
  if (!item) {
    toast("软件名单里找不到这一项，刷新后再试。", "warn");
    return;
  }
  store.catalogBusy = id;
  store.catalogStage = "resolving";
  store.catalogProgress = null;
  paintCatalogProgress();
  try {
    const path = await core.downloadCatalog(id);
    store.catalogStage = "installing";
    store.catalogProgress = {
      id,
      name: item.name,
      percent: 100,
      done: 0,
      total: 0,
      speed: 0,
      eta: 0,
      threads: 0,
      state: "installing",
      message: "正在安装，请稍等…",
    };
    paintCatalogProgress();
    const res = await core.installCatalog(id, path);
    store.catalog = res.items;
    store.catalogSource = res.source || store.catalogSource;
    store.catalogAt = catalogStamp(res.fetched_at);
    // 安装好的程序已经由后端自动记入软件库，这里把库列表同步过来
    try {
      store.apps = await core.list();
    } catch {
      /* 下次刷新库时还会再取一次 */
    }
    toast(item.id === "hub" ? "Hub 更新已开始，窗口会自动重启" : `${item.name} 已经安装完成`);
  } catch (err) {
    toast(friendly(err, "下载或安装没有完成，检查网络后再试一次。"), "warn");
  } finally {
    store.catalogBusy = null;
    store.catalogStage = "idle";
    store.catalogProgress = null;
    if (store.view === "catalog" || store.catalogDetailId) settleCatalogCard(id);
  }
}

function openCatalogGithub(repo: string) {
  if (!repo) return;
  void core.openSeries(`https://github.com/${repo}`).catch((err) => {
    toast(friendly(err, "这个页面暂时打不开。"), "warn");
  });
}

async function loadLumenNext() {
  const had = store.lumenNext;
  store.lumenNextError = null;
  try {
    store.lumenNext = await core.lumenNext();
  } catch (err) {
    // 已经显示过卡片时不要把它换成一句报错：那等于把用户手里的信息拿走
    if (had) toast(friendly(err, "暂时问不到 Lumen Next 的最新版本，稍后再试一次。"), "warn");
    else store.lumenNextError = friendly(err, "暂时问不到 Lumen Next 的仓库，请稍后再试。");
  }
  if (store.view === "import") paintLumen();
}

function onLumenProgress(p: LumenNextProgress) {
  if (p.key !== "lumen-next") return;
  if (p.state === "installing") {
    store.lumenNextStage = "installing";
  } else if (p.state === "done") {
    store.lumenNextProgress = p;
  } else {
    store.lumenNextStage = "downloading";
    store.lumenNextProgress = p;
  }
  if (store.view !== "import") return;
  // 下载进行中且进度面板已在页面上：只改数字；阶段切换时才替换那一小块
  const pane = document.querySelector<HTMLElement>('#lumen-region [data-lumen-progress][data-lumen-stage="downloading"]');
  if (pane && store.lumenNextStage === "downloading" && store.lumenNextProgress) patchLumenLive(pane, p);
  else patchLumenCard(store);
}

async function openLumenDetail() {
  store.detailKey = store.lumenNext?.key ?? "lumen-next";
  store.lumenDetail = { open: true, loading: true, html: "", error: null };
  paintSheet();
  // 键盘用户打开弹层后，焦点应该落在弹层里，Esc 才有得退
  window.requestAnimationFrame(() => {
    overlayEl.querySelector<HTMLElement>('[data-act="lumen-detail-close"]')?.focus({ preventScroll: true });
  });
  try {
    const source = await core.lumenNextReadme();
    const info = store.lumenNext;
    const body = normalizeReadme(source);
    store.lumenDetail = {
      open: true,
      loading: false,
      html: renderMarkdown(stripLeadingTitle(body, info?.name ?? "NovaLink Lumen Next"), {
        repo: info?.repo ?? "Eric8844/novalink-lumen-next",
        branch: info?.branch || "main",
      }),
      error: null,
    };
  } catch (err) {
    store.lumenDetail = {
      open: true,
      loading: false,
      html: "",
      error: friendly(err, "说明没能加载出来，检查网络后再试一次。"),
    };
  }
  paintSheet();
}

function closeLumenDetail() {
  store.lumenDetail = { open: false, loading: false, html: "", error: null };
  paintSheet();
}

async function installLumenNext() {
  const info = store.lumenNext;
  if (!info || store.lumenNextStage !== "idle") return;

  if (!info.available || !info.downloadUrl) {
    toast(info.reason || "现在还没有可以安装的版本，等发布后再试一次。", "warn");
    return;
  }

  store.lumenNextStage = "downloading";
  store.lumenNextProgress = null;
  patchLumenCard(store);

  let path = "";
  try {
    path = await core.downloadLumenNext();
  } catch (err) {
    store.lumenNextStage = "idle";
    store.lumenNextProgress = null;
    patchLumenCard(store);
    toast(friendly(err, "安装包没有下载完成，检查网络后再试一次。"), "warn");
    return;
  }

  // 下好直接接着装：这两步对用户是同一件事，中间不该让他再点一次
  store.lumenNextStage = "installing";
  patchLumenCard(store);
  try {
    store.lumenNext = await core.installLumenNext(path);
    toast(`${info.name} 已经装好，可以直接用了`);
  } catch (err) {
    toast(friendly(err, "安装包下载好了，但安装没有跑完，可以再试一次。"), "warn");
  } finally {
    store.lumenNextStage = "idle";
    store.lumenNextProgress = null;
    patchLumenCard(store);
    // 装完再问一次仓库与登记信息，卡片上的「已安装」才是真的
    void loadLumenNext();
  }
}

function openLumenRepo() {
  const target = store.lumenNext?.repoUrl || "https://github.com/Eric8844/novalink-lumen-next";
  void core.openSeries(target).catch(() => toast("这个页面暂时打不开。", "warn"));
}

function repaintCandidates(animate = false) {  const region = document.getElementById("cand-region");
  if (region) {
    swapHTML(region, candidateList(store));
    if (animate) pulseEnter(region);
    else region.classList.remove("is-enter");
  }
  syncCandsClass();
}

/* ---------- 提示 ---------- */

function flashRow(id: string) {
  const row = panelEl.querySelector<HTMLElement>(`.row[data-id="${CSS.escape(id)}"]`);
  if (!row) return;
  row.classList.add("is-opening");
  window.setTimeout(() => row.classList.remove("is-opening"), 600);
}

let toastTimer = 0;

function toast(message: string, kind: "ok" | "warn" = "ok") {
  toastEl.textContent = message;
  toastEl.className = `toast is-in${kind === "warn" ? " is-warn" : ""}`;
  window.clearTimeout(toastTimer);
  toastTimer = window.setTimeout(() => {
    toastEl.className = "toast";
  }, 2200);
}

function friendly(err: unknown, fallback: string): string {
  const raw = err instanceof Error ? err.message : String(err ?? "");
  if (/denied|拒绝|access is denied/i.test(raw)) return "没有访问这个程序的权限，换个位置再试一次。";
  if (/not found|找不到|系统找不到/i.test(raw)) return "这个程序已经不在了，可能被移动或删除。";
  return fallback;
}

/* ---------- 数据动作 ---------- */

let busy = false;

async function guard(work: () => Promise<void>) {
  if (busy) return;
  busy = true;
  try {
    await work();
  } catch (err) {
    toast(friendly(err, "操作没有完成，请再试一次。"), "warn");
  } finally {
    busy = false;
  }
}

async function refreshLibrary() {
  store.apps = await core.list();
  paint();
}

async function openApp(id: string) {
  const app = store.apps.find((a) => a.id === id);
  await guard(async () => {
    await core.launch(id);
    store.apps = await core.list();
    paint();
    flashRow(id);
    toast(app ? `已打开 ${app.name}` : "已打开");
  });
}

async function togglePin(id: string) {
  const app = store.apps.find((a) => a.id === id);
  if (!app) return;
  await guard(async () => {
    await core.pin(id, !app.pinned);
    store.apps = await core.list();
    paint();
    toast(app.pinned ? `已取消固定 ${app.name}` : `${app.name} 已固定到顶部`);
  });
}

async function removeApp(id: string) {
  const app = store.apps.find((a) => a.id === id);
  if (!app) return;
  await guard(async () => {
    await core.remove(id);
    store.apps = await core.list();
    paint();
    toast(`${app.name} 已从库中移除`);
  });
}

async function revealApp(id: string) {
  await guard(async () => {
    await core.reveal(id);
    if (!IS_TAURI) toast("预览模式下不会打开文件夹", "warn");
  });
}

async function importFile() {
  await guard(async () => {
    const picked = await core.pick();
    if (!picked) return;
    store.apps = await core.add([picked]);
    if (store.view === "import") {
      store.view = "library";
      store.candidates = null;
      store.picked.clear();
    }
    paint({ animate: true, top: true });
    toast(`${picked.name} 已加入库`);
  });
}

async function scan() {
  if (store.scanning) return;
  store.scanning = true;
  store.candidates = null;
  store.picked.clear();
  if (store.view !== "import") {
    store.view = "import";
    paint({ animate: true, top: true });
  } else {
    repaintCandidates();
  }
  try {
    const found = await core.scan();
    store.candidates = found;
    // 已经在库里的程序不再默认勾选，避免重复加入
    const known = new Set(store.apps.map((a) => a.exe.toLowerCase()));
    const fresh = found.filter((c) => !known.has(c.exe.toLowerCase()));
    // 安装器、运行库这类东西几乎不会有人想加进桌面库，默认勾选时先跳过
    const NOISY = /setup|installer|install|update|upgrade|redistributable|runtime|sdk|driver|package/i;
    const likelier = fresh.filter((c) => !NOISY.test(c.name));
    const shortlist = (likelier.length >= 3 ? likelier : fresh).slice(0, 3);
    store.picked = new Set(shortlist.map((c) => c.key));
  } catch (err) {
    store.candidates = [];
    toast(friendly(err, "没有扫描完成，请再试一次。"), "warn");
  } finally {
    store.scanning = false;
    // 候选是一次性冒出来的，给这一批一次入场；之后勾选/全选都不再重放
    repaintCandidates(true);
  }
}

async function addSelected() {
  const items: ScanCandidate[] = (store.candidates ?? []).filter((c) => store.picked.has(c.key));
  if (!items.length) return;
  await guard(async () => {
    store.apps = await core.add(items);
    store.candidates = null;
    store.picked.clear();
    store.view = "library";
    paint({ animate: true, top: true });
    toast(`已加入 ${items.length} 个应用`);
  });
}

/* ---------- 窗口控制 ---------- */

async function handleWindowAction(action: "min" | "max" | "close") {
  if (!IS_TAURI) {
    toast("预览模式下窗口控制不可用", "warn");
    return;
  }
  try {
    const state = await windowAction(action);
    root.classList.toggle("is-maximized", !!state?.maximized);
  } catch (err) {
    toast(friendly(err, "这一步没有完成，可以再试一次。"), "warn");
  }
}

/* ---------- 事件 ---------- */

// 拖动区双击放大/恢复，是无边框窗口里用户最习惯的动作
root.addEventListener("dblclick", (event) => {
  const target = event.target as HTMLElement;
  if (target.closest("[data-tauri-drag-region]")) void handleWindowAction("max");
});

root.addEventListener("click", (event) => {
  const target = event.target as HTMLElement;

  // 点遮罩空白处关掉说明弹层（点内容区不关）
  if (target.id === "overlay") {
    if (store.catalogDetailId) {
      store.catalogDetailId = null;
      paintSheet();
    } else closeLumenDetail();
    return;
  }

  const winBtn = target.closest<HTMLElement>("[data-win]");
  if (winBtn) {
    void handleWindowAction(winBtn.dataset.win as "min" | "max" | "close");
    return;
  }

  const hit = target.closest<HTMLElement>("[data-act]");
  if (!hit) return;
  const act = hit.dataset.act!;

  switch (act) {
    case "nav": {
      const next = hit.dataset.view as ViewName;
      if (next === store.view) break;
      store.view = next;
      paint({ animate: true, top: true });
      if (next === "catalog" && !store.catalog && !store.catalogBusy) void loadCatalog();
      break;
    }
    case "catalog-refresh":
      if (store.catalogBusy) toast("还有一项正在下载或安装，等它完成再刷新", "warn");
      else void loadCatalog(true);
      break;
    case "catalog-install":
      void installCatalogItem(hit.dataset.id!);
      break;
    case "catalog-open":
      store.catalogDetailId = hit.dataset.id ?? null;
      paintSheet();
      break;
    case "catalog-close":
      store.catalogDetailId = null;
      paintSheet();
      break;
    case "catalog-github":
      openCatalogGithub(hit.dataset.repo ?? "");
      break;
    case "open":
      void openApp(hit.dataset.id!);
      break;
    case "pin":
      void togglePin(hit.dataset.id!);
      break;
    case "remove":
      void removeApp(hit.dataset.id!);
      break;
    case "reveal":
      void revealApp(hit.dataset.id!);
      break;
    case "import-file":
      void importFile();
      break;
    case "scan":
      void scan();
      break;
    case "toggle-cand":
      toggleCandidate(hit.dataset.key!);
      break;
    case "select-all":
      toggleAll();
      break;
    case "add-selected":
      void addSelected();
      break;
    case "clear-cands":
      store.candidates = null;
      store.picked.clear();
      repaintCandidates();
      break;
    case "filter":
      store.filter = hit.dataset.filter as FilterName;
      paint({ top: true });
      break;
    case "clear-query":
      store.query = "";
      paint({ top: true });
      break;
    case "goto-import":
      store.view = "import";
      paint({ animate: true, top: true });
      break;
    case "series-download":
      void downloadSeries(hit.dataset.key!);
      break;
    case "series-open":
      openSeries(hit.dataset.key!);
      break;
    case "reload-series":
      if (store.seriesBusy) toast("还有一条在下载，等它完成再刷新", "warn");
      else void loadSeries();
      break;
    case "open-data":
      if (IS_TAURI) void core.reveal("").catch(() => toast("打不开数据目录", "warn"));
      else toast("预览模式下没有数据目录", "warn");
      break;
    case "lumen-detail":
      void openLumenDetail();
      break;
    case "lumen-detail-close":
      closeLumenDetail();
      break;
    case "lumen-install":
      void installLumenNext();
      break;
    case "lumen-repo":
      openLumenRepo();
      break;
    case "reload-lumen":
      if (store.lumenNextStage !== "idle") toast("安装还在进行，等它完成再刷新", "warn");
      else void loadLumenNext();
      break;
    case "reload-lumen-detail":
      void openLumenDetail();
      break;
  }
});

function toggleCandidate(key: string) {
  if (store.picked.has(key)) store.picked.delete(key);
  else store.picked.add(key);
  const row = panelEl.querySelector<HTMLElement>(`[data-key="${CSS.escape(key)}"]`);
  const on = store.picked.has(key);
  if (row) {
    row.classList.toggle("is-picked", on);
    row.setAttribute("aria-checked", String(on));
    row.querySelector(".check")?.classList.toggle("is-on", on);
  }
  updateCandFoot();
}

function toggleAll() {
  // 已在库中的条目不可勾选，所以“全选”只作用于还能加入的那些
  const known = new Set(store.apps.map((a) => a.exe.toLowerCase()));
  const all = (store.candidates ?? []).filter((c) => !known.has(c.exe.toLowerCase()));
  const pickedAll = all.length > 0 && all.every((c) => store.picked.has(c.key));
  store.picked = pickedAll ? new Set() : new Set(all.map((c) => c.key));
  repaintCandidates();
}

function updateCandFoot() {
  const count = panelEl.querySelector(".cand-count");
  if (count) count.textContent = `已选 ${store.picked.size} 项`;
  const btn = panelEl.querySelector<HTMLButtonElement>('[data-act="add-selected"]');
  if (btn) btn.disabled = store.picked.size === 0;
  const allBtn = panelEl.querySelector('[data-act="select-all"]');
  const known = new Set(store.apps.map((a) => a.exe.toLowerCase()));
  const all = (store.candidates ?? []).filter((c) => !known.has(c.exe.toLowerCase()));
  if (allBtn)
    allBtn.textContent = all.length > 0 && all.every((c) => store.picked.has(c.key)) ? "取消全选" : "全选";
}

document.addEventListener("input", (event) => {
  const el = event.target as HTMLElement;
  if (el.id !== "q") return;
  store.query = (el as HTMLInputElement).value;
  repaintList();
});

document.addEventListener("keydown", (event) => {
  const el = event.target as HTMLElement;
  const typing = el.tagName === "INPUT" || el.tagName === "TEXTAREA";

  if (event.key === "/" && !typing) {
    event.preventDefault();
    document.getElementById("q")?.focus();
    return;
  }
  if (event.key === "Escape") {
    if (store.catalogDetailId) {
      store.catalogDetailId = null;
      paintSheet();
      return;
    }
    if (store.lumenDetail.open) {
      closeLumenDetail();
      panelEl.querySelector<HTMLElement>('[data-act="lumen-detail"]')?.focus({ preventScroll: true });
      return;
    }
    if (typing) (el as HTMLInputElement).blur();
    if (store.query) {
      store.query = "";
      const input = document.getElementById("q") as HTMLInputElement | null;
      if (input) input.value = "";
      repaintList();
    }
  }
  if (el.matches(".row-cand") && (event.key === "Enter" || event.key === " ")) {
    event.preventDefault();
    toggleCandidate(el.dataset.key!);
  }
});

/* ---------- 启动 ---------- */

async function boot() {
  const wanted = new URLSearchParams(location.search).get("view");
  if (wanted === "import" || wanted === "settings" || wanted === "library" || wanted === "catalog") {
    store.view = wanted;
  }
  // 先把数据拿到再画：否则会先画一遍空库、再画一遍有内容的，入场要放两回
  try {
    store.env = await core.env();
    store.apps = await core.list();
  } catch {
    toast("没有读到本机应用列表，请重新打开一次。", "warn");
  }
  paint({ animate: true, top: true });
  watchSeries(onSeriesProgress);
  watchLumenNext(onLumenProgress);
  watchCatalog(onCatalogProgress);
  // 软件名单不挡首屏：先让用户看到库，再在后台去问服务器
  void loadCatalog();
  // 清单不挡首屏：先让用户看到库，再去问官网
  if (store.view === "import") void loadSeries();
  // 需求：Hub 启动后就在后台查一次最新发布，卡片上的「可更新」进页面就能看见
  void loadLumenNext();
}

void boot();

// 进导入页时才去问清单，没进过就不会白等一次网络
document.addEventListener("click", (event) => {
  const hit = (event.target as HTMLElement).closest<HTMLElement>('[data-act="nav"][data-view="import"], [data-act="goto-import"]');
  if (!hit) return;
  if (!store.series && !store.seriesError) void loadSeries();
  if (!store.lumenNext && !store.lumenNextError) void loadLumenNext();
});

export type { AppRecord };
