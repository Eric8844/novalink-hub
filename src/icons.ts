/** 24×24 线性图标，统一 1.6 描边 / 圆角端点 */
const PATHS: Record<string, string> = {
  code: '<path d="m7 7-4 5 4 5"/><path d="m17 7 4 5-4 5"/><path d="m14 4-4 16"/>',
  play: '<path d="M7.5 4.8v14.4l12-7.2z"/>',
  note: '<path d="M6 3.5h8.5L19 8v12.5H6z"/><path d="M14 3.5V8h5"/><path d="M9 12.5h7M9 16h5"/>',
  terminal: '<path d="m5 7 4.5 5L5 17"/><path d="M12.5 17H19"/>',
  cube: '<path d="M12 3.2 3.6 7.8v8.4L12 20.8l8.4-4.6V7.8z"/><path d="M3.6 7.8 12 12.4l8.4-4.6M12 12.4v8.4"/>',
  clipboard: '<rect x="6" y="4.6" width="12" height="15.4" rx="2.4"/><path d="M9.4 4.6V3.2h5.2v1.4"/><path d="M9.5 11h5M9.5 14.6h3"/>',
  grid: '<rect x="3.5" y="3.5" width="7" height="7" rx="1.6"/><rect x="13.5" y="3.5" width="7" height="7" rx="1.6"/><rect x="3.5" y="13.5" width="7" height="7" rx="1.6"/><rect x="13.5" y="13.5" width="7" height="7" rx="1.6"/>',
  box: '<path d="M4 7.5 12 3.5l8 4v9L12 20.5l-8-4z"/><path d="M4 7.5 12 11.5l8-4M12 11.5v9"/>',
  download: '<path d="M12 3.5v11"/><path d="m7.5 10.5 4.5 4.5 4.5-4.5"/><path d="M4.5 19.5h15"/>',
  refresh: '<path d="M20 12a8 8 0 1 1-2.6-5.9"/><path d="M20 4v4.4h-4.4"/>',
  search: '<circle cx="11" cy="11" r="6.5"/><path d="m16 16 4 4"/>',
  settings:
    '<circle cx="12" cy="12" r="3"/><path d="M19.4 15a1.7 1.7 0 0 0 .3 1.9l.1.1a2 2 0 1 1-2.8 2.8l-.1-.1a1.7 1.7 0 0 0-2.9 1.2 2 2 0 1 1-4 0 1.7 1.7 0 0 0-2.9-1.2l-.1.1a2 2 0 1 1-2.8-2.8l.1-.1A1.7 1.7 0 0 0 3 15a2 2 0 1 1 0-4 1.7 1.7 0 0 0 1.2-2.9l-.1-.1a2 2 0 1 1 2.8-2.8l.1.1A1.7 1.7 0 0 0 10 4.1a2 2 0 1 1 4 0 1.7 1.7 0 0 0 2.9 1.2l.1-.1a2 2 0 1 1 2.8 2.8l-.1.1A1.7 1.7 0 0 0 21 11a2 2 0 1 1 0 4 1.7 1.7 0 0 0-1.6 0z"/>',
  chevron: '<path d="m9 6 6 6-6 6"/>',
  chevronDown: '<path d="m6 9 6 6 6-6"/>',
  arrowUp: '<path d="M12 19V5"/><path d="m6 11 6-6 6 6"/>',
  check: '<path d="m5 12.5 4.5 4.5L19 7"/>',
  close: '<path d="m6 6 12 12M18 6 6 18"/>',
  minus: '<path d="M5 12h14"/>',
  square: '<rect x="5" y="5" width="14" height="14" rx="2.4"/>',
  plus: '<path d="M12 5.5v13M5.5 12h13"/>',
  pin: '<path d="M9 3.5h6"/><path d="M12 3.5v6.2l3.6 3.6a1 1 0 0 1-.7 1.7H9.1a1 1 0 0 1-.7-1.7l3.6-3.6z"/><path d="M12 15v5.5"/>',
  dots: '<circle cx="6" cy="12" r="1.25" fill="currentColor" stroke="none"/><circle cx="12" cy="12" r="1.25" fill="currentColor" stroke="none"/><circle cx="18" cy="12" r="1.25" fill="currentColor" stroke="none"/>',
  external: '<path d="M13.5 4.5H19v5.5"/><path d="m19 4.5-7.4 7.4"/><path d="M18 14.5v3.2A1.8 1.8 0 0 1 16.2 19.5H6.3A1.8 1.8 0 0 1 4.5 17.7V7.8A1.8 1.8 0 0 1 6.3 6h3.2"/>',
  trash: '<path d="M4.5 7h15"/><path d="M9 7V4.5h6V7"/><path d="M6.5 7 7.5 20h9L17.5 7"/>',
  clock: '<circle cx="12" cy="12" r="8.5"/><path d="M12 7.5V12l3 1.8"/>',
  folder: '<path d="M3.5 7.5A2 2 0 0 1 5.5 5.5h4l2 2.5h7a2 2 0 0 1 2 2v7a2 2 0 0 1-2 2h-13a2 2 0 0 1-2-2z"/>',
  layers: '<path d="m12 3.5 8.5 4.6L12 12.7 3.5 8.1z"/><path d="m3.5 12.5 8.5 4.6 8.5-4.6"/><path d="m3.5 16.7 8.5 4.6 8.5-4.6"/>',
  cpu: '<rect x="6.5" y="6.5" width="11" height="11" rx="2"/><path d="M10 3.5v3M14 3.5v3M10 17.5v3M14 17.5v3M3.5 10h3M3.5 14h3M17.5 10h3M17.5 14h3"/>',
  scan: '<path d="M4 9V6.2A2.2 2.2 0 0 1 6.2 4H9"/><path d="M15 4h2.8A2.2 2.2 0 0 1 20 6.2V9"/><path d="M20 15v2.8A2.2 2.2 0 0 1 17.8 20H15"/><path d="M9 20H6.2A2.2 2.2 0 0 1 4 17.8V15"/><circle cx="12" cy="12" r="2.3"/>',
  alert: '<circle cx="12" cy="12" r="8.5"/><path d="M12 7.8v5"/><circle cx="12" cy="16.2" r=".7" fill="currentColor" stroke="none"/>',
};

export function icon(name: string, size = 18, sw = 1.6): string {
  const d = PATHS[name] ?? "";
  return `<svg viewBox="0 0 24 24" width="${size}" height="${size}" fill="none" stroke="currentColor" stroke-width="${sw}" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true">${d}</svg>`;
}

/** 品牌标记：一枚扁平四角星，颜色跟随 currentColor */
export function novaMark(size = 26): string {
  return `<svg class="nova-mark" viewBox="0 0 40 40" width="${size}" height="${size}" aria-hidden="true">
    <path d="M20 4.5c1.2 7.4 3.9 10.1 11.3 11.3C23.9 17 21.2 19.7 20 27.1c-1.2-7.4-3.9-10.1-11.3-11.3C16.1 14.6 18.8 11.9 20 4.5Z" fill="currentColor"/>
    <circle cx="28.6" cy="30.4" r="3" fill="currentColor" opacity=".38"/>
  </svg>`;
}

export { PATHS as ICON_PATHS };