// The homepage motto and its history, kept in files on a Docker volume that the motto bot writes
// and this site reads on every request (so a change shows up without a rebuild or deploy):
//   motto.json     the current motto: {"text": "...", "entities": [Telegram formatting]}
//   motto.txt      the same text, plain (older bots wrote only this)
//   history.jsonl  one JSON object per line, oldest first:
//                  {"at": ISO time, "text": "...", "entities": [...], "who": "..."}
// "who" is for the operators' records and is never shown on the site or in the feed.

import { readFile } from "node:fs/promises";
import { join } from "node:path";
import { renderMotto, type Entity } from "./mottoFormat";

export const DEFAULT_MOTTO = "Not a Soc VP, not my problem!";

export interface CurrentMotto {
  text: string;
  entities: Entity[];
}

export interface Motto {
  id: string;
  text: string;
  entities: Entity[];
  date: string; // ISO 8601
}

function mottoDir(): string {
  return process.env.MOTTO_DIR ?? "/motto";
}

function cleanEntities(value: unknown): Entity[] {
  return Array.isArray(value) ? value.filter((e) => e && typeof e === "object") : [];
}

async function readText(name: string): Promise<string | null> {
  try {
    return await readFile(join(mottoDir(), name), "utf8");
  } catch {
    return null;
  }
}

/** The current motto, or a default if nothing usable is stored. */
export async function readCurrentMotto(): Promise<CurrentMotto> {
  const plain = ((await readText("motto.txt")) ?? "").trim();
  const raw = await readText("motto.json");
  if (raw !== null) {
    try {
      const data = JSON.parse(raw);
      const text = typeof data.text === "string" ? data.text.trim() : "";
      // If motto.txt says something else, a writer that doesn't know about motto.json (an older
      // bot, or a hand edit) changed it last, so that is the current motto.
      if (text && (plain === "" || plain === text)) {
        // Entity offsets refer to the stored text, so they only apply if trimming left it unchanged.
        return { text, entities: data.text === text ? cleanEntities(data.entities) : [] };
      }
    } catch {
      // Fall through to the plain text.
    }
  }
  return { text: plain || DEFAULT_MOTTO, entities: [] };
}

/** Every motto, newest first. Damaged or partial lines are skipped. */
export async function readHistory(): Promise<Motto[]> {
  let raw: string;
  try {
    raw = await readFile(join(mottoDir(), "history.jsonl"), "utf8");
  } catch {
    return [];
  }
  const mottos: Motto[] = [];
  raw.split("\n").forEach((line, index) => {
    if (!line.trim()) return;
    try {
      const entry = JSON.parse(line);
      const time = typeof entry.at === "string" ? Date.parse(entry.at) : NaN;
      if (typeof entry.text !== "string" || !entry.text.trim() || Number.isNaN(time)) return;
      mottos.push({
        id: String(index),
        text: entry.text.trim(),
        entities: cleanEntities(entry.entities),
        date: new Date(time).toISOString(),
      });
    } catch {
      // A line cut short by a write in progress.
    }
  });
  return mottos.reverse();
}

export function escapeXml(value: string): string {
  return value
    .replace(/&/g, "&amp;")
    .replace(/</g, "&lt;")
    .replace(/>/g, "&gt;")
    .replace(/"/g, "&quot;")
    .replace(/'/g, "&apos;");
}

/**
 * An Atom feed. Each entry's title is the plain motto, which is what DokuWiki's {{rss>}} shows.
 * Entries carry no requester and deliberately no <link>: DokuWiki prints an entry without a
 * link as plain text, and turns one with a link into a hyperlink. Entries with formatting or
 * line breaks also carry the formatted version as HTML content for feed readers (DokuWiki
 * shows only the plain title).
 *
 * Known DokuWiki quirk: it escapes the title of a link-less entry twice, so & < > and " are
 * shown as "&amp;", "&lt;", "&gt;" and "&quot;" on the wiki. The site itself is not affected.
 */
export function renderFeed(mottos: Motto[], selfUrl: string, siteUrl: string): string {
  const updated = mottos[0]?.date ?? new Date().toISOString();
  const entries = mottos
    .map((m) => {
      const rich = m.entities.length > 0 || m.text.includes("\n");
      const content = rich
        ? `\n    <content type="html">${escapeXml(renderMotto(m.text, m.entities, "feed"))}</content>`
        : "";
      return `  <entry>
    <title>${escapeXml(m.text)}</title>
    <id>urn:dabney:motto:${escapeXml(m.id)}</id>
    <updated>${escapeXml(m.date)}</updated>${content}
  </entry>`;
    })
    .join("\n");
  return `<?xml version="1.0" encoding="utf-8"?>
<feed xmlns="http://www.w3.org/2005/Atom">
  <title>Dabney mottos</title>
  <id>${escapeXml(siteUrl)}/mottos.xml</id>
  <link rel="self" href="${escapeXml(selfUrl)}"/>
  <link rel="alternate" href="${escapeXml(siteUrl)}/"/>
  <updated>${escapeXml(updated)}</updated>
  <author><name>Dabney Hovse</name></author>
${entries}
</feed>
`;
}
