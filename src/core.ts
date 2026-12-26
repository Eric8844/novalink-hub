import type { AppRecord, ScanCandidate } from "./data";

export interface EnvInfo {
  platform: string;
  dataDir: string;
  version: string;
  /** 预览模式：数据只存在本地，不触碰文件系统 */
  preview: boolean;
}

export interface SeriesProduct {
  key: string;
  name: string;
  tagline: string;
  version: string;
  /** 直接下载地址，空字符串表示官网还没放出版本 */
  url: string;
  page: string;
  filename: string;
  notes: string;
}

export interface SeriesProgress {
  key: string;
  name: string;
  percent: number;
  done: number;
  total: number;
  state: "running" | "done";
}

/** NovaLink Lumen Next：说明来自 GitHub 仓库，安装包来自 Releases */
export interface LumenNextInfo {
  key: string;
  name: string;
  tagline: string;
  /** 仓库简介，卡片上一行 */
  description: string;
  repo: string;
  repoUrl: string;
  branch: string;
  version: string;
  tag: string;
  publishedAt: string;
  assetName: string;
  assetSize: number;
  downloadUrl: string;
  notes: string;
  prerelease: boolean;
  /** false 表示仓库或发布取不到，界面显示 reason 并禁用安装 */
  available: boolean;
  reason: string;
  /** private = 仓库还没公开；network = 这台机器连不上；none = 一切正常 */
  reasonKind: "private" | "network" | "none";
  tokenPresent: boolean;
  installed: boolean;
  installedVersion: string;
  installPath: string;
  updateAvailable: boolean;
}

export interface LumenNextProgress {
  key: string;
  percent: number;
  done: number;
  total: number;
  /** 字节/秒 */
  speed: number;
  /** 预计剩余秒数，0 表示还说不准 */
  eta: number;
  threads: number;
  state: "running" | "installing" | "done";
}

/** 软件目录：来自 NovaLink 服务器的软件名单 */
export interface CatalogItem {
  id: string;
  name: string;
  tagline: string;
  description: string;
  version: string;
  badge: string;
  enabled: boolean;
  download_url: string;
  filename: string;
  size_bytes: number;
  repo: string;
  homepage: string;
  match: string[];
  notes: string;
  installed: boolean;
  installed_version: string;
  install_path: string;
  update_available: boolean;
}

export interface CatalogResponse {
  items: CatalogItem[];
  source: string;
  fetched_at: number;
}

export interface CatalogProgress {
  id: string;
  name: string;
  percent: number;
  done: number;
  total: number;
  speed: number;
  eta: number;
  threads: number;
  state: "resolving" | "downloading" | "installing" | "done";
  message: string;
}

export interface HubCore {
  env(): Promise<EnvInfo>;
  list(): Promise<AppRecord[]>;
  scan(): Promise<ScanCandidate[]>;
  pick(): Promise<ScanCandidate | null>;
  add(items: ScanCandidate[]): Promise<AppRecord[]>;
  launch(id: string): Promise<void>;
  pin(id: string, pinned: boolean): Promise<void>;
  remove(id: string): Promise<void>;
  reveal(id: string): Promise<void>;
  /** NovaLink 系列：官网服务器上的软件清单 */
  series(): Promise<SeriesProduct[]>;
  downloadSeries(item: SeriesProduct): Promise<string>;
  openSeries(target: string): Promise<void>;
  /** Lumen Next：仓库说明 + 最新发布 + 已装状态 */
  lumenNext(): Promise<LumenNextInfo>;
  lumenNextReadme(): Promise<string>;
  downloadLumenNext(): Promise<string>;
  installLumenNext(path: string): Promise<LumenNextInfo>;
  /** 软件目录：服务器上的 NovaLink 软件名单与安装包 */
  catalog(): Promise<CatalogResponse>;
  downloadCatalog(id: string): Promise<string>;
  installCatalog(id: string, path: string): Promise<CatalogResponse>;
}

const STORE_KEY = "novalink.library.v1";

const SERVER = "http://121.41.174.153:3210";

const DEMO_SERIES: SeriesProduct[] = [
  {
    key: "lumen",
    name: "NovaLink Lumen",
    tagline: "启动器 · 版本管理与游戏启动",
    version: "1.5.2",
    url: `${SERVER}/download/lumen`,
    page: `${SERVER}/products/lumen`,
    filename: "NovaLinkLumen-WinUI-Setup-1.5.2.exe",
    notes: "",
  },
  {
    key: "school",
    name: "NovaLink School",
    tagline: "校园协作 · 作业与通知",
    version: "",
    url: "",
    page: `${SERVER}/products/school`,
    filename: "",
    notes: "",
  },
];

/** 预览模式下的 Lumen Next：字段与桌面端一致，只是数据是示例 */
const DEMO_LUMEN_NEXT: LumenNextInfo = {
  key: "lumen-next",
  name: "NovaLink Lumen Next",
  tagline: "Minecraft 启动器 · 版本管理与一键启动",
  description: "把 Minecraft 的版本、整合包与启动参数收进一个界面，点一下就开始游戏。",
  repo: "Eric8844/novalink-lumen-next",
  repoUrl: "https://github.com/Eric8844/novalink-lumen-next",
  branch: "main",
  version: "0.1.1",
  tag: "v0.1.1",
  publishedAt: "2025-11-20T08:00:00Z",
  assetName: "NovaLinkLumenNext-Setup-0.1.1.exe",
  assetSize: 3_618_651,
  downloadUrl: "https://github.com/Eric8844/novalink-lumen-next/releases/download/v0.1.1/NovaLinkLumenNext-Setup-0.1.1.exe",
  notes: "首个测试版：自动更新、插件市场与整合包管理。",
  prerelease: true,
  available: true,
  reason: "",
  reasonKind: "none",
  tokenPresent: false,
  installed: false,
  installedVersion: "",
  installPath: "",
  updateAvailable: false,
};

const DEMO_LUMEN_README = `# NovaLink Lumen Next

> 一个把 Minecraft 的版本、整合包和启动参数收进同一处的启动器。

![启动器主界面](docs/preview-launcher.png)

## 现在能做什么

- **版本管理**：原版、Forge、Fabric、Quilt 都在同一个列表里，切版本不用来回翻目录
- **整合包**：从链接导入，依赖自动装好
- **一键启动**：记住窗口大小、Java 路径与内存，下次直接开
- **自动更新**：Hub 的卡片上会提示新版本，更新与安装走同一条路

## 快速开始

\`\`\`bash
git clone https://github.com/Eric8844/novalink-lumen-next
cd novalink-lumen-next
pnpm install
pnpm tauri dev
\`\`\`

## 截图

![版本列表](docs/preview-versions.png)

## 还有问题？

看看 [发布页](https://github.com/Eric8844/novalink-lumen-next/releases) 里有没有对应版本，或者在仓库里留个 issue。

| 平台 | 状态 |
| --- | --- |
| Windows | 已支持 |
| macOS | 计划中 |
`;

function demoLumenReadme(): string {
  // 预览模式没有截图可放，用一张内嵌图占位，保证弹层里不是空白。
  // SVG 里的括号必须转义：Markdown 图片地址以 `)` 结尾，不转义会把地址截断。
  const hero =
    "data:image/svg+xml;utf8," +
    encodeURIComponent(
      `<svg xmlns="http://www.w3.org/2000/svg" width="640" height="200"><defs><linearGradient id="g" x1="0" y1="0" x2="1" y2="1"><stop offset="0" stop-color="#e7f2ed"/><stop offset="1" stop-color="#f4f3f0"/></linearGradient></defs><rect width="640" height="200" rx="18" fill="url(#g)"/><text x="40" y="96" font-family="Segoe UI, sans-serif" font-size="26" font-weight="700" fill="#1e7a58">NovaLink Lumen Next</text><text x="40" y="128" font-family="Segoe UI, sans-serif" font-size="15" fill="#5a5f66">预览模式 · 这里的说明是示例内容</text><circle cx="556" cy="100" r="44" fill="#1e7a58" opacity=".14"/></svg>`,
    )
      .replace(/\(/g, "%28")
      .replace(/\)/g, "%29");
  return DEMO_LUMEN_README.replace("![启动器主界面](docs/preview-launcher.png)", `![启动器主界面](${hero})`);
}

/** 仓库没公开时说明弹层里的内容：与核心引擎给出的兜底说明一致 */
function demoPrivateReadme(): string {
  return `# NovaLink Lumen Next

这个仓库还没有公开。

等仓库发布后，这里会自动换成完整的介绍和截图——不用你做任何事，刷新一下卡片就好。
`;
}

const DEMO_CATALOG: CatalogItem[] = [
  {
    id: "lumen-next",
    name: "NovaLink Lumen Next",
    tagline: "Minecraft 启动器 · 版本管理与一键启动",
    description:
      "把 Minecraft 的版本、整合包与启动参数收进一个界面，点一下就开始游戏。\n\n支持原版、Forge、Fabric、Quilt 版本，整合包导入与一键启动。",
    version: "0.1.4",
    badge: "Next",
    enabled: true,
    download_url: "https://github.com/Eric8844/novalink-lumen-next/releases/download/v0.1.4/NovaLinkLumenNext-Setup-0.1.4.exe",
    filename: "NovaLinkLumenNext-Setup-0.1.4.exe",
    size_bytes: 3_618_651,
    repo: "Eric8844/novalink-lumen-next",
    homepage: "",
    match: ["NovaLink Lumen Next"],
    notes: "",
    installed: true,
    installed_version: "0.1.4",
    install_path: "C:\\Users\\Eric\\AppData\\Local\\NovaLink Lumen Next\\novalink-lumen-next.exe",
    update_available: false,
  },
  {
    id: "lumen",
    name: "NovaLink Lumen",
    tagline: "启动器 · 版本管理与游戏启动",
    description: "NovaLink 的经典启动器，管理游戏版本、整合包与启动参数。",
    version: "1.5.2",
    badge: "经典版",
    enabled: true,
    download_url: "https://github.com/Eric8844/novalink-lumen/releases/download/v1.5.2/NovaLinkLumen-WinUI-Setup-1.5.2.exe",
    filename: "NovaLinkLumen-WinUI-Setup-1.5.2.exe",
    size_bytes: 124_000_000,
    repo: "Eric8844/novalink-lumen",
    homepage: "",
    match: ["NovaLink Lumen"],
    notes: "",
    installed: true,
    installed_version: "1.5.1",
    install_path: "C:\\Users\\Eric\\AppData\\Local\\NovaLink Lumen\\NovaLinkLumen.exe",
    update_available: true,
  },
  {
    id: "school-next",
    name: "NovaLink School Next",
    tagline: "校园协作 · 作业登记与转盘",
    description:
      "面向课堂的校园协作客户端。登记作业、查看布置、转盘抽签都在一个界面里完成，断网也能继续登记。",
    version: "0.1.1",
    badge: "Next",
    enabled: true,
    download_url: "/api/software/download/school-next",
    filename: "NovaLink School Next_0.1.1_x64-setup.exe",
    size_bytes: 2_548_204,
    repo: "",
    homepage: "",
    match: ["NovaLink School Next"],
    notes: "",
    installed: false,
    installed_version: "",
    install_path: "",
    update_available: false,
  },
  {
    id: "hub",
    name: "NovaLink Hub",
    tagline: "软件管理器 · 软件库与系列软件中心",
    description: "把电脑上的软件收进一个列表，同时浏览、下载并更新 NovaLink 系列软件。",
    version: "0.1.1",
    badge: "必备",
    enabled: true,
    download_url: "/api/software/download/hub",
    filename: "NovaLink Hub_0.1.1_x64-setup.exe",
    size_bytes: 1_910_342,
    repo: "",
    homepage: "",
    match: ["NovaLink Hub"],
    notes: "",
    installed: true,
    installed_version: "0.1.1",
    install_path: "C:\\Users\\Eric\\AppData\\Local\\Programs\\NovaLink Hub\\NovaLink Hub.exe",
    update_available: false,
  },
];

const DEMO_LIBRARY: AppRecord[] = [
  {
    id: "demo-vscode",
    name: "Visual Studio Code",
    exe: "C:\\Program Files\\Microsoft VS Code\\Code.exe",
    version: "1.95.2",
    publisher: "Microsoft",
    sizeMb: 348,
    pinned: true,
    addedAt: Date.now() - 86400_000 * 12,
    lastOpened: Date.now() - 3600_000 * 3,
  },
  {
    id: "demo-obsidian",
    name: "Obsidian",
    exe: "C:\\Users\\Eric\\AppData\\Local\\Obsidian\\Obsidian.exe",
    version: "1.7.7",
    publisher: "Dynalist",
    sizeMb: 96,
    pinned: true,
    addedAt: Date.now() - 86400_000 * 31,
    lastOpened: Date.now() - 86400_000,
  },
  {
    id: "demo-blender",
    name: "Blender",
    exe: "C:\\Program Files\\Blender Foundation\\Blender 4.2\\blender.exe",
    version: "4.2.3",
    publisher: "Blender Foundation",
    sizeMb: 682,
    pinned: false,
    addedAt: Date.now() - 86400_000 * 8,
    lastOpened: Date.now() - 86400_000 * 2,
  },
  {
    id: "demo-figma",
    name: "Figma",
    exe: "C:\\Users\\Eric\\AppData\\Local\\Figma\\Figma.exe",
    version: "124.6.2",
    publisher: "Figma",
    sizeMb: 210,
    pinned: false,
    addedAt: Date.now() - 86400_000 * 5,
  },
  {
    id: "demo-wechat",
    name: "微信",
    exe: "C:\\Program Files\\Tencent\\WeChat\\WeChat.exe",
    version: "3.9.12",
    publisher: "腾讯",
    sizeMb: 412,
    pinned: false,
    addedAt: Date.now() - 86400_000 * 64,
    lastOpened: Date.now() - 3600_000 * 26,
  },
  {
    id: "demo-7zip",
    name: "7-Zip",
    exe: "C:\\Program Files\\7-Zip\\7zFM.exe",
    version: "24.09",
    publisher: "Igor Pavlov",
    sizeMb: 12,
    pinned: false,
    addedAt: Date.now() - 86400_000 * 120,
    lastOpened: Date.now() - 86400_000 * 9,
  },
  {
    id: "demo-novalink-lumen-next",
    name: "NovaLink Lumen Next",
    exe: "C:\\Users\\Eric\\AppData\\Local\\Programs\\NovaLink Lumen Next\\novalink-lumen-next.exe",
    version: "0.1.4",
    publisher: "NovaLink",
    sizeMb: 18,
    pinned: false,
    addedAt: Date.now() - 86400_000 * 2,
    lastOpened: Date.now() - 3600_000 * 5,
  },
];

const DEMO_CANDIDATES: ScanCandidate[] = [
  {
    key: "c-notion",
    name: "Notion",
    exe: "C:\\Users\\Eric\\AppData\\Local\\Programs\\Notion\\Notion.exe",
    version: "4.4.0",
    publisher: "Notion Labs",
    sizeMb: 264,
  },
  {
    key: "c-docker",
    name: "Docker Desktop",
    exe: "C:\\Program Files\\Docker\\Docker\\Docker Desktop.exe",
    version: "4.34.2",
    publisher: "Docker Inc.",
    sizeMb: 1230,
  },
  {
    key: "c-obs",
    name: "OBS Studio",
    exe: "C:\\Program Files\\obs-studio\\bin\\64bit\\obs64.exe",
    version: "30.2.3",
    publisher: "OBS Project",
    sizeMb: 318,
  },
  {
    key: "c-postman",
    name: "Postman",
    exe: "C:\\Users\\Eric\\AppData\\Local\\Postman\\Postman.exe",
    version: "11.18.0",
    publisher: "Postman",
    sizeMb: 402,
  },
  {
    key: "c-git",
    name: "Git",
    exe: "C:\\Program Files\\Git\\cmd\\git.exe",
    version: "2.47.0",
    publisher: "The Git Development Community",
    sizeMb: 328,
  },
];

function readPreview(): AppRecord[] | null {
  try {
    const raw = localStorage.getItem(STORE_KEY);
    if (!raw) return null;
    const parsed = JSON.parse(raw) as AppRecord[];
    return Array.isArray(parsed) ? parsed : null;
  } catch {
    return null;
  }
}

function writePreview(apps: AppRecord[]) {
  try {
    localStorage.setItem(STORE_KEY, JSON.stringify(apps));
  } catch {
    /* 隐私模式下写不进去也不影响使用 */
  }
}

function keyOf(exe: string, name: string) {
  return (exe || name).toLowerCase();
}

/**
 * 预览模式里用地址栏参数模拟三种「不顺利」的情况：仓库没公开（private）、
 * 网络不通（error）、已装的是旧版（update）。桌面端由核心引擎根据真实情况返回，
 * 这里留这个开关只是为了让界面的兜底分支也能被真正看到一次。
 */
function previewFlag(): string {
  try {
    return new URLSearchParams(window.location.search).get("lumen") ?? "";
  } catch {
    return "";
  }
}

/** 浏览器里跑演示用的实现：数据落在 localStorage，不碰文件系统 */
export class MockCore implements HubCore {
  private apps: AppRecord[] = readPreview() ?? structuredClone(DEMO_LIBRARY);
  /** 预览模式也记住「装过了」，让卡片走完 已安装 → 可更新 的真实状态 */
  private lumenInstalled = false;
  private lumenInstalledVersion = "";

  async env(): Promise<EnvInfo> {
    return {
      platform: "preview",
      dataDir: "（预览模式，不写入磁盘）",
      version: "0.1.0",
      preview: true,
    };
  }

  async list(): Promise<AppRecord[]> {
    return structuredClone(this.apps);
  }

  async scan(): Promise<ScanCandidate[]> {
    const known = new Set(this.apps.map((a) => keyOf(a.exe, a.name)));
    return DEMO_CANDIDATES.filter((c) => !known.has(keyOf(c.exe, c.name)));
  }

  async pick(): Promise<ScanCandidate | null> {
    const name = `示例程序 ${Math.floor(Math.random() * 90 + 10)}`;
    return {
      key: `c-pick-${Date.now()}`,
      name,
      exe: `C:\\Users\\Eric\\AppData\\Local\\Programs\\${name}\\${name}.exe`,
      version: "1.0.0",
      publisher: "本地程序",
      sizeMb: 64,
    };
  }

  async add(items: ScanCandidate[]): Promise<AppRecord[]> {
    for (const item of items) {
      const key = keyOf(item.exe, item.name);
      if (this.apps.some((a) => keyOf(a.exe, a.name) === key)) continue;
      this.apps.push({
        id: `demo-${item.key}`,
        name: item.name,
        exe: item.exe,
        version: item.version,
        publisher: item.publisher,
        sizeMb: item.sizeMb,
        pinned: false,
        addedAt: Date.now(),
      });
    }
    writePreview(this.apps);
    return structuredClone(this.apps);
  }

  async launch(id: string): Promise<void> {
    const app = this.apps.find((a) => a.id === id);
    if (!app) throw new Error("这条记录已经不在了");
    app.lastOpened = Date.now();
    writePreview(this.apps);
  }

  async pin(id: string, pinned: boolean): Promise<void> {
    const app = this.apps.find((a) => a.id === id);
    if (app) app.pinned = pinned;
    writePreview(this.apps);
  }

  async remove(id: string): Promise<void> {
    this.apps = this.apps.filter((a) => a.id !== id);
    writePreview(this.apps);
  }

  async reveal(): Promise<void> {
    /* 预览模式没有资源管理器可打开 */
  }

  async series(): Promise<SeriesProduct[]> {
    return structuredClone(DEMO_SERIES);
  }

  async downloadSeries(item: SeriesProduct): Promise<string> {
    if (!item.url) throw new Error("这个版本还没有下载地址");
    // 预览也把进度跑一遍，界面行为与桌面端一致
    for (let step = 1; step <= 20; step += 1) {
      await new Promise((resolve) => setTimeout(resolve, 90));
      window.dispatchEvent(
        new CustomEvent<SeriesProgress>("novalink:series-progress", {
          detail: {
            key: item.key,
            name: item.name,
            percent: step * 5,
            done: step * 5,
            total: 100,
            state: "running",
          },
        }),
      );
    }
    window.dispatchEvent(
      new CustomEvent<SeriesProgress>("novalink:series-progress", {
        detail: { key: item.key, name: item.name, percent: 100, done: 100, total: 100, state: "done" },
      }),
    );
    return item.filename;
  }

  async openSeries(): Promise<void> {
    /* 预览模式打不开外部程序 */
  }

  async lumenNext(): Promise<LumenNextInfo> {
    const flag = previewFlag();
    if (flag === "error") throw new Error("PROBE_ERROR");

    const info = structuredClone(DEMO_LUMEN_NEXT);
    if (flag === "private") {
      // 仓库还没公开时核心引擎返回的形状：有信息、但没有可下载的东西
      info.available = false;
      info.reasonKind = "private";
      info.reason = "仓库还没公开，等发布后这里会自动出现说明。";
      info.version = "";
      info.tag = "";
      info.assetName = "";
      info.assetSize = 0;
      info.downloadUrl = "";
      info.publishedAt = "";
      info.description = "";
      return info;
    }
    if (flag === "update") {
      this.lumenInstalled = true;
      this.lumenInstalledVersion = "0.0.9";
    }
    info.installed = this.lumenInstalled;
    info.installedVersion = this.lumenInstalledVersion;
    info.installPath = this.lumenInstalled
      ? "C:\\Users\\Eric\\AppData\\Local\\Programs\\novalink-lumen-next\\novalink-lumen-next.exe"
      : "";
    info.updateAvailable =
      info.installed && isNewerDemo(info.version, info.installedVersion);
    return info;
  }

  async lumenNextReadme(): Promise<string> {
    const flag = previewFlag();
    if (flag === "error") throw new Error("PROBE_ERROR");
    if (flag === "private") {
      return demoPrivateReadme();
    }
    return demoLumenReadme();
  }

  async downloadLumenNext(): Promise<string> {
    // 把 64 片并行下载跑一遍，界面行为与桌面端一致（速度/剩余时间都有得看）
    const total = DEMO_LUMEN_NEXT.assetSize;
    const started = Date.now();
    for (let step = 1; step <= 40; step += 1) {
      await new Promise((resolve) => setTimeout(resolve, 60));
      const done = Math.round((total * step) / 40);
      const span = Math.max(1, (Date.now() - started) / 1000);
      window.dispatchEvent(
        new CustomEvent<LumenNextProgress>("novalink:lumennext-progress", {
          detail: {
            key: DEMO_LUMEN_NEXT.key,
            percent: (step / 40) * 100,
            done,
            total,
            speed: Math.round(done / span),
            eta: Math.max(0, Math.round((total - done) / Math.max(1, done / span))),
            threads: 64,
            state: "running",
          },
        }),
      );
    }
    window.dispatchEvent(
      new CustomEvent<LumenNextProgress>("novalink:lumennext-progress", {
        detail: { key: DEMO_LUMEN_NEXT.key, percent: 100, done: total, total, speed: 0, eta: 0, threads: 64, state: "done" },
      }),
    );
    return `downloads\\${DEMO_LUMEN_NEXT.assetName}`;
  }

  async installLumenNext(): Promise<LumenNextInfo> {
    window.dispatchEvent(
      new CustomEvent<LumenNextProgress>("novalink:lumennext-progress", {
        detail: { key: DEMO_LUMEN_NEXT.key, percent: 100, done: 0, total: 0, speed: 0, eta: 0, threads: 0, state: "installing" },
      }),
    );
    await new Promise((resolve) => setTimeout(resolve, 1200));
    this.lumenInstalled = true;
    this.lumenInstalledVersion = DEMO_LUMEN_NEXT.version;
    return this.lumenNext();
  }

  private catalogItems: CatalogItem[] = structuredClone(DEMO_CATALOG);

  async catalog(): Promise<CatalogResponse> {
    return {
      items: structuredClone(this.catalogItems),
      source: "NovaLink 服务",
      fetched_at: Date.now(),
    };
  }

  async downloadCatalog(id: string): Promise<string> {
    const item = this.catalogItems.find((i) => i.id === id);
    if (!item) throw new Error("软件名单已经更新，请刷新后再试。");
    const total = item.size_bytes || 1;
    const emit = (p: CatalogProgress) =>
      window.dispatchEvent(new CustomEvent<CatalogProgress>("novalink:catalog-progress", { detail: p }));
    emit({ id, name: item.name, percent: 0, done: 0, total: 0, speed: 0, eta: 0, threads: 0, state: "resolving", message: "正在准备下载…" });
    const steps = 40;
    for (let step = 1; step <= steps; step += 1) {
      await new Promise((resolve) => setTimeout(resolve, 70));
      const done = Math.round((total * step) / steps);
      const speed = total / (steps * 0.07);
      emit({
        id,
        name: item.name,
        percent: (step / steps) * 100,
        done,
        total,
        speed,
        eta: Math.max(0, Math.round((total - done) / Math.max(1, speed))),
        threads: 512,
        state: "downloading",
        message: "",
      });
    }
    emit({ id, name: item.name, percent: 100, done: total, total, speed: 0, eta: 0, threads: 512, state: "done", message: "下载完成" });
    return `downloads\\${item.filename}`;
  }

  async installCatalog(id: string): Promise<CatalogResponse> {
    const item = this.catalogItems.find((i) => i.id === id);
    if (!item) throw new Error("软件名单已经更新，请刷新后再试。");
    window.dispatchEvent(
      new CustomEvent<CatalogProgress>("novalink:catalog-progress", {
        detail: { id, name: item.name, percent: 100, done: 0, total: 0, speed: 0, eta: 0, threads: 0, state: "installing", message: "正在安装，请稍等…" },
      }),
    );
    await new Promise((resolve) => setTimeout(resolve, 1400));
    item.installed = true;
    item.installed_version = item.version;
    item.update_available = false;
    window.dispatchEvent(
      new CustomEvent<CatalogProgress>("novalink:catalog-progress", {
        detail: { id, name: item.name, percent: 100, done: 0, total: 0, speed: 0, eta: 0, threads: 0, state: "done", message: "安装完成" },
      }),
    );
    return this.catalog();
  }
}

/** 预览模式里的版本比较：与核心引擎同一条规则，只在两端都有数字时才算 */
function isNewerDemo(latest: string, installed: string): boolean {
  const parse = (value: string) =>
    value
      .replace(/^v/i, "")
      .split(/[^\d]+/)
      .filter(Boolean)
      .map((part) => Number(part) || 0);
  const a = parse(latest);
  const b = parse(installed);
  if (!a.length || !b.length) return false;
  for (let i = 0; i < Math.max(a.length, b.length); i += 1) {
    const left = a[i] ?? 0;
    const right = b[i] ?? 0;
    if (left !== right) return left > right;
  }
  return false;
}

type Invoke = <T>(cmd: string, args?: Record<string, unknown>) => Promise<T>;

interface TauriBridge {
  core: { invoke: Invoke };
}

function bridge(): TauriBridge | null {
  const w = window as unknown as { __TAURI__?: TauriBridge };
  return w.__TAURI__?.core?.invoke ? (w.__TAURI__ as TauriBridge) : null;
}

/** 桌面端实现：命令都落在核心引擎里 */
export class TauriCore implements HubCore {
  constructor(private invoke: Invoke) {}

  env(): Promise<EnvInfo> {
    return this.invoke<EnvInfo>("hub_env");
  }
  list(): Promise<AppRecord[]> {
    return this.invoke<AppRecord[]>("library_list");
  }
  scan(): Promise<ScanCandidate[]> {
    return this.invoke<ScanCandidate[]>("library_scan");
  }
  pick(): Promise<ScanCandidate | null> {
    return this.invoke<ScanCandidate | null>("library_pick");
  }
  add(items: ScanCandidate[]): Promise<AppRecord[]> {
    return this.invoke<AppRecord[]>("library_add", { items });
  }
  launch(id: string): Promise<void> {
    return this.invoke<void>("library_launch", { id });
  }
  pin(id: string, pinned: boolean): Promise<void> {
    return this.invoke<void>("library_pin", { id, pinned });
  }
  remove(id: string): Promise<void> {
    return this.invoke<void>("library_remove", { id });
  }
  reveal(id: string): Promise<void> {
    return this.invoke<void>("library_reveal", { id });
  }
  series(): Promise<SeriesProduct[]> {
    return this.invoke<SeriesProduct[]>("series_list");
  }
  downloadSeries(item: SeriesProduct): Promise<string> {
    return this.invoke<string>("series_download", {
      key: item.key,
      name: item.name,
      url: item.url,
      filename: item.filename,
    });
  }
  openSeries(target: string): Promise<void> {
    return this.invoke<void>("series_open", { target });
  }
  lumenNext(): Promise<LumenNextInfo> {
    return this.invoke<LumenNextInfo>("lumen_next_info");
  }
  lumenNextReadme(): Promise<string> {
    return this.invoke<string>("lumen_next_readme");
  }
  downloadLumenNext(): Promise<string> {
    return this.invoke<string>("lumen_next_download");
  }
  installLumenNext(path: string): Promise<LumenNextInfo> {
    return this.invoke<LumenNextInfo>("lumen_next_install", { path });
  }
  catalog(): Promise<CatalogResponse> {
    return this.invoke<CatalogResponse>("catalog_list");
  }
  downloadCatalog(id: string): Promise<string> {
    return this.invoke<string>("catalog_download", { id });
  }
  installCatalog(id: string, path: string): Promise<CatalogResponse> {
    return this.invoke<CatalogResponse>("catalog_install", { id, path });
  }
}

export function createCore(): HubCore {
  const b = bridge();
  return b ? new TauriCore(b.core.invoke) : new MockCore();
}

/** 窗口类操作不经过 HubCore，但仍需落到核心引擎里处理 */
export async function windowAction(action: "min" | "max" | "close") {
  const b = bridge();
  if (!b) throw new Error("窗口控制只在桌面应用里可用");
  return b.core.invoke<{ maximized: boolean }>("window_action", { action });
}

export const IS_TAURI = bridge() !== null;
/** 下载进度：桌面端走核心引擎的事件，预览走页面自定义事件 */
export function watchSeries(onProgress: (p: SeriesProgress) => void): () => void {
  const b = bridge();
  if (b) {
    let stop: (() => void) | null = null;
    const listen = (window as unknown as {
      __TAURI__?: { event?: { listen: (name: string, cb: (e: { payload: SeriesProgress }) => void) => Promise<() => void> } };
    }).__TAURI__?.event?.listen;
    if (listen) {
      void listen("series://progress", (e) => onProgress(e.payload)).then((fn) => {
        stop = fn;
      });
    }
    return () => stop?.();
  }
  const handler = (event: Event) => onProgress((event as CustomEvent<SeriesProgress>).detail);
  window.addEventListener("novalink:series-progress", handler);
  return () => window.removeEventListener("novalink:series-progress", handler);
}

/** Lumen Next 的下载/安装进度：桌面端走核心引擎事件，预览走页面自定义事件 */
export function watchLumenNext(onProgress: (p: LumenNextProgress) => void): () => void {
  const b = bridge();
  if (b) {
    let stop: (() => void) | null = null;
    const listen = (window as unknown as {
      __TAURI__?: { event?: { listen: (name: string, cb: (e: { payload: LumenNextProgress }) => void) => Promise<() => void> } };
    }).__TAURI__?.event?.listen;
    if (listen) {
      void listen("lumennext://progress", (e) => onProgress(e.payload)).then((fn) => {
        stop = fn;
      });
    }
    return () => stop?.();
  }
  const handler = (event: Event) => onProgress((event as CustomEvent<LumenNextProgress>).detail);
  window.addEventListener("novalink:lumennext-progress", handler);
  return () => window.removeEventListener("novalink:lumennext-progress", handler);
}

/** 软件目录的下载/安装进度：桌面端走核心引擎事件，预览走页面自定义事件 */
export function watchCatalog(onProgress: (p: CatalogProgress) => void): () => void {
  const b = bridge();
  if (b) {
    let stop: (() => void) | null = null;
    const listen = (window as unknown as {
      __TAURI__?: { event?: { listen: (name: string, cb: (e: { payload: CatalogProgress }) => void) => Promise<() => void> } };
    }).__TAURI__?.event?.listen;
    if (listen) {
      void listen("catalog://progress", (e) => onProgress(e.payload)).then((fn) => {
        stop = fn;
      });
    }
    return () => stop?.();
  }
  const handler = (event: Event) => onProgress((event as CustomEvent<CatalogProgress>).detail);
  window.addEventListener("novalink:catalog-progress", handler);
  return () => window.removeEventListener("novalink:catalog-progress", handler);
}

/** NovaLink 自家软件：名字、发行方或路径里带 novalink / lumen / school */
export function isSeriesApp(app: { name: string; exe: string; publisher?: string }): boolean {
  const hay = `${app.name} ${app.publisher ?? ""} ${app.exe}`.toLowerCase();
  return /novalink|lumen|novalink-school/.test(hay);
}
