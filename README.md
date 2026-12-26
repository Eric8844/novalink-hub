# NovaLink Hub

> 把散落在各处的本机程序收进一个库，随时打开、固定和管理。
> 界面负责呈现，读写磁盘与访问系统登记的活全部落在 Rust 核心（**Rust 核心 + Tauri 界面**）。

![库](docs/preview-library.png)

| 导入：扫描本机程序 | 设置 |
| --- | --- |
| ![导入](docs/preview-candidates.png) | ![设置](docs/preview-settings.png) |

导入页里还有一栏「NovaLink 系列」：直接从官网取版本清单，点一下就下载安装包。

![NovaLink 系列](docs/preview-series.png)

导入页最上面是 **NovaLink Lumen Next** 的专属卡片：介绍取自它在 GitHub 上的说明文档，安装包从 GitHub Releases 取，
64 个连接并行下载、边下边显示速度与剩余时间，下好直接静默安装；装过之后会自己比对最新版本，有新版就标「可更新」。

| Lumen Next 卡片 | 下载中 |
| --- | --- |
| ![Lumen Next](docs/preview-lumen-next.png) | ![下载中](docs/preview-lumen-next-download.png) |

点「查看说明」是一层渲染好的说明文档（标题、列表、代码、截图、表格都在，图片走 raw 绝对地址）：

![说明](docs/preview-lumen-next-detail.png)

窗口拉大后内容列居中收窄，拖动条与底栏跟着窗口走：

![最大化](docs/preview-maximized.png)

---

## 现在就能看

```bash
cd novalink-hub
pnpm install     # 只需一次
pnpm dev         # → http://127.0.0.1:5173
```

浏览器里是一套内置的演示数据，可以完整走一遍导入、扫描、固定、打开、移除的流程（数据存在本机浏览器的存储里）。
装好 Rust 之后 `pnpm app:dev` 打开的就是真实应用：读本机的程序登记信息、启动真实程序、把库存在用户数据目录。

**调试参数**：`?view=library|import|settings` 直接进某个视图。

---

## 能做什么

- **导入**：从磁盘挑一个程序文件，或者扫描本机已安装的软件（读取系统里的程序登记信息，列出名称、发行方、版本与占用），勾选后一次加入；已经在库里的程序会被标成“已在库中”，不会重复加入。
- **库**：搜索名称、发行方或路径；按全部 / 已固定 / 最近使用筛选；点一下就能打开程序；一键固定在顶部；在文件夹中显示；从库中移除（只移除记录，不动磁盘上的程序）。
- **设置**：查看数据目录、已收录数量与版本。
- **NovaLink 系列**：导入页会问官网要一份清单（Lumen / School / 桌面端 / 网页端），有版本的直接下载安装包，边下边显示进度；库里凡是 NovaLink 家的软件都会带一个薄荷色的「NovaLink」标记。
- **NovaLink Lumen Next**：导入页顶部的专属卡片。介绍来自它的 GitHub 仓库说明（渲染成可读的说明弹层，截图直接取 raw 地址），安装包从 GitHub Releases 取最新一版，切成 64 片并行下载、边下边显示速度与剩余时间，落地后静默安装（NSIS `/S`），装完自动把卡片刷成「已安装」；启动后在后台比对最新 tag，比已装版本新就标「可更新」，一键走同一条下载 + 安装流程。仓库还没公开或取不到时，卡片给一句能看懂的话，而不是空白或一行报错。

---

## 架构

```
┌────────────────────────────────────────────┐
│  Tauri 窗口（WebView2）                     │
│                                            │
│  src/main.ts      外壳、交互、动效           │
│  src/views.ts     三个视图的纯模板（无状态）   │
│  src/markdown.ts  说明文档的小渲染器          │
│  src/styles.css   全部视觉与动效              │
│  src/core.ts  ─── HubCore 接口 ──┐           │
│      ├─ MockCore（浏览器：演示数据）          │
│      └─ TauriCore（invoke 命令）             │
└──────────────────────────────────┼─────────┘
                            IPC（17 个命令）
┌──────────────────────────────────┼─────────┐
│  Rust 核心（src-tauri/src）        ▼          │
│  lib.rs      命令、状态、启动与定位            │
│  library.rs  库文件的读写（临时文件 + 替换）    │
│  scanner.rs  程序登记信息的读取与候选整理       │
│  series.rs   NovaLink 系列：清单与下载          │
│  lumen_next.rs  Lumen Next：GitHub 说明与安装   │
└────────────────────────────────────────────┘
```

### 命令契约（`src/core.ts` ↔ `src-tauri/src/lib.rs`）

| 命令 | 入参 | 返回 |
| --- | --- | --- |
| `hub_env` | — | `{ platform, dataDir, version, preview }` |
| `library_list` | — | `AppRecord[]` |
| `library_scan` | — | `ScanCandidate[]` |
| `library_pick` | — | 系统选文件窗口的结果 |
| `library_add` | `{ items }` | 加入后的完整库 |
| `library_launch` | `{ id }` | 启动程序并记录打开时间 |
| `library_pin` | `{ id, pinned }` | — |
| `library_remove` | `{ id }` | — |
| `library_reveal` | `{ id }` | 在资源管理器中定位（空 id 打开数据目录） |
| `window_action` | `{ action: min \| max \| close }` | `{ maximized }`，无边框窗口的窗口按钮都走这里 |
| `series_list` | — | 官网上的 NovaLink 系列清单（版本、下载地址、页面） |
| `series_download` | `{ key, name, url, filename }` | 安装包落地路径，进度走 `series://progress` 事件 |
| `series_open` | `{ target }` | 用系统默认程序打开一个文件或网页 |
| `lumen_next_info` | — | Lumen Next 的仓库 / 最新发布 / 本机安装状态（缓存 10 分钟，带 `If-None-Match`） |
| `lumen_next_readme` | — | 仓库 README 的原始文本；取不到时返回一段兜底说明 |
| `lumen_next_download` | — | 安装包落地路径，64 片并行下载，进度走 `lumennext://progress` 事件 |
| `lumen_next_install` | `{ path }` | 静默安装后重新探测，返回刷新过的 `LumenNextInfo` |

### 数据放在哪

用户数据目录下的 `library.json`（Windows 上是 `%APPDATA%\com.novalink.hub\`）。
写入时先落临时文件再整体替换，中途断电也不会留下半截文件；读不出来时以空库启动，不会让窗口打不开。
NovaLink 系列的安装包下到同一目录的 `downloads\` 里，先写 `.part` 再改名，进度走 `series://progress` 事件。

Lumen Next 的安装包也落在 `downloads\`，同样是 `.part` → 改名；它的进度走独立的 `lumennext://progress` 事件，
和系列下载分开——两件事可能同时发生，共用一个通道会让进度条互相干扰。

### 仓库还没公开时

卡片的介绍来自 `github.com/Eric8844/novalink-lumen-next`。这个仓库如果是私有的，普通请求会拿到 404，
界面会显示「仓库还没公开，等发布后这里会自动出现说明」并禁用安装按钮，而不是空白或报错。

想让 Hub 现在就把它读出来，给它一个能读这个仓库的令牌，两种方式任选：

```powershell
# 方式一：环境变量（启动 Hub 前设置）
$env:NOVALINK_GH_TOKEN = "ghp_xxx"

# 方式二：放到数据目录，Hub 每次自己读
notepad "$env:APPDATA\com.novalink.hub\gh.token"
```

令牌只用来加 `Authorization: Bearer`，不会写进日志，也不会上传到别处；仓库公开之后可以把令牌删掉。

### 连不上 GitHub 时

界面上会写「暂时连不上 GitHub，稍后再试一次」并给一个重试按钮，不会一直转圈，也不会把锅甩给「仓库没公开」。

Hub 用 Windows 自己的证书库校验 HTTPS。公司代理、安全软件、抓包工具做过 TLS 拦截的机器上，
证书链里插的是它们自己的证书——用自己的根证书列表去校验会一律失败（`unknown issuer`），
换成系统证书库就能正常走过去。代价是 Hub 信任这台机器的证书设置，也就是信任你已经信任的东西。

---

## 跑真正的桌面应用

需要 Rust 1.77+ 与 MSVC 生成工具（Windows）。

```bash
pnpm app:dev      # 开发：Vite 热更新 + Rust 热编译
pnpm app:build    # 打包：NSIS 安装包
```

窗口无系统边框，标题栏由前端自绘（`data-tauri-drag-region` + 三个窗口控制按钮），
所以 `tauri.conf.json` 里 `decorations: false`，`withGlobalTauri: true` 让前端不必额外装依赖就能调用窗口 API。

---

## 设计

| | |
| --- | --- |
| 底色 | 纸白 `#F4F3F0`，面板纯白 |
| 墨色 | `#1A1B1D` / `#5A5F66` / `#8E939B` |
| 强调色 | 深薄荷 `#1E7A58`，浅底 `#E7F2ED` |
| 字体 | Inter（本地子集，48 KB）+ 系统中文 |
| 分隔 | 1px `#E9E6E0` 发丝线 |
| 圆角 | 面板 20px / 卡片与分组 16px / 行与输入 12px |
| 缓动 | `cubic-bezier(.2,0,0,1)`；视图进入 260ms，行 16ms 递进，悬停 150ms |

动效全部服务于状态变化：标签切换时底板滑动、行加入时错落淡入、打开应用时图标轻微回弹、提示条从底部浮起。
`prefers-reduced-motion` 下全部关闭。

**入场只属于「整块换内容」**。列表是按状态整段重绘的，所以入场动画不能挂在 `.row` 的基线上——那样每次
打开、固定、移除都会重放一遍。动画挂在 `.is-enter` 作用域里，只有切标签、扫描出候选这类一次性换内容时
才挂上并自动摘掉；改数据只换文字，滚动位置和输入框光标都保留。

窗口没有系统边框，标题栏是自绘的：三个按钮都通过 `window_action` 交给核心处理，拖动区只挂一块
`data-tauri-drag-region` 的空白条——**整条标题栏都不能带这个属性**，否则按钮的点击会被拖动逻辑吃掉。
双击拖动区同样会放大/恢复。

---

## 目录

```
novalink-hub/
├─ index.html
├─ src/
│  ├─ main.ts        外壳与交互
│  ├─ views.ts       library / import / settings
│  ├─ core.ts        HubCore 抽象（Mock / Tauri）
│  ├─ markdown.ts    说明文档渲染（标题/列表/代码/图片/表格）
│  ├─ data.ts        记录类型与格式化
│  ├─ icons.ts       线性图标 + 品牌标记
│  ├─ styles.css     视觉系统
│  └─ assets/        Inter 子集
├─ scripts/e2e.mjs      用真实点击跑一遍界面的自检脚本
├─ scripts/lumen-probe.mjs  Lumen Next 卡片、说明弹层、进度与兜底文案的自检
├─ scripts/lumen-desktop-probe.mjs  同一套东西对着真实核心跑一遍
└─ src-tauri/
   ├─ Cargo.toml
   ├─ tauri.conf.json
   ├─ capabilities/default.json
   ├─ icons/         由 icon-source.png 生成
   └─ src/{main,lib,library,scanner,series,lumen_next}.rs
```

## 界面自检

```bash
pnpm dev                                  # 先起开发服务器
msedge --headless=new --remote-debugging-port=9222 "http://127.0.0.1:5173/"
pnpm e2e                                  # 22 项断言 + 运行时异常检查
```

Lumen Next 那张卡片另有一套自检，会自己起浏览器、自己截图（默认就是 `pnpm dev` 的 5173，换过端口用 `$env:HUB_APP="http://127.0.0.1:5175/"` 指过去）：

```bash
pnpm dev
pnpm probe                       # 40 项：卡片、说明弹层、进度、已安装、可更新、仓库没公开、取不到、窄窗口
```

这套自检占 9223 端口；如果 9223 上已经有浏览器在跑，它会直接说明端口被谁占了，而不是悄悄去操作别人那个页面。
`pnpm e2e` 则要你先按上面的命令把 9222 上的浏览器起好，它不自己起。

画面落在 `%TEMP%\hub-shots\`。地址栏加 `?lumen=private` / `?lumen=error` / `?lumen=update` 可以在浏览器里直接看
「仓库没公开」「取不到」「已装旧版」这三种状态的界面，桌面端由核心按真实情况返回。

浏览器里跑的是 `MockCore`（示例数据存 localStorage）。要验真实桌面端：

```powershell
$env:WEBVIEW2_ADDITIONAL_BROWSER_ARGUMENTS = "--remote-debugging-port=9333"
.\src-tauri\target\release\novalink-hub.exe
node scripts\verify-desktop.mjs           # 读真实界面文字，核对扫描/搜索/设置
node scripts\lumen-desktop-probe.mjs      # 7 项：卡片读到真实版本、说明弹层、取不到 GitHub 时的兜底
```

## 路线图

- [x] 三视图界面 + 浅色设计系统 + 滑动指示器与错落进入
- [x] 扫描本机已安装软件、挑选程序文件、加入 / 固定 / 打开 / 移除
- [x] Rust 核心与库文件持久化
- [x] NovaLink Lumen Next：GitHub 说明、64 连接下载、静默安装、版本比对与一键更新
- [ ] 程序图标取真实可执行文件图标
- [ ] 多选批量移除与分组标签
- [ ] 安装包签名校验（现在只核对大小与 NSIS 头，没有校验发布方的 SHA256）