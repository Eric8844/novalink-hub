/**
 * 一个只够用的 Markdown 渲染器：仓库里的 README 长什么样，详情里就长什么样。
 *
 * 为什么不装依赖：这份说明书只需要标题、段落、列表、代码、图片、链接这几种块，
 * 为它多引入一个包（连同它的解析器与样式）不划算，也会让打包体积和审计面变大。
 *
 * 安全底线：先转义再拼接。README 是别人仓库的内容，任何 `<script>`、`onerror`
 * 之类的东西都只能以文本形式出现，不能真的执行。
 */

export interface MarkdownOptions {
  /** 形如 `Eric8844/novalink-lumen-next` */
  repo: string;
  /** 默认分支，图片与相对链接都按它拼绝对地址 */
  branch: string;
}

const FENCE = /^\s*(```|~~~)\s*([\w+-]*)\s*$/;
const HEADING = /^(#{1,6})\s+(.*)$/;
const UL_ITEM = /^(\s*)[-*+]\s+(.*)$/;
const OL_ITEM = /^(\s*)\d+[.)]\s+(.*)$/;
const HR = /^\s*([-*_])(\s*\1){2,}\s*$/;
const QUOTE = /^\s*>\s?(.*)$/;
const TABLE_SEP = /^\s*\|?\s*:?-{2,}:?\s*(\|\s*:?-{2,}:?\s*)+\|?\s*$/;

function escapeHtml(value: string): string {
  return value
    .replace(/&/g, "&amp;")
    .replace(/</g, "&lt;")
    .replace(/>/g, "&gt;")
    .replace(/"/g, "&quot;")
    .replace(/'/g, "&#39;");
}

function encodePath(path: string): string {
  return path
    .split("/")
    .map((part) => (part === "" ? "" : encodeURIComponent(part)))
    .join("/");
}

/** 相对路径 → 仓库里的绝对地址；已经是绝对地址的原样返回 */
function absolute(raw: string, opts: MarkdownOptions, kind: "raw" | "blob"): string {
  const value = raw.trim();
  if (!value) return "";
  if (/^(https?:)?\/\//i.test(value)) return value.startsWith("//") ? `https:${value}` : value;
  if (/^(data|mailto):/i.test(value)) return value;
  if (value.startsWith("#")) return value;

  // GitHub 网页上复制的图片地址是 /blob/，要换成 raw 才能直接显示
  const blob = value.match(/^https?:\/\/github\.com\/([^/]+\/[^/]+)\/blob\/([^/]+)\/(.+)$/i);
  if (blob) {
    return `https://raw.githubusercontent.com/${blob[1]}/${blob[2]}/${encodePath(blob[3])}`;
  }

  const clean = value.replace(/^\.\//, "").replace(/^\//, "");
  const base =
    kind === "raw"
      ? `https://raw.githubusercontent.com/${opts.repo}/${opts.branch}/`
      : `https://github.com/${opts.repo}/blob/${opts.branch}/`;
  return `${base}${encodePath(clean)}`;
}

/** 行内：转义后按「代码 → 图片 → 链接 → 强调」的顺序替换 */
function inline(text: string, opts: MarkdownOptions): string {
  let out = escapeHtml(text);

  // 行内代码先摘出来，避免里面的星号被当成强调
  const codes: string[] = [];
  out = out.replace(/`([^`]+)`/g, (_match, code: string) => {
    codes.push(`<code class="md-inline-code">${code}</code>`);
    return `\u0000${codes.length - 1}\u0000`;
  });

  out = out.replace(
    /!\[([^\]]*)\]\(([^)\s]+)(?:\s+&quot;([^&]*)&quot;)?\)/g,
    (_match, alt: string, src: string, title?: string) => {
      const url = absolute(src, opts, "raw");
      if (!url) return "";
      const label = alt.trim() || "说明里的截图";
      return `<img class="md-img" src="${url}" alt="${label}" loading="lazy" decoding="async"${
        title ? ` title="${title}"` : ""
      }>`;
    },
  );

  out = out.replace(
    /\[([^\]]+)\]\(([^)\s]+)(?:\s+&quot;([^&]*)&quot;)?\)/g,
    (_match, label: string, href: string, title?: string) => {
      const url = absolute(href, opts, "blob");
      const external = /^https?:/i.test(url);
      return `<a class="md-link" href="${url}"${external ? ' target="_blank" rel="noreferrer"' : ""}${
        title ? ` title="${title}"` : ""
      }>${label}</a>`;
    },
  );

  out = out
    .replace(/\*\*([^*]+)\*\*/g, "<strong>$1</strong>")
    .replace(/__([^_]+)__/g, "<strong>$1</strong>")
    .replace(/(^|[\s(])\*([^*\n]+)\*/g, "$1<em>$2</em>")
    .replace(/~~([^~]+)~~/g, "<del>$1</del>");

  return out.replace(/\u0000(\d+)\u0000/g, (_m, index: string) => codes[Number(index)] ?? "");
}

function splitRow(line: string): string[] {
  const trimmed = line.trim().replace(/^\|/, "").replace(/\|$/, "");
  return trimmed.split("|").map((cell) => cell.trim());
}

/** 把一段块内的文本压成一行，用于段落与列表项 */
function joinLines(lines: string[]): string {
  return lines.join(" ").replace(/\s+/g, " ").trim();
}

export function renderMarkdown(source: string, opts: MarkdownOptions): string {
  const lines = source.replace(/\r\n?/g, "\n").split("\n");
  const out: string[] = [];
  let index = 0;

  const flushParagraph = () => {
    /* 段落由下面的循环直接处理，这里只留语义占位 */
  };
  void flushParagraph;

  while (index < lines.length) {
    const line = lines[index];

    // 空行
    if (!line.trim()) {
      index += 1;
      continue;
    }

    // 围栏代码块
    const fence = line.match(FENCE);
    if (fence) {
      const marker = fence[1];
      const lang = fence[2];
      index += 1;
      const body: string[] = [];
      while (index < lines.length && !lines[index].trim().startsWith(marker)) {
        body.push(lines[index]);
        index += 1;
      }
      index += 1; // 跳过收尾围栏
      out.push(
        `<pre class="md-code"><code${lang ? ` class="lang-${escapeHtml(lang)}"` : ""}>${escapeHtml(
          body.join("\n"),
        )}</code></pre>`,
      );
      continue;
    }

    // 标题
    const heading = line.match(HEADING);
    if (heading) {
      const level = Math.min(heading[1].length, 4);
      out.push(`<h${level} class="md-h">${inline(heading[2].trim(), opts)}</h${level}>`);
      index += 1;
      continue;
    }

    // 分隔线
    if (HR.test(line)) {
      out.push('<hr class="md-hr">');
      index += 1;
      continue;
    }

    // 表格：表头 + 分隔行的组合
    if (line.includes("|") && index + 1 < lines.length && TABLE_SEP.test(lines[index + 1])) {
      const head = splitRow(line);
      index += 2;
      const rows: string[][] = [];
      while (index < lines.length && lines[index].includes("|") && lines[index].trim()) {
        rows.push(splitRow(lines[index]));
        index += 1;
      }
      const headHtml = head
        .map((cell) => `<th>${inline(cell, opts)}</th>`)
        .join("");
      const bodyHtml = rows
        .map(
          (row) =>
            `<tr>${row.map((cell) => `<td>${inline(cell, opts)}</td>`).join("")}</tr>`,
        )
        .join("");
      out.push(
        `<div class="md-table-wrap"><table class="md-table"><thead><tr>${headHtml}</tr></thead><tbody>${bodyHtml}</tbody></table></div>`,
      );
      continue;
    }

    // 引用
    if (QUOTE.test(line)) {
      const body: string[] = [];
      while (index < lines.length && QUOTE.test(lines[index])) {
        body.push(lines[index].replace(QUOTE, "$1"));
        index += 1;
      }
      out.push(`<blockquote class="md-quote">${inline(joinLines(body), opts)}</blockquote>`);
      continue;
    }

    // 列表（有序 / 无序，支持一层缩进）
    if (UL_ITEM.test(line) || OL_ITEM.test(line)) {
      const ordered = OL_ITEM.test(line) && !UL_ITEM.test(line);
      const pattern = ordered ? OL_ITEM : UL_ITEM;
      const items: Array<{ text: string; nested: string[] }> = [];
      while (index < lines.length) {
        const current = lines[index];
        const hit = current.match(pattern);
        if (hit) {
          items.push({ text: hit[2].trim(), nested: [] });
          index += 1;
          continue;
        }
        // 缩进更深的同类型条目，挂到上一条下面
        const nested = current.match(UL_ITEM) ?? current.match(OL_ITEM);
        if (nested && nested[1].length >= 2 && items.length) {
          items[items.length - 1].nested.push(nested[2].trim());
          index += 1;
          continue;
        }
        if (!current.trim()) break;
        // 列表项换行续写：并回上一条
        if (items.length) {
          items[items.length - 1].text = `${items[items.length - 1].text} ${current.trim()}`;
          index += 1;
          continue;
        }
        break;
      }
      const tag = ordered ? "ol" : "ul";
      const html = items
        .map((item) => {
          const sub = item.nested.length
            ? `<ul class="md-list md-list-sub">${item.nested
                .map((text) => `<li>${inline(text, opts)}</li>`)
                .join("")}</ul>`
            : "";
          return `<li>${inline(item.text, opts)}${sub}</li>`;
        })
        .join("");
      out.push(`<${tag} class="md-list">${html}</${tag}>`);
      continue;
    }

    // 普通段落：连续非空行合成一段
    const paragraph: string[] = [];
    while (
      index < lines.length &&
      lines[index].trim() &&
      !FENCE.test(lines[index]) &&
      !HEADING.test(lines[index]) &&
      !HR.test(lines[index]) &&
      !QUOTE.test(lines[index]) &&
      !UL_ITEM.test(lines[index]) &&
      !OL_ITEM.test(lines[index])
    ) {
      paragraph.push(lines[index]);
      index += 1;
    }
    if (paragraph.length) {
      out.push(`<p class="md-p">${inline(joinLines(paragraph), opts)}</p>`);
      continue;
    }
    // 兜底：认不出的行也要有去处，不能死循环
    out.push(`<p class="md-p">${inline(line.trim(), opts)}</p>`);
    index += 1;
  }

  return out.join("");
}

/**
 * 删掉说明书开头与产品同名的一级标题：弹层顶部已经写着这个名字，
 * 正文再来一遍只是把同一行字重复给用户看。
 */
export function stripLeadingTitle(source: string, title: string): string {
  const lines = source.replace(/\r\n?/g, "\n").split("\n");
  const index = lines.findIndex((line) => line.trim() !== "");
  if (index < 0) return source;
  const hit = lines[index].match(/^#\s+(.+)$/);
  if (!hit) return source;
  const squash = (value: string) => value.toLowerCase().replace(/[^a-z0-9\u4e00-\u9fa5]/g, "");
  if (squash(hit[1]) !== squash(title)) return source;
  lines.splice(index, 1);
  return lines.join("\n");
}

/**
 * GitHub 的 README 里常混着裸 HTML（徽章、`<details>`、居中的图片）。
 * 这里把三种「有信息量」的标签转成 Markdown 等价物，其余标签直接去掉，
 * 免得详情里出现一堆尖括号。
 */
export function normalizeReadme(source: string): string {
  let out = source.replace(/\r\n?/g, "\n");

  out = out.replace(/<img\b[^>]*>/gi, (tag) => {
    const src = tag.match(/\bsrc\s*=\s*["']([^"']+)["']/i)?.[1] ?? "";
    const alt = tag.match(/\balt\s*=\s*["']([^"']*)["']/i)?.[1] ?? "";
    return src ? `![${alt}](${src})` : "";
  });

  out = out.replace(/<a\b[^>]*href\s*=\s*["']([^"']+)["'][^>]*>([\s\S]*?)<\/a>/gi, (_m, href: string, text: string) => {
    const label = text.replace(/<[^>]+>/g, "").trim();
    return label ? `[${label}](${href})` : "";
  });

  out = out.replace(/<br\s*\/?>/gi, "\n");

  // 其余的标签（含 <details>/<summary>/<div align>）只留文字
  out = out.replace(/<[^>]+>/g, "");

  // GitHub 的徽章图片常常排成一整行，连在一起的 Markdown 图片之间补个空行
  return out.replace(/\n{3,}/g, "\n\n").trim();
}
