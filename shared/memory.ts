/**
 * 「它记得的你」：用大白话记关于你的事（在做什么、喜欢怎么写、别替你做什么）。
 * 每次派活都带上；你每收下一个活，它自己补一两句并告诉你；也能从 Claude 或别处「带进来」。
 * 每一句你都能看、能改、能删。只存在你电脑上。
 */

export type NoteSource = "auto" | "import" | "you";

export interface MemoryNote {
  readonly id: string;
  readonly text: string;
  readonly source: NoteSource;
  readonly at: number;
  /** 自己学来的：是从哪条任务学的（结果卡上说「记住了：…」）。 */
  readonly fromSession?: string;
}

export const MAX_NOTES = 60;
export const NOTE_MAX_CHARS = 80;
export const IMPORT_MAX_INPUT = 30_000;
/** 带进 AI 提示词里的「关于我」最多这么多字，太多了挤掉干活的地方。 */
export const MEMORY_PROMPT_CHARS = 1500;

export const SOURCE_LABEL: Record<NoteSource, string> = {
  auto: "自己学的",
  import: "带进来的",
  you: "你写的",
};

/** 复制去 Claude 里问的那句话。 */
export const ASK_CLAUDE_PROMPT =
  "请把你记得的关于我的事都列出来：我在做什么、我的习惯和偏好、我不喜欢什么、我说过要注意的事。每条一行，用大白话，不要写密码、电话、住址这类隐私。";

/** 像隐私的不记：长串数字（电话、身份证、卡号）、密码、钥匙一样的长串。 */
export function looksSensitive(text: string): boolean {
  if (/\d[\d\s-]{9,}\d/.test(text)) return true;
  if (/(密码|口令|password|passwd|验证码|身份证|银行卡|卡号|api[\s_-]?key|token|secret)/i.test(text)) return true;
  if (/\b(sk|pk|ghp|xox[bp])[-_][A-Za-z0-9]{12,}/.test(text)) return true;
  if (/[A-Za-z0-9+/_-]{32,}/.test(text)) return true;
  return false;
}

/** 一句：去掉项目符号和多余空白，最多 80 个字；空的、像隐私的不收。 */
export function cleanNote(raw: unknown): string | null {
  if (typeof raw !== "string") return null;
  const text = raw
    .replace(/^\s*(?:[-*•·]|\d+[.、)]|[（(]?\d+[)）])\s*/, "")
    .replace(/^【[^】]{1,10}】\s*/, "")
    .replace(/\s+/g, " ")
    .trim()
    .slice(0, NOTE_MAX_CHARS);
  if (!text || /^(无|没有|none|n\/a)[。.]?$/i.test(text)) return null;
  if (looksSensitive(text)) return null;
  return text;
}

export function sameNote(a: string, b: string): boolean {
  const norm = (s: string) => s.replace(/[\s，。,.!！?？、；;：:「」"'“”]/g, "").toLowerCase();
  const x = norm(a);
  const y = norm(b);
  return x === y || (x.length >= 6 && y.includes(x)) || (y.length >= 6 && x.includes(y));
}

/** 加几句：跟已有的重复就跳过；超过 60 句时挤掉最早的「自己学的」。 */
export function addNotes(
  list: ReadonlyArray<MemoryNote>,
  texts: ReadonlyArray<string>,
  source: NoteSource,
  now: number,
  makeId: () => string,
  fromSession?: string,
): { readonly list: MemoryNote[]; readonly added: MemoryNote[] } {
  const next = [...list];
  const added: MemoryNote[] = [];
  for (const raw of texts) {
    const text = cleanNote(raw);
    if (!text || next.some((n) => sameNote(n.text, text))) continue;
    const note: MemoryNote = { id: makeId(), text, source, at: now, ...(fromSession ? { fromSession } : {}) };
    next.push(note);
    added.push(note);
  }
  while (next.length > MAX_NOTES) {
    const oldestAuto = next.findIndex((n) => n.source === "auto");
    next.splice(oldestAuto >= 0 ? oldestAuto : 0, 1);
  }
  return { list: next, added: added.filter((a) => next.some((n) => n.id === a.id)) };
}

/** 坏数据丢掉。 */
export function readNotes(raw: unknown): MemoryNote[] {
  if (!Array.isArray(raw)) return [];
  const out: MemoryNote[] = [];
  for (const r of raw) {
    const n = r as Partial<MemoryNote>;
    const text = typeof n?.text === "string" ? n.text.trim().slice(0, NOTE_MAX_CHARS) : "";
    if (typeof n?.id !== "string" || !text) continue;
    out.push({
      id: n.id,
      text,
      source: n.source === "auto" || n.source === "import" ? n.source : "you",
      at: typeof n.at === "number" ? n.at : 0,
      ...(typeof n.fromSession === "string" ? { fromSession: n.fromSession } : {}),
    });
  }
  return out.slice(-MAX_NOTES);
}

/** 带给 AI 的那一段：你写的、带进来的优先，再放自己学的；新的在前；不超过 1500 字。 */
export function memoryMarkdown(notes: ReadonlyArray<MemoryNote>): string {
  if (notes.length === 0) return "";
  const rank = (n: MemoryNote) => (n.source === "auto" ? 1 : 0);
  const sorted = [...notes].sort((a, b) => rank(a) - rank(b) || b.at - a.at);
  const head = "## 关于这位用户（用户确认过的背景和偏好：照着做，不用在回答里提到这一段）";
  const lines: string[] = [];
  let size = head.length;
  for (const n of sorted) {
    const line = `- ${n.text}`;
    if (size + line.length + 1 > MEMORY_PROMPT_CHARS) break;
    lines.push(line);
    size += line.length + 1;
  }
  return [head, ...lines].join("\n");
}

/** 收下以后：从这次的活里挑 0～2 条值得长期记住的、关于用户本人的事。 */
export function learnPrompt(input: {
  readonly asks: ReadonlyArray<string>;
  readonly result: string;
  readonly known: ReadonlyArray<MemoryNote>;
}): string {
  return [
    "下面是用户刚收下的一次任务：他说的话，和最后交给他的结果。",
    "从里面挑出 0～2 条值得以后长期记住的、关于用户本人的事：他在做什么、他的口味和习惯、他明确说过要或不要的东西。",
    "不要记这次任务的具体内容本身，不要猜，不要写隐私（电话、住址、密码、证件号）。",
    "每条一行，以「- 」开头，30 个字以内，用第三人称「他」。没有值得记的就只回答：无",
    "",
    input.known.length > 0 ? `已经记住的（别重复）：\n${input.known.slice(-20).map((n) => `- ${n.text}`).join("\n")}\n` : "",
    "他说的话：",
    ...input.asks.map((a) => `> ${a.slice(0, 600)}`),
    "",
    "交给他的结果（节选）：",
    input.result.slice(0, 1500),
  ].join("\n");
}

/** 带进来：从你贴来的对话、资料里挑出关于你本人的要点，最多 12 条，你过目后才存。 */
export function importPrompt(text: string): string {
  return [
    "下面是用户从别处贴来的东西：可能是和另一个 AI 的对话、那个 AI 记得的关于他的事，或者他的笔记、资料。",
    "挑出关于用户本人的、以后帮他干活时用得上的事实和偏好，最多 12 条：他在做什么项目、做什么工作、喜欢的写法和风格、不喜欢什么、要注意的事。",
    "只写原文里有的，不要编；不要写隐私（电话、住址、密码、证件号、银行卡、钥匙）。",
    "每条一行，以「- 」开头，30 个字以内，用第三人称「他」。一条都没有就只回答：无",
    "",
    "——贴来的东西——",
    text.slice(0, IMPORT_MAX_INPUT),
  ].join("\n");
}

/** 从 AI 的回答里取出一条条要点。 */
export function parseNotes(output: string, max = 12): string[] {
  const out: string[] = [];
  for (const line of output.split(/\r?\n/)) {
    if (!/^\s*(?:[-*•·]|\d+[.、)])\s*\S/.test(line)) continue;
    const text = cleanNote(line);
    if (text && !out.some((o) => sameNote(o, text))) out.push(text);
    if (out.length >= max) break;
  }
  return out;
}

/** 演练模式没有 AI：贴来的东西里本来就是一条条的，就照原样挑出来。 */
export function demoDigest(text: string): string[] {
  const bullets = parseNotes(text);
  if (bullets.length > 0) return bullets;
  return text
    .split(/[。！？\n]/)
    .map((s) => cleanNote(s))
    .filter((s): s is string => Boolean(s))
    .slice(0, 3);
}
