// Renders a motto (plain text plus Telegram message entities) as safe HTML.
//
// Every character of the text is escaped here, so markup typed into a motto is shown as typed and
// the only tags in the output are the ones this file writes. Entity offsets and lengths are in
// UTF-16 code units, which is also how JavaScript indexes strings.
//
// "page" mode is for the homepage, where the motto sits inside a <p>, so it uses inline <span>s
// with classes (styled in Hero.astro) instead of block elements. Line breaks are left as "\n" and
// shown by CSS. "feed" mode is for feed readers and uses ordinary semantic tags and <br/>.

export interface Entity {
  type: string;
  offset: number;
  length: number;
  url?: string;
  language?: string;
}

export type Mode = "page" | "feed";

// The Telegram formatting that has a visual form. Mentions, hashtags, plain URLs, commands,
// emails, phone numbers and custom emoji stay plain text.
const FORMATTING = new Set([
  "bold",
  "italic",
  "underline",
  "strikethrough",
  "spoiler",
  "code",
  "pre",
  "blockquote",
  "expandable_blockquote",
  "text_link",
]);
const LITERAL = new Set(["code", "pre"]); // nothing is formatted inside these
const LANGUAGE = /^[A-Za-z0-9+#._-]{1,32}$/;

export function escapeHtml(value: string): string {
  return value
    .replace(/&/g, "&amp;")
    .replace(/</g, "&lt;")
    .replace(/>/g, "&gt;")
    .replace(/"/g, "&quot;")
    .replace(/'/g, "&#39;");
}

/** An absolute http(s) link without credentials, or null. */
export function safeUrl(raw: unknown): string | null {
  if (typeof raw !== "string" || raw.length === 0 || raw.length > 1024) return null;
  if (/[\u0000- \u007f-\u009f]/.test(raw)) return null;
  let url: URL;
  try {
    url = new URL(raw);
  } catch {
    return null;
  }
  if (url.protocol !== "http:" && url.protocol !== "https:") return null;
  if (url.username || url.password) return null;
  return url.href;
}

function usable(text: string, entities: Entity[]): Entity[] {
  const kept: Entity[] = [];
  for (const entity of Array.isArray(entities) ? entities : []) {
    if (!entity || typeof entity.type !== "string" || !FORMATTING.has(entity.type)) continue;
    const { offset, length } = entity;
    if (!Number.isInteger(offset) || !Number.isInteger(length)) continue;
    if (offset < 0 || length <= 0 || offset + length > text.length) continue;
    if (entity.type === "text_link") {
      const url = safeUrl(entity.url);
      if (url) kept.push({ type: entity.type, offset, length, url });
    } else if (entity.type === "pre") {
      const language = typeof entity.language === "string" && LANGUAGE.test(entity.language) ? entity.language : undefined;
      kept.push({ type: entity.type, offset, length, language });
    } else {
      kept.push({ type: entity.type, offset, length });
    }
  }
  // Outer entities first: earlier start, then longer. The sort is stable.
  return kept.sort((a, b) => a.offset - b.offset || b.length - a.length);
}

function openTag(entity: Entity, mode: Mode): string {
  switch (entity.type) {
    case "bold":
      return "<strong>";
    case "italic":
      return "<em>";
    case "underline":
      return "<u>";
    case "strikethrough":
      return "<s>";
    case "code":
      return "<code>";
    case "spoiler":
      return '<span class="tg-spoiler">';
    case "text_link":
      return `<a href="${escapeHtml(entity.url ?? "")}" target="_blank" rel="nofollow noopener noreferrer ugc">`;
    case "pre":
      if (mode === "feed") {
        return entity.language ? `<pre><code class="language-${escapeHtml(entity.language)}">` : "<pre><code>";
      }
      return `<span class="tg-pre"${entity.language ? ` data-language="${escapeHtml(entity.language)}"` : ""}>`;
    default: // blockquote, expandable_blockquote
      return mode === "feed" ? "<blockquote>" : '<span class="tg-quote">';
  }
}

function closeTag(entity: Entity, mode: Mode): string {
  switch (entity.type) {
    case "bold":
      return "</strong>";
    case "italic":
      return "</em>";
    case "underline":
      return "</u>";
    case "strikethrough":
      return "</s>";
    case "code":
      return "</code>";
    case "text_link":
      return "</a>";
    case "pre":
      return mode === "feed" ? "</code></pre>" : "</span>";
    case "blockquote":
    case "expandable_blockquote":
      return mode === "feed" ? "</blockquote>" : "</span>";
    default: // spoiler
      return "</span>";
  }
}

interface Open {
  entity: Entity;
  end: number;
}

export function renderMotto(text: string, entities: Entity[] = [], mode: Mode = "page"): string {
  let html = "";
  let position = 0;
  const stack: Open[] = [];

  const emit = (to: number): void => {
    if (to <= position) return;
    let piece = escapeHtml(text.slice(position, to));
    if (mode === "feed" && !stack.some((open) => open.entity.type === "pre")) {
      piece = piece.replace(/\n/g, "<br/>");
    }
    html += piece;
    position = to;
  };
  const closeTop = (): void => {
    const top = stack[stack.length - 1];
    emit(top.end);
    stack.pop();
    html += closeTag(top.entity, mode);
  };

  for (const entity of usable(text, entities)) {
    while (stack.length > 0 && stack[stack.length - 1].end <= entity.offset) closeTop();
    emit(entity.offset);
    const parent = stack[stack.length - 1];
    if (parent && LITERAL.has(parent.entity.type)) continue; // no formatting inside code
    // Telegram's entities nest properly. If one runs past its parent anyway, cut it short.
    const end = parent ? Math.min(entity.offset + entity.length, parent.end) : entity.offset + entity.length;
    if (end <= entity.offset) continue;
    html += openTag(entity, mode);
    stack.push({ entity, end });
  }
  while (stack.length > 0) closeTop();
  emit(text.length);
  return html;
}
