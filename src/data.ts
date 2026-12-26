/** 库里的一条记录，对应 Rust 侧 library.json 中的一项 */
export interface AppRecord {
  id: string;
  name: string;
  exe: string;
  version?: string;
  publisher?: string;
  sizeMb?: number;
  pinned: boolean;
  addedAt: number;
  lastOpened?: number;
}

/** 扫描或挑选得到的候选，尚未加入库 */
export interface ScanCandidate {
  key: string;
  name: string;
  exe: string;
  version?: string;
  publisher?: string;
  sizeMb?: number;
}

export type ViewName = "library" | "catalog" | "import" | "settings";
export type FilterName = "all" | "pinned" | "recent";

const TILE_HUES = [8, 24, 40, 152, 190, 212, 262, 300];

/** 同一名称始终得到同一色相，列表不会因为重排而换色 */
export function hueOf(name: string): number {
  let h = 0;
  for (let i = 0; i < name.length; i++) h = (h * 31 + name.charCodeAt(i)) % 360;
  return TILE_HUES[h % TILE_HUES.length];
}

export function tileStyle(name: string): string {
  const h = hueOf(name);
  return `--tile-h:${h}`;
}

/** 取首个有意义的字符，中英文都成立 */
export function initialOf(name: string): string {
  const trimmed = name.trim();
  if (!trimmed) return "?";
  const ch = Array.from(trimmed)[0];
  return /[a-z]/.test(ch) ? ch.toUpperCase() : ch;
}

export function fmtSize(mb?: number): string {
  if (!mb || mb <= 0) return "";
  if (mb >= 1024) return `${(mb / 1024).toFixed(1)} GB`;
  return `${Math.round(mb)} MB`;
}

/** 字节数 → 人能读的大小，用于安装包与下载进度 */
export function fmtBytes(bytes?: number): string {
  if (!bytes || bytes <= 0) return "";
  if (bytes >= 1024 ** 3) return `${(bytes / 1024 ** 3).toFixed(2)} GB`;
  if (bytes >= 1024 ** 2) return `${(bytes / 1024 ** 2).toFixed(1)} MB`;
  return `${Math.max(1, Math.round(bytes / 1024))} KB`;
}

/** 字节/秒 → MB/s；不到 1 KB/s 时不显示“0.0”，那只会让人以为卡死了 */
export function fmtSpeed(bytesPerSecond?: number): string {
  if (!bytesPerSecond || bytesPerSecond <= 0) return "";
  if (bytesPerSecond < 1024) return "不到 1 KB/s";
  if (bytesPerSecond < 1024 ** 2) return `${(bytesPerSecond / 1024).toFixed(0)} KB/s`;
  return `${(bytesPerSecond / 1024 ** 2).toFixed(1)} MB/s`;
}

/** 剩余秒数 → 「还剩 12 秒」这种能直接读的说法 */
export function fmtEta(seconds?: number): string {
  if (!seconds || seconds <= 0) return "";
  if (seconds < 60) return `还剩 ${Math.ceil(seconds)} 秒`;
  if (seconds < 3600) return `还剩 ${Math.floor(seconds / 60)} 分 ${Math.round(seconds % 60)} 秒`;
  return `还剩 ${Math.floor(seconds / 3600)} 小时 ${Math.round((seconds % 3600) / 60)} 分`;
}

/** ISO 时间 → 「2025年11月20日」，取不到就留空 */
export function fmtDate(iso?: string): string {
  if (!iso) return "";
  const date = new Date(iso);
  if (Number.isNaN(date.getTime())) return "";
  return date.toLocaleDateString("zh-CN", { year: "numeric", month: "long", day: "numeric" });
}

export function fmtWhen(ts?: number): string {
  if (!ts) return "从未打开";
  const diff = Date.now() - ts;
  const min = 60_000;
  const hour = 60 * min;
  const day = 24 * hour;
  if (diff < 2 * min) return "刚刚打开";
  if (diff < hour) return `${Math.floor(diff / min)} 分钟前打开`;
  if (diff < day) return `${Math.floor(diff / hour)} 小时前打开`;
  if (diff < 7 * day) return `${Math.floor(diff / day)} 天前打开`;
  return `${new Date(ts).toLocaleDateString("zh-CN", { month: "long", day: "numeric" })}打开`;
}

export function detailLine(app: {
  publisher?: string;
  version?: string;
  sizeMb?: number;
}): string {
  return [app.publisher, app.version ? `v${app.version}` : "", fmtSize(app.sizeMb)]
    .filter(Boolean)
    .join(" · ");
}
