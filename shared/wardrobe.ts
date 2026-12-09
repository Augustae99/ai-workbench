/**
 * 装扮盲盒：收下结果攒盲盒，抽出一套装扮换上。
 *
 * - 见面送一个；之后每收下 10 个结果再攒一个（只算收下的，不算派了多少，刷不出来）。
 * - 每次抽都是没抽过的；抽完了就不再攒。
 * - 装扮按「季」往里加：以后每出一季，往 SKINS 末尾加几套、SEASONS 加一行就行，老用户手里的盲盒直接能抽到新的。
 * - 一套装扮是一整套主题（见 Skin）。字对底的对比度都 ≥ 4.5:1（有测试管着）。
 */
import { clearedSessions } from "./quest";
import type { TaskSession } from "./types";

export type SkinTier = "normal" | "rare" | "legend";
export const SKIN_TIER_NAME: Record<SkinTier, string> = { normal: "普通", rare: "稀有", legend: "传说" };

/** 底纹（具体样子在 styles.css 的 [data-skin-pattern]）。 */
export type SkinPattern = "paper" | "petals" | "ink" | "pixel" | "stars" | "neon" | "gold" | "aurora" | "waves" | "sparks" | "grid" | "glow";

/** 品牌套装里住在页面上的吉祥物（画法在 web/LogoArt.tsx，都是二创，不用官方图片）。 */
export type SuitMascot = "deepseek" | "claude" | "openai" | "gemini";

/** 吉祥物在几种时候说的话。 */
export interface MascotLines {
  readonly idle: string;
  readonly typing: string;
  readonly working: string;
  readonly done: string;
  readonly stuck: string;
}

/** 一种明暗下整页的颜色。字（ink、muted）对三种底（bg、side、card）都 ≥ 4.5:1，按钮字对主色也是。 */
export interface SkinPalette {
  readonly bg: string;
  readonly side: string;
  readonly card: string;
  readonly ink: string;
  readonly muted: string;
  readonly accent: string;
  /** 主色按钮上的字。 */
  readonly accentInk: string;
}

/**
 * 一整套主题。换的 8 样东西：
 * ① 整页的底色和底纹 ② 卡片的质感 ③ 标题字体 ④ AI 头像上的小配饰
 * ⑤ 打勾、礼盒、彩纸的样子 ⑥ 音效 ⑦ 首页的开场白 ⑧ 程序坞里的 App 图标
 */
export interface Skin {
  readonly id: string;
  readonly name: string;
  readonly tier: SkinTier;
  readonly season: number;
  /** 一句话，抽到时显示。 */
  readonly line: string;
  readonly light: SkinPalette;
  readonly dark: SkinPalette;
  readonly pattern: SkinPattern;
  /** 卡片质感：纸、像素硬边、发光边、描金、玻璃。 */
  readonly card: "paper" | "pixel" | "glow" | "gild" | "glass" | "soft" | "plain";
  /** 标题字体（正文不动）。 */
  readonly titleFont: string;
  /** 头像右上角的小配饰。 */
  readonly accessory: string;
  /** 打勾的样子：圆点、印章、方块。 */
  readonly check: "dot" | "seal" | "square";
  /** 礼盒的底（CSS 背景）和上面图标的颜色。 */
  readonly gift: { readonly bg: string; readonly fg: string };
  /** 彩纸（拆礼盒、升级时撒的）的颜色和形状。 */
  readonly confetti: { readonly colors: ReadonlyArray<string>; readonly shape: "square" | "petal" | "dot" | "strip" };
  /** 首页的开场白。 */
  readonly greeting: { readonly title: string; readonly sub: string };
  /** 程序坞图标：底色渐变两头、中间的字。 */
  readonly icon: { readonly from: string; readonly to: string; readonly glyph: string; readonly fg: string };
  /** 音色：音高倍数和波形。 */
  readonly pitch: number;
  readonly wave: "triangle" | "sine" | "square";
  /** 品牌套装：页面里住一个会动的吉祥物，接力条里那位 AI 当主角。 */
  readonly mascot?: SuitMascot;
  readonly lines?: MascotLines;
}

export interface Season {
  readonly id: number;
  readonly name: string;
}

export const SEASONS: ReadonlyArray<Season> = [
  { id: 1, name: "第 1 季 · 冬" },
];

const KAI = '"Kaiti SC", "STKaiti", "KaiTi", serif';
const SONG = '"Songti SC", "STSong", "SimSun", serif';
const MONO = '"SF Mono", ui-monospace, Menlo, "PingFang SC", monospace';
const ROUND = '"SF Pro Rounded", ui-rounded, "PingFang SC", system-ui, sans-serif';
const SANS = '-apple-system, BlinkMacSystemFont, "SF Pro Display", "PingFang SC", system-ui, sans-serif';

export const SKINS: ReadonlyArray<Skin> = [
  {
    id: "kraft",
    name: "牛皮纸手账",
    tier: "normal",
    season: 1,
    line: "纸纹卡片、胶带贴角，收下的活盖个章。",
    light: { bg: "#f4ecdc", side: "#ebdfc6", card: "#fffaf0", ink: "#3b2a17", muted: "#6b5233", accent: "#94461a", accentInk: "#ffffff" },
    dark: { bg: "#211a13", side: "#2a2118", card: "#31271c", ink: "#f1e6d2", muted: "#c4ae8d", accent: "#e3a873", accentInk: "#211a13" },
    pattern: "paper",
    card: "paper",
    titleFont: KAI,
    accessory: "✏️",
    check: "seal",
    gift: { bg: "linear-gradient(145deg, #c9a06b, #9c7442)", fg: "#fffaf0" },
    confetti: { colors: ["#c9a06b", "#b3261e", "#6b8f71", "#e8c78a"], shape: "strip" },
    greeting: { title: "今天记点什么？", sub: "说一句，它们帮你写进本子里。" },
    icon: { from: "#e6cfa6", to: "#b88b55", glyph: "记", fg: "#3b2a17" },
    pitch: 0.89,
    wave: "triangle",
  },
  {
    id: "sakura",
    name: "樱花",
    tier: "normal",
    season: 1,
    line: "粉色的一整页，彩纸换成落下的花瓣。",
    light: { bg: "#fff5f7", side: "#fbe8ed", card: "#ffffff", ink: "#3a1f28", muted: "#77505e", accent: "#b42f5b", accentInk: "#ffffff" },
    dark: { bg: "#1f1418", side: "#281a20", card: "#2f2026", ink: "#f9e8ee", muted: "#d0abb8", accent: "#f590b1", accentInk: "#2a1219" },
    pattern: "petals",
    card: "soft",
    titleFont: ROUND,
    accessory: "🌸",
    check: "dot",
    gift: { bg: "linear-gradient(145deg, #ffc1d3, #f17aa0)", fg: "#ffffff" },
    confetti: { colors: ["#ffc1d3", "#f590b1", "#ffe3ec", "#e86a93"], shape: "petal" },
    greeting: { title: "春天来了，交点什么？", sub: "说一句，风会把结果吹到你手上。" },
    icon: { from: "#ffd6e2", to: "#f07ca1", glyph: "🌸", fg: "#ffffff" },
    pitch: 1.12,
    wave: "sine",
  },
  {
    id: "ink",
    name: "水墨",
    tier: "normal",
    season: 1,
    line: "宣纸、墨晕、红印章，留白很多。",
    light: { bg: "#f5f3ee", side: "#ebe7de", card: "#fbfaf6", ink: "#1c1b19", muted: "#5a564e", accent: "#a3261c", accentInk: "#ffffff" },
    dark: { bg: "#141414", side: "#1b1b1a", card: "#222221", ink: "#ece8df", muted: "#aaa499", accent: "#e8685b", accentInk: "#141414" },
    pattern: "ink",
    card: "paper",
    titleFont: SONG,
    accessory: "🖌️",
    check: "seal",
    gift: { bg: "linear-gradient(145deg, #3a3835, #121211)", fg: "#e8685b" },
    confetti: { colors: ["#1c1b19", "#6b6760", "#a3261c", "#c9c4b8"], shape: "dot" },
    greeting: { title: "落笔之前，先说一句。", sub: "你说意思，它们来写字。" },
    icon: { from: "#f5f3ee", to: "#cfc9bc", glyph: "墨", fg: "#1c1b19" },
    pitch: 0.75,
    wave: "sine",
  },
  {
    id: "pixel",
    name: "像素游戏机",
    tier: "rare",
    season: 1,
    line: "8 位掌机开机了：方块边、像素字、过关音。",
    light: { bg: "#c8d5a0", side: "#b7c68c", card: "#dae4b4", ink: "#0f2a0f", muted: "#2d4a24", accent: "#24481a", accentInk: "#e7f0c6" },
    dark: { bg: "#0f1a0f", side: "#132113", card: "#1a2b1a", ink: "#cfe8a8", muted: "#93b87c", accent: "#9bbc0f", accentInk: "#0f1a0f" },
    pattern: "pixel",
    card: "pixel",
    titleFont: MONO,
    accessory: "👾",
    check: "square",
    gift: { bg: "#306230", fg: "#c8d5a0" },
    confetti: { colors: ["#0f380f", "#306230", "#8bac0f", "#9bbc0f"], shape: "square" },
    greeting: { title: "PRESS START", sub: "说一句，开新的一关。" },
    icon: { from: "#9bbc0f", to: "#306230", glyph: "▶", fg: "#0f380f" },
    pitch: 1,
    wave: "square",
  },
  {
    id: "nightflight",
    name: "夜航",
    tier: "rare",
    season: 1,
    line: "满天星星，三位机组人员就位。",
    light: { bg: "#eef2fb", side: "#e1e7f6", card: "#f8faff", ink: "#0f1b3d", muted: "#465274", accent: "#1e40af", accentInk: "#ffffff" },
    dark: { bg: "#0b1430", side: "#0f1a3a", card: "#15224a", ink: "#e0e7ff", muted: "#a7b5e6", accent: "#93c5fd", accentInk: "#0b1430" },
    pattern: "stars",
    card: "glass",
    titleFont: SANS,
    accessory: "✈️",
    check: "dot",
    gift: { bg: "linear-gradient(160deg, #1e3a8a, #0b1430)", fg: "#fde68a" },
    confetti: { colors: ["#fde68a", "#e0e7ff", "#93c5fd", "#ffffff"], shape: "dot" },
    greeting: { title: "今晚飞哪？", sub: "说一句，机组人员就位。" },
    icon: { from: "#1e3a8a", to: "#0b1430", glyph: "✈", fg: "#fde68a" },
    pitch: 1.19,
    wave: "sine",
  },
  {
    id: "neon",
    name: "霓虹",
    tier: "rare",
    season: 1,
    line: "深夜街角的招牌，卡片边会发光。",
    light: { bg: "#f7f5ff", side: "#eeeafd", card: "#ffffff", ink: "#1a1033", muted: "#544876", accent: "#ad1078", accentInk: "#ffffff" },
    dark: { bg: "#0d0b14", side: "#13101d", card: "#1a1626", ink: "#f3eaff", muted: "#b6a9d8", accent: "#ff5fc8", accentInk: "#0d0b14" },
    pattern: "neon",
    card: "glow",
    titleFont: SANS,
    accessory: "⚡",
    check: "dot",
    gift: { bg: "linear-gradient(145deg, #ff5fc8, #5b2cff)", fg: "#ffffff" },
    confetti: { colors: ["#ff5fc8", "#22d3ee", "#a78bfa", "#fde047"], shape: "strip" },
    greeting: { title: "夜还长，派点活？", sub: "说一句，灯一直亮着。" },
    icon: { from: "#2a0f3d", to: "#0d0b14", glyph: "⚡", fg: "#ff5fc8" },
    pitch: 1.26,
    wave: "square",
  },
  {
    id: "goldleaf",
    name: "金箔",
    tier: "legend",
    season: 1,
    line: "整个工作台镀了一层金。",
    light: { bg: "#fbf7ec", side: "#f3ead2", card: "#fffdf6", ink: "#2b2210", muted: "#665630", accent: "#7f6110", accentInk: "#ffffff" },
    dark: { bg: "#15120b", side: "#1c1810", card: "#241e13", ink: "#f6ecd0", muted: "#cbb98b", accent: "#f2c94c", accentInk: "#15120b" },
    pattern: "gold",
    card: "gild",
    titleFont: SONG,
    accessory: "✨",
    check: "dot",
    gift: { bg: "linear-gradient(135deg, #b8860b, #f2c94c 45%, #fff3c4 55%, #b8860b)", fg: "#3b2a00" },
    confetti: { colors: ["#f2c94c", "#d4a017", "#fff3c4", "#b8860b"], shape: "strip" },
    greeting: { title: "今天，值得镀金。", sub: "说一句，交出来的都发着光。" },
    icon: { from: "#f7dc7a", to: "#a8790c", glyph: "金", fg: "#3b2a00" },
    pitch: 1.33,
    wave: "triangle",
  },
  {
    id: "aurora",
    name: "极光",
    tier: "legend",
    season: 1,
    line: "天边一直在慢慢流动，很少有人见过。",
    light: { bg: "#f1fbf9", side: "#e3f4f1", card: "#ffffff", ink: "#0d2a2a", muted: "#3d6161", accent: "#0f766e", accentInk: "#ffffff" },
    dark: { bg: "#071417", side: "#0a1c20", card: "#0f252a", ink: "#dcfaf5", muted: "#95cbc3", accent: "#5eead4", accentInk: "#071417" },
    pattern: "aurora",
    card: "glass",
    titleFont: SANS,
    accessory: "❄️",
    check: "dot",
    gift: { bg: "linear-gradient(135deg, #22d3ee, #8b5cf6 50%, #34d399)", fg: "#ffffff" },
    confetti: { colors: ["#34d399", "#22d3ee", "#8b5cf6", "#a7f3d0"], shape: "petal" },
    greeting: { title: "抬头看，有极光。", sub: "说一句，剩下的交给它们。" },
    icon: { from: "#34d399", to: "#5b21b6", glyph: "✦", fg: "#ffffff" },
    pitch: 1.5,
    wave: "sine",
  },
];

export const SKIN_BY_ID: ReadonlyMap<string, Skin> = new Map(SKINS.map((s) => [s.id, s]));

/** 每收下几个结果攒一个盲盒。 */
export const TASKS_PER_BOX = 10;
/** 见面礼。 */
export const STARTER_BOXES = 1;

const TIER_WEIGHT: Record<SkinTier, number> = { normal: 70, rare: 25, legend: 5 };

export interface Wardrobe {
  /** 抽到过的（按抽的顺序）。 */
  readonly owned: ReadonlyArray<{ readonly id: string; readonly at: number }>;
  /** 现在穿着的；没有就是默认样子。 */
  readonly wearing?: string;
  /** 见过的最多收下数：删掉老任务不会把攒到的盲盒收回去。 */
  readonly clearedHigh?: number;
}

export const EMPTY_WARDROBE: Wardrobe = { owned: [] };

/** 坏数据丢掉；不认识的装扮（比如以后的版本退回来）不显示也不算。 */
export function readWardrobe(raw: unknown): Wardrobe {
  const v = (raw ?? {}) as Partial<Wardrobe>;
  const seen = new Set<string>();
  const owned: Array<{ id: string; at: number }> = [];
  for (const o of Array.isArray(v.owned) ? v.owned : []) {
    const id = typeof o?.id === "string" ? o.id : "";
    if (!SKIN_BY_ID.has(id) || seen.has(id)) continue;
    seen.add(id);
    owned.push({ id, at: typeof o.at === "number" ? o.at : 0 });
  }
  const wearing = typeof v.wearing === "string" && seen.has(v.wearing) ? v.wearing : undefined;
  const clearedHigh = typeof v.clearedHigh === "number" && v.clearedHigh > 0 ? Math.floor(v.clearedHigh) : 0;
  return { owned, ...(wearing ? { wearing } : {}), ...(clearedHigh ? { clearedHigh } : {}) };
}

export interface BoxStatus {
  /** 现在能抽几个。 */
  readonly boxes: number;
  /** 再收下几个攒下一个；全抽完了是 null。 */
  readonly toNext: number | null;
  /** 往下一个攒到哪了（0～1）。 */
  readonly progress: number;
  readonly cleared: number;
  readonly left: number;
}

export function boxStatus(sessions: ReadonlyArray<TaskSession>, w: Wardrobe): BoxStatus {
  const cleared = Math.max(clearedSessions(sessions).length, w.clearedHigh ?? 0);
  const left = SKINS.length - w.owned.length;
  const earned = STARTER_BOXES + Math.floor(cleared / TASKS_PER_BOX);
  const boxes = Math.max(0, Math.min(left, earned - w.owned.length));
  const into = cleared % TASKS_PER_BOX;
  return {
    boxes,
    toNext: left - boxes > 0 ? TASKS_PER_BOX - into : null,
    progress: into / TASKS_PER_BOX,
    cleared,
    left,
  };
}

/** 抽一套：先按 普通 70 / 稀有 25 / 传说 5 抽档次，再在这一档没抽过的里随便挑；这一档抽完了就在剩下的里挑。 */
export function drawSkin(w: Wardrobe, rand: () => number = Math.random): Skin | null {
  const have = new Set(w.owned.map((o) => o.id));
  const left = SKINS.filter((s) => !have.has(s.id));
  if (left.length === 0) return null;
  const tiers = (Object.keys(TIER_WEIGHT) as SkinTier[]).filter((t) => left.some((s) => s.tier === t));
  const total = tiers.reduce((n, t) => n + TIER_WEIGHT[t], 0);
  let roll = rand() * total;
  let tier = tiers[tiers.length - 1]!;
  for (const t of tiers) {
    if (roll < TIER_WEIGHT[t]) {
      tier = t;
      break;
    }
    roll -= TIER_WEIGHT[t];
  }
  const pool = left.filter((s) => s.tier === tier);
  return pool[Math.min(pool.length - 1, Math.floor(rand() * pool.length))]!;
}

/** 抽完记下来，顺手穿上。 */
export function addSkin(w: Wardrobe, skin: Skin, cleared: number, now = Date.now()): Wardrobe {
  return {
    ...w,
    owned: [...w.owned, { id: skin.id, at: now }],
    wearing: skin.id,
    clearedHigh: Math.max(w.clearedHigh ?? 0, cleared),
  };
}

/** 收集册：按季排，每季里按 普通→稀有→传说。 */
export function albumOf(w: Wardrobe): ReadonlyArray<{ readonly season: Season; readonly skins: ReadonlyArray<{ readonly skin: Skin; readonly owned: boolean }> }> {
  const have = new Set(w.owned.map((o) => o.id));
  const order: SkinTier[] = ["normal", "rare", "legend"];
  return [...SEASONS].reverse().map((season) => ({
    season,
    skins: SKINS.filter((s) => s.season === season.id)
      .sort((a, b) => order.indexOf(a.tier) - order.indexOf(b.tier))
      .map((skin) => ({ skin, owned: have.has(skin.id) })),
  }));
}

/** 这个版本新加、你还没看过的装扮（出新一季时在收集册上标「新到」）。 */
export function newSkins(knownIds: ReadonlyArray<string>): ReadonlyArray<Skin> {
  if (knownIds.length === 0) return [];
  const known = new Set(knownIds);
  return SKINS.filter((s) => !known.has(s.id));
}

/** 侧边栏那一小句。 */
export function boxLine(st: BoxStatus): string | null {
  return st.boxes > 0 ? `${st.boxes} 个盲盒` : null;
}
