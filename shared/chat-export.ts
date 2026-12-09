/**
 * 「带进来」：把 ChatGPT / Claude 导出的聊天记录搬进「它记得的你」。
 * 只看你自己说过的话（AI 的回答不看），新的在前，挑够读的量分成几段，
 * 每段请 AI 挑出关于你的要点，合并去重后给你勾选，点「记下」才存。全程在你电脑上读，不上传压缩包。
 */
import { sameNote } from "./memory";

export type ExportSource = "chatgpt" | "claude" | "unknown";

export interface MyLine {
  readonly text: string;
  /** 毫秒；不知道就是 0。 */
  readonly at: number;
}

export interface ChatExport {
  readonly source: ExportSource;
  readonly conversations: number;
  /** 你自己说过的话。 */
  readonly mine: ReadonlyArray<MyLine>;
  /** 导出包里本来就有的「记忆」（Claude 的记忆、ChatGPT 的自定义说明等）。 */
  readonly memories: ReadonlyArray<string>;
}

/** 一段最多这么多字；最多读这么多段（大概是你最近几百句话）。 */
export const CHUNK_CHARS = 24_000;
export const MAX_CHUNKS = 5;
/** 合并后最多给你勾选这么多条。 */
export const MAX_PICKS = 20;
/** 一句太长多半是贴进来的文章或代码，只留开头。 */
const LINE_MAX = 300;

function toMs(v: unknown): number {
  if (typeof v === "number" && Number.isFinite(v)) return v < 1e12 ? Math.round(v * 1000) : v;
  if (typeof v === "string") {
    const t = Date.parse(v);
    return Number.isFinite(t) ? t : 0;
  }
  return 0;
}

function partsText(parts: unknown): string {
  if (!Array.isArray(parts)) return "";
  return parts
    .map((p) => (typeof p === "string" ? p : p && typeof p === "object" && typeof (p as { text?: unknown }).text === "string" ? (p as { text: string }).text : ""))
    .filter(Boolean)
    .join("\n");
}

/** ChatGPT：每段对话是一棵 mapping 树，作者 role 为 user 的是你说的。 */
function fromChatGpt(list: ReadonlyArray<unknown>): MyLine[] {
  const out: MyLine[] = [];
  for (const conv of list) {
    const mapping = (conv as { mapping?: Record<string, unknown> })?.mapping;
    if (!mapping || typeof mapping !== "object") continue;
    for (const node of Object.values(mapping)) {
      const msg = (node as { message?: Record<string, unknown> | null })?.message;
      if (!msg) continue;
      if ((msg.author as { role?: unknown } | undefined)?.role !== "user") continue;
      const content = msg.content as { parts?: unknown; text?: unknown } | undefined;
      const text = partsText(content?.parts) || (typeof content?.text === "string" ? content.text : "");
      if (text) out.push({ text, at: toMs(msg.create_time) });
    }
  }
  return out;
}

/** Claude：chat_messages 里 sender 为 human 的是你说的。 */
function fromClaude(list: ReadonlyArray<unknown>): MyLine[] {
  const out: MyLine[] = [];
  for (const conv of list) {
    const msgs = (conv as { chat_messages?: unknown })?.chat_messages;
    if (!Array.isArray(msgs)) continue;
    for (const m of msgs as Array<Record<string, unknown>>) {
      if (m?.sender !== "human") continue;
      const text = (typeof m.text === "string" && m.text) || partsText(m.content);
      if (text) out.push({ text, at: toMs(m.created_at) });
    }
  }
  return out;
}

/** 记忆文件里的字：把所有成句的字符串捡出来。 */
function strings(value: unknown, out: string[], depth = 0): void {
  if (out.length > 200 || depth > 6) return;
  if (typeof value === "string") {
    for (const line of value.split(/\r?\n/)) {
      const t = line.replace(/^\s*(?:[-*•·]|\d+[.、)])\s*/, "").trim();
      if (t.length >= 4 && !/^[\w-]{20,}$/.test(t) && !/^\d{4}-\d\d-\d\d/.test(t)) out.push(t);
    }
  } else if (Array.isArray(value)) value.forEach((v) => strings(v, out, depth + 1));
  else if (value && typeof value === "object") Object.values(value).forEach((v) => strings(v, out, depth + 1));
}

/**
 * 读导出包里的文件（只给 .json 的就行）。认不出来的文件不管。
 * 认得 ChatGPT 的 conversations.json（或拆成好几个的 conversations-000.json），Claude 的 conversations.json 和 memories.json。
 */
export function parseChatExport(files: ReadonlyArray<{ readonly name: string; readonly text: string }>): ChatExport {
  let source: ExportSource = "unknown";
  let conversations = 0;
  const mine: MyLine[] = [];
  const memories: string[] = [];
  for (const f of files) {
    const base = f.name.split("/").pop() ?? f.name;
    let data: unknown;
    try {
      data = JSON.parse(f.text);
    } catch {
      continue;
    }
    if (/memor/i.test(base)) {
      strings(data, memories);
      continue;
    }
    if (!Array.isArray(data) || data.length === 0) continue;
    const first = data[0] as Record<string, unknown>;
    if (first && typeof first === "object" && "mapping" in first) {
      source = "chatgpt";
      conversations += data.length;
      mine.push(...fromChatGpt(data));
    } else if (first && typeof first === "object" && "chat_messages" in first) {
      source = "claude";
      conversations += data.length;
      mine.push(...fromClaude(data));
    }
  }
  return { source, conversations, mine, memories: Array.from(new Set(memories)).slice(0, 120) };
}

/** 这一句像是贴进来的代码、日志，或者只是「继续」「好的」这种，不值得读。 */
function worthReading(text: string): boolean {
  if (text.length < 6) return false;
  if (/^(继续|好的|好|嗯|谢谢|ok|okay|yes|no|continue|go on|thanks?)[。.!！]?$/i.test(text)) return false;
  const symbols = (text.match(/[{}();=<>[\]$`]/g) ?? []).length;
  return symbols / text.length < 0.08;
}

/**
 * 分成几段给 AI 读：导出包里的记忆放最前面，然后是你说过的话，新的在前；重复的只留一句。
 * 最多 MAX_CHUNKS 段，每段不超过 CHUNK_CHARS 字。
 */
export function exportChunks(exp: ChatExport): string[] {
  const seen = new Set<string>();
  const lines: string[] = [];
  for (const m of exp.memories) {
    const t = m.replace(/\s+/g, " ").slice(0, LINE_MAX);
    if (!seen.has(t)) {
      seen.add(t);
      lines.push(`- 【它原来记得的】${t}`);
    }
  }
  const sorted = [...exp.mine].sort((a, b) => b.at - a.at);
  for (const m of sorted) {
    const t = m.text.replace(/\s+/g, " ").trim();
    if (!worthReading(t)) continue;
    const short = t.length > LINE_MAX ? `${t.slice(0, LINE_MAX)}…` : t;
    if (seen.has(short)) continue;
    seen.add(short);
    lines.push(`- ${short}`);
  }
  const chunks: string[] = [];
  let cur: string[] = [];
  let size = 0;
  for (const line of lines) {
    if (size + line.length + 1 > CHUNK_CHARS && cur.length > 0) {
      chunks.push(cur.join("\n"));
      if (chunks.length >= MAX_CHUNKS) return chunks;
      cur = [];
      size = 0;
    }
    cur.push(line);
    size += line.length + 1;
  }
  if (cur.length > 0 && chunks.length < MAX_CHUNKS) chunks.push(cur.join("\n"));
  return chunks;
}

/** 读了多少：给你看「最近 N 句（从哪天到哪天）」。 */
export function exportCoverage(exp: ChatExport, chunks: ReadonlyArray<string>): { readonly lines: number; readonly since: number } {
  const lines = chunks.reduce((n, c) => n + c.split("\n").filter((l) => !l.startsWith("- 【它原来记得的】")).length, 0);
  const sorted = [...exp.mine].filter((m) => m.at > 0).sort((a, b) => b.at - a.at);
  const since = sorted[Math.min(lines, sorted.length) - 1]?.at ?? 0;
  return { lines, since };
}

/** 请 AI 从一段聊天记录里挑要点。 */
export function chatImportPrompt(chunk: string): string {
  return [
    "下面是用户自己在和 AI 聊天时说过的话（只有他说的，从新到旧，每行一句，长的截掉了）。标了【它原来记得的】的是那个 AI 原来就记住的关于他的事。",
    "挑出关于用户本人的、以后帮他干活时用得上的事实和偏好，最多 8 条：他在做什么项目、做什么工作、常用什么工具、喜欢的写法和风格、反复提到的要求、不喜欢什么。",
    "要反复出现或者他明确说过的，一次性的问题内容不要记；只写原文里看得出来的，不要编；不要写隐私（电话、住址、密码、证件号、银行卡、钥匙）。",
    "每条一行，以「- 」开头，30 个字以内，用第三人称「他」。一条都没有就只回答：无",
    "",
    "——他说过的话——",
    chunk,
  ].join("\n");
}

/** 几段各挑的要点合在一起：几段都提到的排前面，重复的只留一条，最多 MAX_PICKS 条。 */
export function mergePicks(lists: ReadonlyArray<ReadonlyArray<string>>, max = MAX_PICKS): string[] {
  const merged: { text: string; hits: number; order: number }[] = [];
  let order = 0;
  for (const list of lists) {
    for (const text of list) {
      const same = merged.find((m) => sameNote(m.text, text));
      if (same) same.hits += 1;
      else merged.push({ text, hits: 1, order: order++ });
    }
  }
  return merged
    .sort((a, b) => b.hits - a.hits || a.order - b.order)
    .slice(0, max)
    .map((m) => m.text);
}

export const SOURCE_NAME: Record<ExportSource, string> = { chatgpt: "ChatGPT", claude: "Claude", unknown: "聊天记录" };

/** Word（.docx）里的正文：每段一行，去掉排版标记。 */
export function docxText(xml: string): string {
  return xml
    .replace(/<w:tab\/>/g, "\t")
    .replace(/<w:br\/>/g, "\n")
    .replace(/<\/w:p>/g, "\n")
    .replace(/<[^>]+>/g, "")
    .replace(/&lt;/g, "<")
    .replace(/&gt;/g, ">")
    .replace(/&quot;/g, '"')
    .replace(/&apos;/g, "'")
    .replace(/&amp;/g, "&")
    .replace(/\n{3,}/g, "\n\n")
    .trim();
}

/** 导出包里要读的文件：对话和记忆的 .json（ChatGPT 大的会拆成 conversations-000.json 这样好几个）。 */
export function wantedExportFile(name: string): boolean {
  return /\.json$/i.test(name) && /(conversation|memor)/i.test(name.split("/").pop() ?? name);
}
