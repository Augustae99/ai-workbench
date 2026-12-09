/**
 * 界面语言（中文 / English）。
 *
 * 界面里的字都用中文写在代码里；切到 English 时，页面上的字按 `shared/i18n-en.ts` 的对照表换掉。
 * 对照表里的「{0}」「{1}」是会变的部分（数字、名字），换的时候原样搬过去，是中文的也再查一次表。
 * 没收进表里的字保持中文，不会坏。
 */
import { EN_PAIRS } from "./i18n-en";
import type { UiLanguage, UiLanguagePref } from "./types";

const HAN = /[㐀-鿿]/;

interface Pattern {
  readonly re: RegExp;
  readonly to: string;
  /** 这些位置放的是用户自己的话（名字、标题），查不到英文也照搬。 */
  readonly free: ReadonlySet<string>;
}

/** 要算一下才能换的：钱、万、亿。 */
const SPECIAL: ReadonlyArray<readonly [RegExp, (m: RegExpExecArray) => string]> = [
  [/^(\d+) 分钱$/, (m) => `¥${(Number(m[1]) / 100).toFixed(2)}`],
  [/^([\d.]+) 万$/, (m) => `${Number((Number(m[1]) * 10).toFixed(1))}k`],
  [/^([\d.]+) 亿$/, (m) => `${Number((Number(m[1]) * 100).toFixed(1))}M`],
];

const exact = new Map<string, string>();
const patterns: Pattern[] = [];

function escapeRe(s: string): string {
  return s.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
}

for (const [zh, en] of EN_PAIRS) {
  if (/\{#?\d\}/.test(zh)) {
    // {0} 什么都行；{#0} 只能是数字（时间、个数），免得把旁边的字也吞进去。
    const re = new RegExp(
      `^${escapeRe(zh)
        .replace(/\\\{#(\d)\\\}/g, "(?<g$1>[\\d.,:]+)")
        .replace(/\\\{(\d)\\\}/g, "(?<g$1>[\\s\\S]+?)")}$`,
    );
    const free = new Set<string>();
    for (const m of zh.matchAll(/\{(\d)\}/g)) {
      const i = m[1]!;
      const at = m.index!;
      const before = zh.slice(Math.max(0, at - 1), at);
      const after = zh.slice(at + 3, at + 4);
      if ((before === "「" && after === "」") || before === "：" || after === "：" || zh === "{0} → {1}") free.add(i);
    }
    patterns.push({ re, to: en, free });
  } else if (!exact.has(zh)) {
    exact.set(zh, en);
  }
}
// 长的模板先试，免得短的抢先吞掉。
patterns.sort((a, b) => b.re.source.length - a.re.source.length);

function translateCore(text: string, depth: number): string | null {
  const hit = exact.get(text);
  if (hit !== undefined) return hit;
  for (const [re, fn] of SPECIAL) {
    const m = re.exec(text);
    if (m) return fn(m);
  }
  if (depth > 3) return null;
  for (const p of patterns) {
    const m = p.re.exec(text);
    if (!m?.groups) continue;
    const parts: Record<string, string> = {};
    let ok = true;
    for (const [key, part] of Object.entries(m.groups)) {
      const i = key.slice(1);
      if (!HAN.test(part)) {
        parts[i] = part;
        continue;
      }
      const t = translateCore(part.trim(), depth + 1);
      if (t !== null) parts[i] = t;
      else if (p.free.has(i)) parts[i] = part;
      else ok = false;
    }
    if (!ok) continue;
    return p.to.replace(/\{(\d)\}/g, (_, i: string) => parts[i] ?? "");
  }
  return null;
}

/** 把一段界面上的字换成英文；没收录就原样返回。前后的空白保留。 */
export function toEnglish(text: string): string {
  if (!HAN.test(text)) return text;
  const lead = /^\s*/.exec(text)![0];
  const tail = /\s*$/.exec(text)![0];
  const core = text.slice(lead.length, text.length - tail.length);
  const out = translateCore(core, 0);
  if (out !== null) return lead + out + tail;
  // 多行的：一行一行换。
  if (core.includes("\n")) return lead + core.split("\n").map((l) => toEnglish(l)).join("\n") + tail;
  // 用「 · 」「：」拼起来的：一段一段换。
  const pieces = core.split(/( · |：)/);
  if (pieces.length > 1) {
    let changed = false;
    const out = pieces.map((p) => {
      if (p === "：") return ": ";
      if (p === " · " || !HAN.test(p)) return p;
      const t = translateCore(p.trim(), 0);
      if (t === null) return p;
      changed = true;
      return t;
    });
    if (changed) return lead + out.join("") + tail;
  }
  return text;
}

export function hasEnglish(text: string): boolean {
  return translateCore(text.trim(), 0) !== null;
}

/** 跟随系统时看系统语言：中文系统用中文，其他一律英文。 */
export function resolveLanguage(pref: UiLanguagePref | undefined, systemLocale: string | undefined): UiLanguage {
  if (pref === "zh" || pref === "en") return pref;
  return (systemLocale ?? "").toLowerCase().startsWith("zh") ? "zh" : "en";
}

/** 界面是英文时，提醒 AI 交给用户的东西用英文写（内部格式和 JSON 不变）。 */
export function withReplyLanguage(system: string, lang: UiLanguage | undefined): string {
  if (lang !== "en") return system;
  return `${system}\n\nLanguage: the user reads English. Write everything meant for the user (answers, documents, questions and their options, summaries, notes, the "试一下" line's content) in English, unless the user clearly writes in another language. Keep any required formats, markers and JSON keys exactly as specified above.`;
}
