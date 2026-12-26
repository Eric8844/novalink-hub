import type { AppRecord, FilterName, ScanCandidate, ViewName } from "./data";
import { detailLine, fmtBytes, fmtDate, fmtEta, fmtSize, fmtSpeed, fmtWhen, initialOf, tileStyle } from "./data";
import { icon, novaMark } from "./icons";
import type {
  CatalogItem,
  CatalogProgress,
  EnvInfo,
  LumenNextInfo,
  LumenNextProgress,
  SeriesProduct,
} from "./core";
import { isSeriesApp } from "./core";

/** 说明弹层：内容准备好了才画，不拿空白屏对着用户 */
export interface LumenDetailState {
  open: boolean;
  loading: boolean;
  /** 已渲染好的说明 HTML */
  html: string;
  error: string | null;
}

export interface Store {
  view: ViewName;
  apps: AppRecord[];
  candidates: ScanCandidate[] | null;
  picked: Set<string>;
  query: string;
  filter: FilterName;
  busy: string | null;
  scanning: boolean;
  env: EnvInfo | null;
  /** NovaLink 系列：官网清单，null 表示还没去问过 */
  series: SeriesProduct[] | null;
  seriesError: string | null;
  seriesBusy: string | null;
  seriesPercent: Record<string, number>;
  /** Lumen Next：仓库说明与最新发布，null 表示还在问 */
  lumenNext: LumenNextInfo | null;
  lumenNextError: string | null;
  /** idle / downloading / installing，界面据此决定按钮与进度条 */
  lumenNextStage: "idle" | "downloading" | "installing";
  lumenNextProgress: LumenNextProgress | null;
  lumenDetail: LumenDetailState;
  /** 弹层里显示哪个产品（目前只有 Lumen Next，留个字段以后好扩展） */
  detailKey: string | null;
  /** 服务器下发的软件名单，null 表示还在取 */
  catalog: CatalogItem[] | null;
  catalogError: string | null;
  catalogSource: string;
  catalogAt: number | null;
  /** 正在下载或安装的那一项 */
  catalogBusy: string | null;
  catalogStage: "idle" | "resolving" | "downloading" | "installing";
  catalogProgress: CatalogProgress | null;
  /** 打开介绍弹层的软件 id */
  catalogDetailId: string | null;
}

const NAV: Array<{ view: ViewName; label: string; ic: string }> = [
  { view: "catalog", label: "软件", ic: "download" },
  { view: "library", label: "库", ic: "grid" },
  { view: "import", label: "导入", ic: "plus" },
  { view: "settings", label: "设置", ic: "settings" },
];

export function rail(s: Store): string {
  const items = NAV.map((n) => {
    const on = s.view === n.view;
    const badge =
      n.view === "library" && s.apps.length > 0
        ? `<span class="nav-badge">${s.apps.length}</span>`
        : "";
    return `<button class="nav${on ? " is-on" : ""}" data-act="nav" data-view="${n.view}">
      ${icon(n.ic, 17)}
      <span>${n.label}</span>${badge}
    </button>`;
  }).join("");

  const foot = s.env?.preview
    ? `<span class="rail-note">${icon("alert", 13)} 预览模式，数据不会写入磁盘</span>`
    : `<span class="rail-note">已收录 ${s.apps.length} 个应用</span>`;

  return `<div class="rail-brand">${novaMark(24)}<span>NovaLink Hub</span></div>
    <nav class="nav-list"><span class="nav-ind" aria-hidden="true"></span>${items}</nav>
    <div class="rail-foot">${foot}</div>`;
}

function tile(name: string, cls = "tile"): string {
  return `<span class="${cls}" style="${tileStyle(name)}" aria-hidden="true">${initialOf(name)}</span>`;
}

function matches(app: AppRecord, q: string): boolean {
  if (!q) return true;
  const needle = q.toLowerCase();
  return [app.name, app.publisher, app.version, app.exe]
    .filter(Boolean)
    .some((v) => v!.toLowerCase().includes(needle));
}

function visibleApps(s: Store): AppRecord[] {
  let list = s.apps.filter((a) => matches(a, s.query));
  if (s.filter === "pinned") list = list.filter((a) => a.pinned);
  // NovaLink 自家软件始终排在列表最前面，其余再按固定 / 名称排
  const seriesFirst = (a: AppRecord, b: AppRecord) => Number(isSeriesApp(b)) - Number(isSeriesApp(a));
  if (s.filter === "recent") {
    list = list
      .filter((a) => a.lastOpened)
      .sort((a, b) => seriesFirst(a, b) || (b.lastOpened ?? 0) - (a.lastOpened ?? 0));
  } else {
    list = [...list].sort((a, b) => {
      const bySeries = seriesFirst(a, b);
      if (bySeries) return bySeries;
      if (a.pinned !== b.pinned) return a.pinned ? -1 : 1;
      return a.name.localeCompare(b.name, "zh-CN");
    });
  }
  return list;
}

function appRow(app: AppRecord, i: number, showWhen: boolean): string {
  const pin = app.pinned ? `<span class="pin-dot" title="已固定"></span>` : "";
  const when = showWhen ? fmtWhen(app.lastOpened) : "";
  return `<div class="row" data-act="open" data-id="${app.id}" style="--i:${Math.min(i, 12)}">
    ${tile(app.name)}
    <div class="row-main">
      <div class="row-name">${escapeHtml(app.name)}${pin}${isSeriesApp(app) ? seriesTag() : ""}</div>
      <div class="row-meta"><span>${escapeHtml(detailLine(app)) || "本地程序"}</span></div>
    </div>
    <div class="row-side">
      <span class="row-when">${when}</span>
      <span class="row-open-hint" aria-hidden="true">打开</span>
      <div class="row-acts">
        <button class="icon-btn" data-act="pin" data-id="${app.id}" title="${app.pinned ? "取消固定" : "固定到顶部"}">${icon("pin", 15)}</button>
        <button class="icon-btn" data-act="reveal" data-id="${app.id}" title="在文件夹中显示">${icon("folder", 15)}</button>
        <button class="icon-btn danger" data-act="remove" data-id="${app.id}" title="从库中移除">${icon("trash", 15)}</button>
      </div>
    </div>
  </div>`;
}

/** NovaLink 自家软件的标记：薄荷星 + 字样，库列表里一眼认出来 */
function seriesTag(): string {
  return `<span class="series-tag" title="NovaLink 系列软件">${novaMark(11)}NovaLink</span>`;
}

export function libraryList(s: Store): string {
  const list = visibleApps(s);
  if (!s.apps.length) return emptyLibrary();
  if (!list.length)
    return `<div class="empty empty-sm">
      <div class="empty-art">${icon("search", 22)}</div>
      <h2>没有匹配的应用</h2>
      <p>换个关键词，或者切换上面的筛选条件。</p>
      <button class="btn" data-act="clear-query">清除搜索</button>
    </div>`;
  const totalMb = s.apps.reduce((sum, a) => sum + (a.sizeMb ?? 0), 0);
  return `<div class="list">${list
    .map((a, i) => appRow(a, i, s.filter === "recent"))
    .join("")}</div>
  <div class="list-foot">
    <button class="link-btn" data-act="goto-import">导入更多应用</button>
    <span class="list-foot-sum">共 ${fmtSize(totalMb)}</span>
  </div>`;
}

function emptyLibrary(): string {
  return `<div class="empty">
    <div class="empty-art">${icon("layers", 24)}</div>
    <h2>库里还没有应用</h2>
    <p>把本机的程序加进来，之后就能在一个地方打开、固定和管理它们。</p>
    <div class="empty-acts">
      <button class="btn btn-primary" data-act="import-file">${icon("plus", 15)} 选择程序文件</button>
      <button class="btn" data-act="goto-import">${icon("scan", 15)} 扫描本机软件</button>
    </div>
  </div>`;
}

function filterChips(s: Store): string {
  const counts: Record<FilterName, number> = {
    all: s.apps.length,
    pinned: s.apps.filter((a) => a.pinned).length,
    recent: s.apps.filter((a) => a.lastOpened).length,
  };
  const names: Record<FilterName, string> = { all: "全部", pinned: "已固定", recent: "最近使用" };
  const chips = (Object.keys(names) as FilterName[])
    .map(
      (f) =>
        `<button class="chip${s.filter === f ? " is-on" : ""}" data-act="filter" data-filter="${f}">${names[f]}<span class="chip-n">${counts[f]}</span></button>`,
    )
    .join("");
  return `<div class="chips">${chips}</div>`;
}

function libraryView(s: Store): string {
  const pinned = s.apps.filter((a) => a.pinned).length;
  return `<header class="head">
    <div class="head-title">
      <h1>库</h1>
      <p class="head-sub">${s.apps.length} 个应用${pinned ? ` · ${pinned} 个已固定` : ""}</p>
    </div>
    <div class="head-tools">
      <label class="search">
        <span class="search-ic">${icon("search", 15)}</span>
        <input id="q" type="search" placeholder="搜索名称、发行方或路径" value="${escapeAttr(s.query)}" autocomplete="off" spellcheck="false">
      </label>
      <button class="btn btn-primary" data-act="import-file">${icon("plus", 15)} 导入应用</button>
    </div>
  </header>
  ${s.apps.length ? filterChips(s) : ""}
  <div id="list-region">${libraryList(s)}</div>`;
}

function optionCard(act: string, ic: string, title: string, desc: string): string {
  return `<button class="opt" data-act="${act}">
    <span class="opt-ic">${icon(ic, 18)}</span>
    <span class="opt-text">
      <span class="opt-title">${title}</span>
      <span class="opt-desc">${desc}</span>
    </span>
  </button>`;
}

function candidateRow(c: ScanCandidate, s: Store, known: Set<string>): string {
  const on = s.picked.has(c.key);
  const exists = known.has(c.exe.toLowerCase());
  const meta = [c.publisher, c.version ? `v${c.version}` : ""].filter(Boolean).join(" · ");
  if (exists) {
    return `<div class="row row-cand is-exists" title="${escapeAttr(c.exe)}">
    <span class="check is-taken">${icon("check", 13, 2.2)}</span>
    ${tile(c.name)}
    <div class="row-main">
      <div class="row-name">${escapeHtml(c.name)}</div>
      <div class="row-meta"><span>${escapeHtml(meta) || "本地程序"}</span></div>
    </div>
    <div class="row-side"><span class="row-taken">已在库中</span></div>
  </div>`;
  }
  return `<div class="row row-cand${on ? " is-picked" : ""}" data-act="toggle-cand" data-key="${c.key}" role="checkbox" aria-checked="${on}" tabindex="0" title="${escapeAttr(c.exe)}">
    <span class="check${on ? " is-on" : ""}">${icon("check", 13, 2.2)}</span>
    ${tile(c.name)}
    <div class="row-main">
      <div class="row-name">${escapeHtml(c.name)}</div>
      <div class="row-meta"><span>${escapeHtml(meta) || "本地程序"}</span></div>
    </div>
    <div class="row-side"><span class="row-size">${fmtSize(c.sizeMb)}</span></div>
  </div>`;
}

export function candidateList(s: Store): string {
  if (s.scanning) {
    const bones = Array.from({ length: 5 })
      .map(
        (_, i) => `<div class="row row-skel" style="--i:${i}">
          <span class="skel skel-check"></span><span class="skel skel-tile"></span>
          <div class="row-main"><span class="skel skel-line w-40"></span><span class="skel skel-line w-65"></span></div>
        </div>`,
      )
      .join("");
    return `<section class="cand-block"><h2 class="sect">正在查找本机软件…</h2><div class="list">${bones}</div></section>`;
  }
  if (!s.candidates) return "";

  const total = s.candidates.length;
  if (!total)
    return `<section class="cand-block">
      <div class="empty empty-sm">
        <div class="empty-art">${icon("check", 22)}</div>
        <h2>没有找到可以添加的程序</h2>
        <p>本机常见的程序都已经在库里了，也可以直接选择一个程序文件加入。</p>
        <button class="btn" data-act="import-file">选择程序文件</button>
      </div>
    </section>`;

  const picked = s.picked.size;
  const known = new Set(s.apps.map((a) => a.exe.toLowerCase()));
  const addable = s.candidates.filter((c) => !known.has(c.exe.toLowerCase()));
  const taken = s.candidates.filter((c) => known.has(c.exe.toLowerCase()));
  // 能加入的排在前面，已在库里的沉底，避免占住第一屏
  const ordered = [...addable, ...taken];
  return `<section class="cand-block">
    <div class="sect-row">
      <h2 class="sect">找到 ${total} 个程序${taken.length ? `<span class="sect-hint">其中 ${taken.length} 个已在库中</span>` : ""}</h2>
      <button class="link-btn" data-act="select-all">${picked === addable.length ? "取消全选" : "全选"}</button>
    </div>
    <div class="list">${ordered.map((c) => candidateRow(c, s, known)).join("")}</div>
    <div class="cand-foot">
      <span class="cand-count">已选 ${picked} 项</span>
      <div class="cand-acts">
        <button class="btn" data-act="clear-cands">取消</button>
        <button class="btn btn-primary" data-act="add-selected" ${picked ? "" : "disabled"}>加入库</button>
      </div>
    </div>
  </section>`;
}

function miniRow(app: AppRecord): string {
  const added = new Date(app.addedAt).toLocaleDateString("zh-CN", {
    month: "numeric",
    day: "numeric",
  });
  return `<div class="row row-mini" data-act="open" data-id="${app.id}">
    ${tile(app.name)}
    <div class="row-main">
      <div class="row-name">${escapeHtml(app.name)}${app.pinned ? '<span class="pin-dot" title="已固定"></span>' : ""}</div>
      <div class="row-meta"><span>${escapeHtml(detailLine(app)) || "本地程序"}</span></div>
    </div>
    <div class="row-side"><span class="row-when">${added} 加入</span></div>
  </div>`;
}

function idleImport(s: Store): string {
  const recent = [...s.apps].sort((a, b) => b.addedAt - a.addedAt).slice(0, 4);
  return `<section class="cand-block">
    <div class="sect-row">
      <h2 class="sect">最近加入</h2>
      <span class="sect-hint">按加入时间排列</span>
    </div>
    ${
      recent.length
        ? `<div class="list">${recent.map(miniRow).join("")}</div>`
        : `<p class="sect-note">库里还没有应用，从上面挑一种方式开始添加。</p>`
    }
  </section>`;
}

function importView(s: Store): string {
  const body = s.scanning || s.candidates ? candidateList(s) : idleImport(s);
  return `<header class="head">
    <div class="head-title">
      <h1>导入</h1>
      <p class="head-sub">把本机的程序交给 NovaLink Hub 管理</p>
    </div>
  </header>
  <div class="opts">
    ${optionCard("import-file", "plus", "选择程序文件", "从磁盘挑一个可执行文件，直接加入库")}
    ${optionCard("scan", "scan", "扫描本机软件", "列出已安装的程序，勾选后一次加入")}
  </div>
  <div id="cand-region">${body}</div>`;
}

/* ---------- 软件（来自 NovaLink 服务器） ---------- */

export function catalogBadge(item: CatalogItem): string {
  const tag = `data-catalog-badge="${escapeAttr(item.id)}"`;
  if (item.installed && item.update_available) {
    return `<span class="lumen-badge is-update" ${tag}>可更新${item.installed_version ? ` · 已装 v${escapeHtml(item.installed_version)}` : ""}</span>`;
  }
  if (item.installed) {
    return `<span class="lumen-badge is-on" ${tag}>${icon("check", 11, 2.2)}已安装${item.installed_version ? ` · v${escapeHtml(item.installed_version)}` : ""}</span>`;
  }
  return `<span class="lumen-badge is-off" ${tag}>未安装</span>`;
}

function catalogProgressPane(item: CatalogItem, s: Store): string {
  const p = s.catalogProgress && s.catalogProgress.id === item.id ? s.catalogProgress : null;
  const stage = p?.state ?? (s.catalogStage === "installing" ? "installing" : "downloading");
  const percent = Math.max(0, Math.min(100, p?.percent ?? 0));
  if (stage === "installing") {
    return `<div class="catalog-progress is-installing" data-cp-stage="installing">
      <span class="catalog-progress-text">${icon("refresh", 14)} ${escapeHtml(p?.message || "正在安装，请稍等…")}</span>
    </div>`;
  }
  if (stage === "resolving") {
    return `<div class="catalog-progress is-resolving" data-cp-stage="resolving">
      <span class="catalog-progress-text">${icon("refresh", 14)} ${escapeHtml(p?.message || "正在准备下载…")}</span>
    </div>`;
  }
  const meta = [
    p?.threads ? `${p.threads} 线程` : "",
    p?.speed ? fmtSpeed(p.speed) : "",
    p?.eta ? `约 ${fmtEta(p.eta)}` : "",
  ]
    .filter(Boolean)
    .join(" · ");
  return `<div class="catalog-progress" data-cp-stage="downloading">
    <div class="catalog-bar"><span style="width:${Math.max(4, percent).toFixed(1)}%"></span></div>
    <div class="catalog-progress-meta"><span data-cp="meta">${percent.toFixed(0)}%${meta ? ` · ${meta}` : ""}</span><span data-cp="bytes">${p ? fmtBytes(p.done) + " / " + fmtBytes(p.total) : ""}</span></div>
  </div>`;
}

function catalogAction(item: CatalogItem, s: Store): string {
  if (s.catalogBusy === item.id) return catalogProgressPane(item, s);
  if (item.installed && !item.update_available) {
    return `<span class="catalog-done">${icon("check", 14, 2.2)}已是最新</span>`;
  }
  return `<button class="btn btn-primary btn-sm" data-act="catalog-install" data-id="${escapeAttr(item.id)}">${icon("download", 14)} ${item.update_available ? `更新到 v${escapeHtml(item.version)}` : "下载并安装"}</button>`;
}

/** 卡片里可原地替换的那块：下载/安装进度只换它，不重绘整页 */
export function catalogCardActions(item: CatalogItem, s: Store): string {
  return `${catalogAction(item, s)}
      <button class="btn btn-sm" data-act="catalog-open" data-id="${escapeAttr(item.id)}">${icon("note", 14)} 介绍</button>`;
}

/** 介绍弹层底栏：与卡片同一套状态，进度也只换底栏这一块 */
export function catalogSheetFoot(item: CatalogItem, s: Store): string {
  if (s.catalogBusy === item.id) return catalogProgressPane(item, s);
  const label =
    item.installed && !item.update_available
      ? "重新安装"
      : item.update_available
        ? `更新到 v${escapeHtml(item.version)}`
        : "下载并安装";
  return `<button class="btn btn-primary" data-act="catalog-install" data-id="${escapeAttr(item.id)}">${icon("download", 15)} ${label}</button>
        <button class="btn" data-act="catalog-close">关闭</button>`;
}

/** 只更新进度条和数字：保留原来的节点，进度条不会每来一条数据就重新淡入一次 */
export function syncCatalogProgress(rootDoc: ParentNode, item: CatalogItem, s: Store): boolean {
  const p = s.catalogProgress && s.catalogProgress.id === item.id ? s.catalogProgress : null;
  const stage = p?.state ?? (s.catalogStage === "installing" ? "installing" : s.catalogStage === "resolving" ? "resolving" : "downloading");
  const pane = rootDoc.querySelector<HTMLElement>(`[data-catalog-slot="${CSS.escape(`card:${item.id}`)}"] > .catalog-progress, [data-catalog-slot="${CSS.escape(`sheet:${item.id}`)}"] > .catalog-progress`);
  if (s.catalogBusy !== item.id || stage !== "downloading") return false;
  if (!pane || pane.dataset.cpStage !== "downloading") return false;
  const percent = Math.max(0, Math.min(100, p?.percent ?? 0));
  const bar = pane.querySelector<HTMLElement>(".catalog-bar > span");
  if (bar) bar.style.width = `${Math.max(4, percent).toFixed(1)}%`;
  const meta = [p?.threads ? `${p.threads} 线程` : "", p?.speed ? fmtSpeed(p.speed) : "", p?.eta ? `约 ${fmtEta(p.eta)}` : ""]
    .filter(Boolean)
    .join(" · ");
  const metaEl = pane.querySelector<HTMLElement>('[data-cp="meta"]');
  if (metaEl) metaEl.textContent = `${percent.toFixed(0)}%${meta ? ` · ${meta}` : ""}`;
  const bytesEl = pane.querySelector<HTMLElement>('[data-cp="bytes"]');
  if (bytesEl) bytesEl.textContent = p ? fmtBytes(p.done) + " / " + fmtBytes(p.total) : "";
  return true;
}

function catalogCard(item: CatalogItem, s: Store, index = 0): string {
  const isBusy = s.catalogBusy === item.id;
  return `<article class="catalog-card${isBusy ? " is-busy" : ""}" data-catalog-id="${escapeAttr(item.id)}" style="--i:${index}">
    <div class="catalog-top">
      <span class="tile catalog-tile" style="${tileStyle(item.name)}" aria-hidden="true">${initialOf(item.name)}</span>
      <div class="catalog-head">
        <div class="catalog-name">${escapeHtml(item.name)}<span class="catalog-ver">v${escapeHtml(item.version)}</span></div>
        ${item.tagline ? `<div class="catalog-tagline">${escapeHtml(item.tagline)}</div>` : ""}
      </div>
    </div>
    ${item.description ? `<p class="catalog-desc">${escapeHtml(item.description)}</p>` : `<p class="catalog-desc is-empty">这个软件还没有写介绍。</p>`}
    <div class="catalog-tags">
      ${catalogBadge(item)}
      ${item.badge ? `<span class="catalog-pill">${escapeHtml(item.badge)}</span>` : ""}
      ${item.size_bytes ? `<span class="catalog-pill">${fmtBytes(item.size_bytes)}</span>` : ""}
    </div>
    <div class="catalog-actions" data-catalog-slot="card:${escapeAttr(item.id)}">
      ${catalogCardActions(item, s)}
    </div>
  </article>`;
}

export function catalogView(s: Store): string {
  const head = `<header class="head">
    <div class="head-title">
      <h1>软件</h1>
      <p class="head-sub">来自 NovaLink 服务器的软件名单，点一下就会多线程下载并安装到这台电脑</p>
    </div>
    <div class="head-tools">
      <button class="btn btn-sm" data-act="catalog-refresh">${icon("refresh", 14)} 刷新名单</button>
    </div>
  </header>`;

  if (s.catalogError && !s.catalog) {
    return `${head}<div class="catalog-empty">
      <span class="catalog-empty-ic">${icon("alert", 24)}</span>
      <div class="catalog-empty-title">暂时取不到软件名单</div>
      <div class="catalog-empty-sub">${escapeHtml(s.catalogError)}</div>
      <button class="btn btn-primary btn-sm" data-act="catalog-refresh">${icon("refresh", 14)} 重试</button>
    </div>`;
  }
  if (!s.catalog) {
    const bones = Array.from({ length: 4 })
      .map(
        (_, i) => `<div class="catalog-card is-skel" style="--i:${i}">
          <div class="catalog-top"><span class="skel skel-tile"></span>
            <div class="catalog-head"><span class="skel skel-line w-40"></span><span class="skel skel-line w-65"></span></div></div>
          <span class="skel skel-line w-90"></span><span class="skel skel-line w-70"></span>
        </div>`,
      )
      .join("");
    return `${head}<div class="catalog-grid">${bones}</div>`;
  }
  if (s.catalog.length === 0) {
    return `${head}<div class="catalog-empty">
      <span class="catalog-empty-ic">${icon("box", 26)}</span>
      <div class="catalog-empty-title">服务器上还没有上架软件</div>
      <div class="catalog-empty-sub">等管理员在控制台里加一个，这里就会显示出来。</div>
    </div>`;
  }
  const cards = s.catalog.map((item, i) => catalogCard(item, s, i)).join("");
  const stamp = s.catalogAt ? catalogUpdated(s.catalogAt) : "";
  return `${head}<div class="catalog-grid">${cards}</div>
    <p class="catalog-foot">${stamp ? `名单更新于 ${escapeHtml(stamp)}` : "名单来自 NovaLink 服务"}</p>`;
}

function catalogUpdated(ts: number): string {
  const diff = Date.now() - ts;
  if (diff < 60_000) return "刚刚";
  if (diff < 3_600_000) return `${Math.floor(diff / 60_000)} 分钟前`;
  if (diff < 86_400_000) return `${Math.floor(diff / 3_600_000)} 小时前`;
  const d = new Date(ts);
  const hh = String(d.getHours()).padStart(2, "0");
  const mm = String(d.getMinutes()).padStart(2, "0");
  return `${d.getMonth() + 1}月${d.getDate()}日 ${hh}:${mm}`;
}

export function catalogSheet(s: Store): string {
  const id = s.catalogDetailId;
  if (!id) return "";
  const item = s.catalog?.find((i) => i.id === id);
  if (!item) return "";
  const paragraphs = (item.description || "")
    .split(/\n+/)
    .map((line) => line.trim())
    .filter(Boolean)
    .map((line) => `<p>${escapeHtml(line)}</p>`)
    .join("");
  return `<div class="overlay is-open" id="overlay" data-overlay="catalog">
    <div class="sheet" role="dialog" aria-modal="true" aria-label="${escapeAttr(item.name)}">
      <div class="sheet-head">
        <div class="catalog-sheet-head">
          <div class="sheet-title"><h2>${escapeHtml(item.name)}<span class="catalog-ver">v${escapeHtml(item.version)}</span></h2></div>
          <div class="sheet-sub">${escapeHtml(item.tagline || "")}</div>
        </div>
        <button class="icon-btn" data-act="catalog-close" aria-label="关闭">${icon("close", 18)}</button>
      </div>
      <div class="sheet-body">
        <div class="catalog-tags">${catalogBadge(item)}${item.badge ? `<span class="catalog-pill">${escapeHtml(item.badge)}</span>` : ""}${item.size_bytes ? `<span class="catalog-pill">${fmtBytes(item.size_bytes)}</span>` : ""}${item.filename ? `<span class="catalog-pill">${escapeHtml(item.filename)}</span>` : ""}</div>
        ${paragraphs ? `<div class="catalog-sheet-text">${paragraphs}</div>` : `<p class="catalog-sheet-empty">这个软件还没有写介绍。</p>`}
        ${item.notes ? `<div class="catalog-notes"><div class="catalog-notes-title">更新说明</div><p>${escapeHtml(item.notes)}</p></div>` : ""}
        ${item.repo ? `<button class="link-btn" data-act="catalog-github" data-repo="${escapeAttr(item.repo)}">${icon("external", 13)} 在 GitHub 上看这个项目</button>` : ""}
      </div>
      <div class="sheet-foot" data-catalog-slot="sheet:${escapeAttr(item.id)}">
        ${catalogSheetFoot(item, s)}
      </div>
    </div>
  </div>`;
}

/** 卡片上的状态标记：已装、可更新、还没装 */
function lumenBadges(info: LumenNextInfo): string {
  if (!info.available) {
    // 「没公开」和「这台机器连不上」是两回事，别把网络问题说成作者没发布
    const label = info.reasonKind === "private" ? "未公开" : "暂时取不到";
    return `<span class="lumen-badge is-off">${label}</span>`;
  }
  if (info.installed && info.updateAvailable) return `<span class="lumen-badge is-update">可更新</span>`;
  if (info.installed) return `<span class="lumen-badge is-on">${icon("check", 11, 2.2)}已安装</span>`;
  return `<span class="lumen-badge">启动器</span>`;
}

function lumenIntro(info: LumenNextInfo): string {
  if (!info.available) {
    // 仓库还没公开时，卡片不能空着：说清楚现在是什么情况、之后会怎样
    return info.reason || "仓库还没公开，等发布后这里会自动出现说明。";
  }
  return info.description || info.tagline;
}

function lumenMeta(info: LumenNextInfo): string {
  const chips: string[] = [];
  if (info.version) {
    chips.push(
      `<span class="lumen-chip">最新 v${escapeHtml(info.version)}${info.prerelease ? " · 测试版" : ""}</span>`,
    );
  }
  if (info.installed) {
    chips.push(
      `<span class="lumen-chip is-on">已安装${info.installedVersion ? ` v${escapeHtml(info.installedVersion)}` : ""}</span>`,
    );
  }
  if (info.assetSize) chips.push(`<span class="lumen-chip">安装包 ${fmtBytes(info.assetSize)}</span>`);
  return chips.join("");
}

function lumenProgressPane(s: Store): string {
  if (s.lumenNextStage === "installing") {
    return `<div class="lumen-progress is-installing" data-lumen-progress data-lumen-stage="installing">
      <div class="lumen-bar"><span></span></div>
      <div class="lumen-stat">
        <span class="lumen-pct">正在安装</span>
        <span>安装程序已经在后台运行，装好后卡片会自动变成「已安装」</span>
      </div>
    </div>`;
  }
  if (s.lumenNextStage !== "downloading") return "";
  const p = s.lumenNextProgress;
  // 刚点下按钮、第一条进度还没回来：给一句「在做事了」，而不是一个干巴巴的 0%
  if (!p) {
    return `<div class="lumen-progress" data-lumen-progress data-lumen-stage="preparing">
      <div class="lumen-bar"><span style="width:3%"></span></div>
      <div class="lumen-stat">
        <span class="lumen-pct">正在准备</span>
        <span>正在和下载服务器建立连接</span>
        <span class="lumen-threads">64 个连接并行</span>
      </div>
    </div>`;
  }
  const percent = Math.max(0, Math.min(100, p.percent ?? 0));
  const speed = fmtSpeed(p.speed);
  const eta = fmtEta(p.eta);
  const size = fmtBytes(p.done) && fmtBytes(p.total) ? `<span>${fmtBytes(p.done)} / ${fmtBytes(p.total)}</span>` : "";
  const parts = [
    `<span class="lumen-pct">${Math.round(percent)}%</span>`,
    size,
    speed ? `<span>${speed}</span>` : "",
    eta ? `<span>${eta}</span>` : "",
    `<span class="lumen-threads">${p.threads || 64} 个连接并行</span>`,
  ].filter(Boolean);
  return `<div class="lumen-progress" data-lumen-progress data-lumen-stage="downloading">
    <div class="lumen-bar"><span style="width:${Math.max(2, percent)}%"></span></div>
    <div class="lumen-stat">${parts.join("")}</div>
  </div>`;
}

/** 下载进度只改进度条宽度和统计文字，保留外层节点，卡片不会每来一条数据就重新淡入 */
export function patchLumenLive(pane: HTMLElement, p: LumenNextProgress): void {
  const percent = Math.max(0, Math.min(100, p.percent ?? 0));
  const bar = pane.querySelector<HTMLElement>(".lumen-bar > span");
  if (bar) bar.style.width = `${Math.max(2, percent)}%`;
  const stat = pane.querySelector<HTMLElement>(".lumen-stat");
  if (!stat) return;
  const speed = fmtSpeed(p.speed);
  const eta = fmtEta(p.eta);
  const size = fmtBytes(p.done) && fmtBytes(p.total) ? `<span>${fmtBytes(p.done)} / ${fmtBytes(p.total)}</span>` : "";
  stat.innerHTML = [
    `<span class="lumen-pct">${Math.round(percent)}%</span>`,
    size,
    speed ? `<span>${speed}</span>` : "",
    eta ? `<span>${eta}</span>` : "",
    `<span class="lumen-threads">${p.threads || 64} 个连接并行</span>`,
  ].filter(Boolean).join("");
}

function lumenActions(s: Store, info: LumenNextInfo): string {
  const detail = `<button class="btn btn-sm" data-act="lumen-detail" data-key="${escapeAttr(info.key)}">${icon("note", 14)} 查看说明</button>`;

  if (s.lumenNextStage !== "idle") {
    return `<div class="lumen-acts">${detail}</div>`;
  }
  if (!info.available || !info.downloadUrl) {
    return `<div class="lumen-acts">${detail}</div>`;
  }
  if (info.installed && !info.updateAvailable) {
    return `<div class="lumen-acts">${detail}<span class="btn btn-sm is-ghost" aria-disabled="true">${icon("check", 14)} 已装好</span></div>`;
  }
  const label = info.updateAvailable ? "一键更新" : "一键安装";
  const ic = info.updateAvailable ? "arrowUp" : "download";
  return `<div class="lumen-acts">${detail}<button class="btn btn-primary btn-sm" data-act="lumen-install">${icon(ic, 14)} ${label}</button></div>`;
}

/** 阶段切换时只换按钮区和进度区，整张卡片不重建，不重播淡入 */
export function patchLumenCard(s: Store): void {
  const region = document.getElementById("lumen-region");
  const info = s.lumenNext;
  const card = region?.querySelector<HTMLElement>(".lumen-card");
  if (!region || !info || !card) return;
  card.classList.toggle("is-busy", s.lumenNextStage !== "idle");
  const acts = card.querySelector<HTMLElement>(".lumen-acts");
  if (acts) acts.outerHTML = lumenActions(s, info);
  const old = card.querySelector<HTMLElement>("[data-lumen-progress]");
  const html = lumenProgressPane(s);
  if (old) {
    if (html) old.outerHTML = html;
    else old.remove();
  } else if (html) {
    card.insertAdjacentHTML("beforeend", html);
  }
}

export function lumenCard(s: Store): string {
  if (s.lumenNextError && !s.lumenNext) {
    return `<section class="cand-block" id="lumen-region">
      <div class="sect-row"><h2 class="sect">NovaLink Lumen Next</h2></div>
      <div class="series-note">
        <span>${escapeHtml(s.lumenNextError)}</span>
        <button class="link-btn" data-act="reload-lumen">重试</button>
      </div>
    </section>`;
  }

  if (!s.lumenNext) {
    return `<section class="cand-block" id="lumen-region">
      <div class="sect-row"><h2 class="sect">NovaLink Lumen Next</h2><span class="sect-hint">正在问仓库要说明…</span></div>
      <div class="lumen-card is-skel">
        <span class="skel lumen-skel-mark"></span>
        <div class="lumen-text">
          <span class="skel skel-line w-40"></span>
          <span class="skel skel-line w-80"></span>
          <span class="skel skel-line w-55"></span>
        </div>
      </div>
    </section>`;
  }

  const info = s.lumenNext;
  const className = [
    "lumen-card",
    info.available ? "" : "is-off",
    s.lumenNextStage !== "idle" ? "is-busy" : "",
  ]
    .filter(Boolean)
    .join(" ");

  return `<section class="cand-block" id="lumen-region">
    <div class="sect-row">
      <h2 class="sect">NovaLink Lumen Next${info.installed && info.updateAvailable ? `<span class="sect-hint">有新版可用</span>` : ""}</h2>
      <button class="link-btn" data-act="reload-lumen">刷新</button>
    </div>
    <div class="${className}">
      <div class="lumen-main">
        <span class="lumen-mark">${novaMark(30)}</span>
        <div class="lumen-text">
          <div class="lumen-name">${escapeHtml(info.name)} ${lumenBadges(info)}</div>
          <p class="lumen-intro">${escapeHtml(lumenIntro(info))}</p>
          <div class="lumen-meta">${lumenMeta(info)}</div>
        </div>
        ${lumenActions(s, info)}
      </div>
      ${lumenProgressPane(s)}
    </div>
  </section>`;
}

/** 说明弹层：Markdown 由 main.ts 渲染好塞进来，这里只管摆位置 */
export function lumenSheet(s: Store): string {
  if (!s.lumenDetail.open) return "";
  const info = s.lumenNext;
  const title = info?.name ?? "NovaLink Lumen Next";
  const repo = info?.repo ?? "Eric8844/novalink-lumen-next";
  const sub = [repo, info?.version ? `v${info.version}` : "", fmtDate(info?.publishedAt)]
    .filter(Boolean)
    .join(" · ");

  let body = "";
  if (s.lumenDetail.error) {
    body = `<div class="sheet-error">
      <p>${escapeHtml(s.lumenDetail.error)}</p>
      <button class="btn btn-sm" data-act="reload-lumen-detail">重新加载</button>
    </div>`;
  } else if (s.lumenDetail.loading) {
    body = `<div class="md-skel">
      ${Array.from({ length: 6 })
        .map((_, i) => `<span class="skel skel-line" style="width:${[78, 92, 64, 88, 46, 72][i]}%"></span>`)
        .join("")}
    </div>`;
  } else {
    body = `<article class="md">${s.lumenDetail.html}</article>`;
  }

  const foot =
    info && info.available && info.assetName
      ? `<footer class="sheet-foot">
          <span>${escapeHtml(info.assetName)}${info.assetSize ? ` · ${fmtBytes(info.assetSize)}` : ""}</span>
          <span class="sheet-foot-acts">
            <button class="link-btn" data-act="lumen-repo">在 GitHub 打开</button>
          </span>
        </footer>`
      : `<footer class="sheet-foot"><span>仓库还没公开，暂时只有这些信息</span>
          <span class="sheet-foot-acts"><button class="link-btn" data-act="lumen-repo">打开仓库</button></span>
        </footer>`;

  return `<div class="overlay is-open" id="overlay">
    <div class="sheet" role="dialog" aria-modal="true" aria-labelledby="sheet-title">
      <header class="sheet-head">
        <span class="tile series-tile">${novaMark(18)}</span>
        <div class="sheet-title">
          <h2 id="sheet-title">${escapeHtml(title)}</h2>
          <p class="sheet-sub">${escapeHtml(sub)}</p>
        </div>
        <div class="sheet-acts">
          <button class="icon-btn" data-act="lumen-detail-close" title="关闭">${icon("close", 16)}</button>
        </div>
      </header>
      <div class="sheet-body">${body}</div>
      ${foot}
    </div>
  </div>`;
}

export function seriesSection(s: Store): string {
  if (s.seriesError) {
    return `<section class="cand-block" id="series-region">
      <div class="sect-row"><h2 class="sect">NovaLink 系列</h2></div>
      <div class="series-note">
        <span>${escapeHtml(s.seriesError)}</span>
        <button class="link-btn" data-act="reload-series">重试</button>
      </div>
    </section>`;
  }
  if (!s.series) {
    const bones = Array.from({ length: 2 })
      .map(
        (_, i) => `<div class="row row-skel" style="--i:${i}">
          <span class="skel skel-tile"></span>
          <div class="row-main"><span class="skel skel-line w-40"></span><span class="skel skel-line w-65"></span></div>
        </div>`,
      )
      .join("");
    return `<section class="cand-block" id="series-region">
      <div class="sect-row"><h2 class="sect">NovaLink 系列</h2><span class="sect-hint">正在问官网要清单…</span></div>
      <div class="list">${bones}</div>
    </section>`;
  }

  const ready = s.series.filter((p) => p.version && p.url).length;
  const rows = s.series
    .map((item) => {
      const available = !!item.version && !!item.url;
      return `<div class="row series-row" title="${escapeAttr(item.page)}">
        <span class="tile series-tile">${novaMark(16)}</span>
        <div class="row-main">
          <div class="row-name">${escapeHtml(item.name)}${available ? `<span class="series-ver">v${escapeHtml(item.version)}</span>` : ""}</div>
          <div class="row-meta"><span>${escapeHtml(item.tagline)}</span></div>
        </div>
        <div class="row-side" data-series-side="${escapeAttr(item.key)}">${seriesSide(item, s)}</div>
      </div>`;
    })
    .join("");

  return `<section class="cand-block" id="series-region">
    <div class="sect-row">
      <h2 class="sect">NovaLink 系列${ready ? "" : `<span class="sect-hint">官网暂时只有指向，暂无安装包</span>`}</h2>
      <button class="link-btn" data-act="reload-series">刷新清单</button>
    </div>
    <div class="list">${rows}</div>
  </section>`;
}

/** 系列行右侧这块：下载进度只替换它，不重绘整个导入页 */
export function seriesSide(item: SeriesProduct, s: Store): string {
  const busy = s.seriesBusy === item.key;
  const percent = s.seriesPercent[item.key] ?? 0;
  const available = !!item.version && !!item.url;
  const right = busy
    ? `<span class="series-bar" aria-label="下载中"><span style="width:${Math.max(6, percent)}%"></span></span><span class="row-size">${Math.round(percent)}%</span>`
    : available
      ? `<button class="btn btn-sm" data-act="series-download" data-key="${escapeAttr(item.key)}">${icon("download", 14)} 下载</button>`
      : `<span class="row-taken">还没放出版本</span>`;
  return `${right}
          <button class="icon-btn" data-act="series-open" data-key="${escapeAttr(item.key)}" title="打开官网页面">${icon("external", 15)}</button>`;
}

function settingRow(ic: string, title: string, desc: string, right: string): string {
  return `<div class="set-row">
    <span class="set-ic">${icon(ic, 17)}</span>
    <div class="row-main">
      <div class="row-name">${title}</div>
      <div class="row-meta">${desc}</div>
    </div>
    <div class="row-side">${right}</div>
  </div>`;
}

function settingsView(s: Store): string {
  const dir = s.env?.dataDir ?? "读取中…";
  const version = s.env?.version ?? "0.1.0";
  const pinned = s.apps.filter((a) => a.pinned).length;
  return `<header class="head">
    <div class="head-title">
      <h1>设置</h1>
      <p class="head-sub">数据与应用来源</p>
    </div>
  </header>
  <section class="set-group">
    ${settingRow("folder", "数据目录", `<span class="mono">${escapeHtml(dir)}</span>`, `<button class="btn btn-sm" data-act="open-data">${icon("external", 14)} 打开</button>`)}
    ${settingRow("layers", "已收录应用", `${s.apps.length} 个应用 · ${pinned} 个已固定`, "")}
  </section>
  <section class="set-group">
    ${settingRow("scan", "扫描范围", "只读取本机登记的程序信息，用来显示名称、版本与发行方。这些内容不会离开这台电脑。", "")}
  </section>
  <section class="set-group">
    ${settingRow("cpu", "版本", `NovaLink Hub ${escapeHtml(version)}`, "")}
    ${settingRow("code", "核心", `本地核心引擎 · 数据只存在这台电脑`, "")}
  </section>`;
}

export function panel(s: Store): string {
  if (s.view === "catalog") return catalogView(s);
  if (s.view === "library") return libraryView(s);
  if (s.view === "import") return importView(s);
  return settingsView(s);
}

const ESC: Record<string, string> = {
  "&": "&amp;",
  "<": "&lt;",
  ">": "&gt;",
  '"': "&quot;",
  "'": "&#39;",
};

export function escapeHtml(v: string): string {
  return String(v).replace(/[&<>"']/g, (c) => ESC[c]);
}

function escapeAttr(v: string): string {
  return escapeHtml(v);
}
