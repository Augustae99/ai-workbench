import type {
  AppearancePreset,
  AppearanceSettings,
  FontChoice,
  ThemeMode,
  ThemePalette,
} from "../shared/types";
import type { Skin } from "../shared/wardrobe";

export const DEFAULT_APPEARANCE: AppearanceSettings = {
  theme: "system",
  density: "compact",
  contrast: 45,
  font: "system",
  fontSize: 15,
  preset: "paper",
  light: {
    background: "#ffffff",
    foreground: "#1d1d1f",
    accent: "#1d1d1f",
  },
  dark: {
    background: "#1c1c1e",
    foreground: "#f5f5f7",
    accent: "#f5f5f7",
  },
};

export interface PresetDefinition {
  readonly id: Exclude<AppearancePreset, "custom">;
  readonly label: string;
  readonly light: ThemePalette;
  readonly dark: ThemePalette;
}

export const APPEARANCE_PRESETS: ReadonlyArray<PresetDefinition> = [
  {
    // 学 Ian（iandaily.xyz）的克制：只用黑白灰，颜色留给内容。
    id: "paper",
    label: "纸面黑白",
    light: { background: "#ffffff", foreground: "#1d1d1f", accent: "#1d1d1f" },
    dark: { background: "#1c1c1e", foreground: "#f5f5f7", accent: "#f5f5f7" },
  },
  {
    id: "apple",
    label: "苹果极简",
    light: { background: "#ffffff", foreground: "#1d1d1f", accent: "#0071e3" },
    dark: { background: "#1c1c1e", foreground: "#f5f5f7", accent: "#0a84ff" },
  },
  {
    id: "gemini",
    label: "Gemini 星空蓝",
    light: { background: "#f8fafd", foreground: "#1f1f1f", accent: "#1a73e8" },
    dark: { background: "#131314", foreground: "#e3e3e3", accent: "#8ab4f8" },
  },
  {
    id: "claude",
    label: "暖陶米",
    light: { background: "#faf9f5", foreground: "#1f1e1b", accent: "#c96442" },
    dark: { background: "#1c1b18", foreground: "#eeeae2", accent: "#d97757" },
  },
  {
    id: "mint",
    label: "森系青",
    light: { background: "#f6fbf9", foreground: "#14221d", accent: "#0f9d76" },
    dark: { background: "#111917", foreground: "#e7f3ef", accent: "#34d399" },
  },
  {
    id: "midnight",
    label: "纯黑深邃",
    light: { background: "#ffffff", foreground: "#111111", accent: "#007aff" },
    dark: { background: "#000000", foreground: "#f5f5f7", accent: "#0a84ff" },
  },
];

export const FONT_OPTIONS: ReadonlyArray<{
  readonly id: FontChoice;
  readonly label: string;
  readonly stack: string;
}> = [
  {
    id: "system",
    label: "系统默认",
    stack: '-apple-system, BlinkMacSystemFont, "SF Pro Text", "PingFang SC", system-ui, sans-serif',
  },
  {
    id: "pingfang",
    label: "苹方 · 圆润",
    stack: '"PingFang SC", "Hiragino Sans GB", "SF Pro Rounded", sans-serif',
  },
  {
    id: "serif",
    label: "衬线 · 阅读",
    stack: '"New York", "Songti SC", "Noto Serif SC", Georgia, serif',
  },
  {
    id: "mono",
    label: "等宽 · 极客",
    stack: '"SF Mono", ui-monospace, Menlo, Consolas, monospace',
  },
];

const STORAGE_KEY = "wb_appearance_v1";

function parseHex(hex: string): [number, number, number] {
  const clean = hex.trim().replace(/^#/, "");
  const full =
    clean.length === 3
      ? clean
          .split("")
          .map((c) => c + c)
          .join("")
      : clean.padEnd(6, "0").slice(0, 6);
  const num = Number.parseInt(full, 16);
  if (Number.isNaN(num)) return [24, 24, 27];
  return [(num >> 16) & 255, (num >> 8) & 255, num & 255];
}

function toHex(r: number, g: number, b: number): string {
  const clamp = (v: number) => Math.max(0, Math.min(255, Math.round(v))).toString(16).padStart(2, "0");
  return `#${clamp(r)}${clamp(g)}${clamp(b)}`;
}

function mixHex(a: string, b: string, ratio: number): string {
  const [ar, ag, ab] = parseHex(a);
  const [br, bg, bb] = parseHex(b);
  return toHex(ar + (br - ar) * ratio, ag + (bg - ag) * ratio, ab + (bb - ab) * ratio);
}

function rgbaOf(hex: string, alpha: number): string {
  const [r, g, b] = parseHex(hex);
  return `rgb(${r} ${g} ${b} / ${alpha.toFixed(3)})`;
}

function luminance(hex: string): number {
  const [r, g, b] = parseHex(hex).map((v) => {
    const s = v / 255;
    return s <= 0.03928 ? s / 12.92 : ((s + 0.055) / 1.055) ** 2.4;
  });
  return 0.2126 * (r ?? 0) + 0.7152 * (g ?? 0) + 0.0722 * (b ?? 0);
}

export function resolveEffectiveMode(mode: ThemeMode): "light" | "dark" {
  if (mode === "light" || mode === "dark") return mode;
  if (typeof window !== "undefined" && window.matchMedia?.("(prefers-color-scheme: dark)").matches) {
    return "dark";
  }
  return "light";
}

/** 盲盒抽到、正穿着的整套主题：底色、字色、主色都换成主题自己的（对比度在 wardrobe.test.ts 里管着）。 */
let activeSkin: Skin | null = null;

function contrast(a: string, b: string): number {
  const [x, y] = [luminance(a), luminance(b)].sort((m, n) => n - m);
  return ((x ?? 0) + 0.05) / ((y ?? 0) + 0.05);
}

/** 状态色（完成绿、等你橙、出错红）放在主题的底上不够清楚时，往字色那边压一压，直到 ≥ 4.5:1。 */
function readableOn(color: string, bgs: ReadonlyArray<string>, ink: string): string {
  let c = color;
  for (let i = 0; i < 10 && bgs.some((bg) => contrast(c, bg) < 4.5); i += 1) c = mixHex(c, ink, 0.15);
  return c;
}

function applySkinPalette(root: HTMLElement, skin: Skin, effective: "light" | "dark") {
  const p = effective === "dark" ? skin.dark : skin.light;
  const bgs = [p.bg, p.side, p.card];
  root.style.setProperty("--color-canvas", p.bg);
  root.style.setProperty("--color-side", p.side);
  root.style.setProperty("--color-elevated", p.card);
  root.style.setProperty("--color-ink", p.ink);
  root.style.setProperty("--color-muted", p.muted);
  root.style.setProperty("--color-line", rgbaOf(p.ink, 0.13));
  root.style.setProperty("--color-fill", rgbaOf(p.ink, 0.06));
  root.style.setProperty("--color-accent", p.accent);
  root.style.setProperty("--color-accent-ink", p.accentInk);
  root.style.setProperty("--color-ok", readableOn(effective === "dark" ? "#30d158" : "#1a7f37", bgs, p.ink));
  root.style.setProperty("--color-warn", readableOn(effective === "dark" ? "#ffb340" : "#b25000", bgs, p.ink));
  root.style.setProperty("--color-danger", readableOn(effective === "dark" ? "#ff6961" : "#c4261d", bgs, p.ink));
  root.style.setProperty("--wb-title-font", skin.titleFont);
  root.style.setProperty("--wb-gift-bg", skin.gift.bg);
  root.style.setProperty("--wb-gift-fg", skin.gift.fg);
  skin.confetti.colors.forEach((c, i) => root.style.setProperty(`--wb-c${i + 1}`, c));
  root.style.setProperty("--wb-accessory", JSON.stringify(skin.accessory));
}

export function setActiveSkin(skin: Skin | null) {
  activeSkin = skin;
  if (typeof document === "undefined") return;
  const root = document.documentElement;
  if (skin) {
    root.dataset.skin = skin.id;
    root.dataset.skinPattern = skin.pattern;
    root.dataset.skinCard = skin.card;
    root.dataset.skinCheck = skin.check;
    root.dataset.skinConfetti = skin.confetti.shape;
    root.dataset.skinTier = skin.tier;
    if (skin.mascot) root.dataset.skinHero = skin.mascot;
    else delete root.dataset.skinHero;
  } else {
    for (const k of ["skin", "skinPattern", "skinCard", "skinCheck", "skinConfetti", "skinTier", "skinHero"]) delete root.dataset[k];
    for (const v of ["--wb-title-font", "--wb-gift-bg", "--wb-gift-fg", "--wb-c1", "--wb-c2", "--wb-c3", "--wb-c4", "--wb-accessory"]) root.style.removeProperty(v);
  }
}

export function applyAppearanceToDom(settings: AppearanceSettings) {
  if (typeof document === "undefined") return;
  const root = document.documentElement;
  const effective = resolveEffectiveMode(settings.theme);
  const palette = effective === "dark" ? settings.dark : settings.light;
  const contrastFactor = Math.max(0, Math.min(100, settings.contrast)) / 100;

  root.style.colorScheme = effective;
  const fontSpec = FONT_OPTIONS.find((f) => f.id === settings.font) ?? FONT_OPTIONS[0]!;
  root.style.setProperty("--font-sans", fontSpec.stack);
  root.style.setProperty("--wb-font-size", `${settings.fontSize}px`);
  root.style.fontSize = `${settings.fontSize}px`;

  const sideRatio = 0.025 + contrastFactor * 0.05;
  // 0.62 起步：任何对比度档位下，灰色小字对背景都 ≥ 4.5:1。
  const mutedRatio = 0.62 + contrastFactor * 0.2;
  const lineAlpha = 0.06 + contrastFactor * 0.14;
  const fillAlpha = 0.035 + contrastFactor * 0.06;

  root.style.setProperty("--color-canvas", palette.background);
  root.style.setProperty("--color-side", mixHex(palette.background, palette.foreground, sideRatio));
  root.style.setProperty(
    "--color-elevated",
    effective === "dark" ? mixHex(palette.background, palette.foreground, 0.07) : palette.background,
  );
  root.style.setProperty("--color-ink", palette.foreground);
  root.style.setProperty("--color-muted", mixHex(palette.background, palette.foreground, mutedRatio));
  root.style.setProperty("--color-line", rgbaOf(palette.foreground, lineAlpha));
  root.style.setProperty("--color-fill", rgbaOf(palette.foreground, fillAlpha));
  root.style.setProperty("--color-accent", palette.accent);
  root.style.setProperty("--color-accent-ink", luminance(palette.accent) > 0.45 ? "#111827" : "#ffffff");
  root.style.setProperty("--color-ok", effective === "dark" ? "#30d158" : "#1a7f37");
  root.style.setProperty("--color-warn", effective === "dark" ? "#ffb340" : "#b25000");
  root.style.setProperty("--color-danger", effective === "dark" ? "#ff6961" : "#c4261d");
  // 穿着整套主题：颜色整页换成主题的（字号、字体选择照旧）。
  if (activeSkin) applySkinPalette(root, activeSkin, effective);
}

export function loadCachedAppearance(): AppearanceSettings | null {
  try {
    const raw = localStorage.getItem(STORAGE_KEY);
    return raw ? (JSON.parse(raw) as AppearanceSettings) : null;
  } catch {
    return null;
  }
}

export function saveCachedAppearance(settings: AppearanceSettings) {
  try {
    localStorage.setItem(STORAGE_KEY, JSON.stringify(settings));
  } catch {
    // Ignore storage failures.
  }
}
