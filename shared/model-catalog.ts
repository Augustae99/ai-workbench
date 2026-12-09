import type { RunnerKind } from "./types";

/**
 * 每家能选的模型清单（给员工选模型用）。
 * - 「最新」默认摊开，「更早的版本」收起来，列全但不乱；
 * - 型号只收官方文档 / OpenRouter 公开列表里核实过的（2026-12-07 核对），不编；
 * - 没收录的（国内几家型号变得快）照旧填 Key 后点「拉取」看实时列表，也能自己填。
 * 纯数据 + 纯函数，前后端共用，带测试。
 */

export interface ModelChoice {
  readonly id: string;
  /** 给人看的名字，例如「Opus 5.5」。 */
  readonly label: string;
  /** 一句话：适合干什么。 */
  readonly note?: string;
}

export interface ModelMenu {
  readonly latest: ReadonlyArray<ModelChoice>;
  readonly older: ReadonlyArray<ModelChoice>;
}

export const CATALOG_CHECKED_AT = "2026-12-07";

const CLAUDE_LATEST: ReadonlyArray<ModelChoice> = [
  { id: "claude-opus-5-5", label: "Opus 5.5", note: "日常主力：写代码、改界面、文笔都好" },
  { id: "claude-sonnet-5-5", label: "Sonnet 5.5", note: "更快更省，日常小活够用" },
  { id: "claude-haiku-5-5", label: "Haiku 5.5", note: "最快最便宜，简单的活" },
  { id: "claude-fable-5-2", label: "Fable 5.2", note: "最强，留给最难最长的活，比较贵" },
];

const CLAUDE_OLDER: ReadonlyArray<ModelChoice> = [
  { id: "claude-fable-5-1", label: "Fable 5.1" },
  { id: "claude-fable-5", label: "Fable 5" },
  { id: "claude-opus-5", label: "Opus 5" },
  { id: "claude-opus-4-8", label: "Opus 4.8" },
  { id: "claude-opus-4-7", label: "Opus 4.7" },
  { id: "claude-opus-4-6", label: "Opus 4.6" },
  { id: "claude-sonnet-5", label: "Sonnet 5" },
  { id: "claude-sonnet-4-6", label: "Sonnet 4.6" },
  { id: "claude-haiku-4-5", label: "Haiku 4.5" },
];

/** Claude Code 自带的别名：跟着 Claude Code 更新自动换成最新版。老员工的「opus」「default」继续认得。 */
const CLAUDE_CLI_ALIASES: ReadonlyArray<ModelChoice> = [
  { id: "default", label: "跟着 Claude Code 默认", note: "Claude Code 自己选" },
  { id: "opus", label: "Opus（总用最新）" },
  { id: "sonnet", label: "Sonnet（总用最新）" },
  { id: "haiku", label: "Haiku（总用最新）" },
];

const GPT_LATEST: ReadonlyArray<ModelChoice> = [
  { id: "gpt-6.2-astra", label: "GPT-6.2 Astra", note: "旗舰：复杂推理、写代码" },
  { id: "gpt-6.2-sol", label: "GPT-6.2 Sol", note: "又好又省的日常款" },
  { id: "gpt-6.1-terra", label: "GPT-6.1 Terra", note: "量大便宜" },
  { id: "gpt-6-luna", label: "GPT-6 Luna", note: "最快最便宜" },
];

const GPT_OLDER: ReadonlyArray<ModelChoice> = [
  { id: "gpt-5.6-sol", label: "GPT-5.6 Sol" },
  { id: "gpt-5.6-terra", label: "GPT-5.6 Terra" },
  { id: "gpt-5.6-luna", label: "GPT-5.6 Luna" },
  { id: "gpt-5.3-codex", label: "GPT-5.3 Codex", note: "2027-04-01 停用" },
  { id: "gpt-5.1", label: "GPT-5.1", note: "2027-04-01 停用" },
];

const GEMINI_LATEST: ReadonlyArray<ModelChoice> = [
  { id: "gemini-4-carbon", label: "Gemini 4 Carbon", note: "旗舰：长文档、看图看视频" },
  { id: "gemini-4-hydrogen", label: "Gemini 4 Hydrogen", note: "日常写代码、跑流程" },
  { id: "gemini-4-neon", label: "Gemini 4 Neon", note: "回得快" },
  { id: "gemini-3.8-flash", label: "Gemini 3.8 Flash", note: "便宜稳定" },
];

const GEMINI_OLDER: ReadonlyArray<ModelChoice> = [
  { id: "gemini-3.6-flash", label: "Gemini 3.6 Flash" },
  { id: "gemini-3.5-flash-lite", label: "Gemini 3.5 Flash-Lite" },
  { id: "gemini-3.1-flash-lite", label: "Gemini 3.1 Flash-Lite" },
  { id: "gemini-3.1-pro-preview", label: "Gemini 3.1 Pro（预览）" },
  { id: "gemini-2.5-flash-lite", label: "Gemini 2.5 Flash-Lite" },
];

const GROK_LATEST: ReadonlyArray<ModelChoice> = [
  { id: "grok-4.7", label: "Grok 4.7", note: "旗舰，能看推特上的实时讨论" },
  { id: "grok-4.6", label: "Grok 4.6", note: "长任务、写代码" },
];

const GROK_OLDER: ReadonlyArray<ModelChoice> = [
  { id: "grok-4.5", label: "Grok 4.5" },
  { id: "grok-4.3", label: "Grok 4.3" },
  { id: "grok-4.20-0309-reasoning", label: "Grok 4.20（会思考）" },
  { id: "grok-4.20-0309-non-reasoning", label: "Grok 4.20（不思考）" },
];

const DEEPSEEK_LATEST: ReadonlyArray<ModelChoice> = [
  { id: "deepseek-flash", label: "DeepSeek Flash", note: "便宜量大，默认先用它" },
  { id: "deepseek-v4-pro", label: "DeepSeek V4 Pro", note: "写正文、多步推理时升级用" },
];

const DEEPSEEK_OLDER: ReadonlyArray<ModelChoice> = [
  { id: "deepseek-v4-flash", label: "DeepSeek V4 Flash（已自动转到 V4.1 Flash）" },
];

const OPENROUTER_LATEST: ReadonlyArray<ModelChoice> = [
  { id: "anthropic/claude-opus-5.5", label: "Claude Opus 5.5" },
  { id: "openai/gpt-6.2-astra", label: "GPT-6.2 Astra" },
  { id: "google/gemini-4-carbon", label: "Gemini 4 Carbon" },
  { id: "x-ai/grok-4.7", label: "Grok 4.7" },
  { id: "deepseek/deepseek-v4-pro", label: "DeepSeek V4 Pro" },
  { id: "moonshotai/kimi-k3", label: "Kimi K3" },
  { id: "qwen/qwen3.8-flash", label: "千问 3.8 Flash" },
  { id: "z-ai/glm-5.4", label: "智谱 GLM-5.4" },
  { id: "minimax/minimax-m4", label: "MiniMax M4" },
];

const OPENROUTER_OLDER: ReadonlyArray<ModelChoice> = [
  { id: "anthropic/claude-sonnet-5.5", label: "Claude Sonnet 5.5" },
  { id: "anthropic/claude-haiku-5.5", label: "Claude Haiku 5.5" },
  { id: "anthropic/claude-fable-5.2", label: "Claude Fable 5.2" },
  { id: "anthropic/claude-opus-5", label: "Claude Opus 5" },
  { id: "anthropic/claude-sonnet-5", label: "Claude Sonnet 5" },
  { id: "anthropic/claude-opus-4.8", label: "Claude Opus 4.8" },
  { id: "openai/gpt-6.2-sol", label: "GPT-6.2 Sol" },
  { id: "openai/gpt-6.1-terra", label: "GPT-6.1 Terra" },
  { id: "google/gemini-4-hydrogen", label: "Gemini 4 Hydrogen" },
  { id: "google/gemini-3.8-flash", label: "Gemini 3.8 Flash" },
  { id: "x-ai/grok-4.6", label: "Grok 4.6" },
  { id: "moonshotai/kimi-k3.1-pro", label: "Kimi K3.1 Pro" },
  { id: "qwen/qwen3.7-max", label: "千问 3.7 Max" },
];

const MENUS: Partial<Record<RunnerKind, ModelMenu>> = {
  "claude-cli": { latest: CLAUDE_LATEST, older: [...CLAUDE_OLDER, ...CLAUDE_CLI_ALIASES] },
  "anthropic-api": { latest: CLAUDE_LATEST, older: CLAUDE_OLDER },
  "codex-cli": { latest: GPT_LATEST, older: [...GPT_OLDER, { id: "default", label: "跟着 Codex 默认" }] },
  "openai-api": { latest: GPT_LATEST, older: GPT_OLDER },
  "gemini-cli": { latest: GEMINI_LATEST, older: [...GEMINI_OLDER, { id: "default", label: "跟着 Gemini CLI 默认" }] },
  "gemini-api": { latest: GEMINI_LATEST, older: GEMINI_OLDER },
  "grok-api": { latest: GROK_LATEST, older: GROK_OLDER },
  "deepseek-api": { latest: DEEPSEEK_LATEST, older: DEEPSEEK_OLDER },
  "dsh-cli": { latest: DEEPSEEK_LATEST, older: [{ id: "default", label: "跟着 DSH 默认" }] },
  "openrouter-api": { latest: OPENROUTER_LATEST, older: OPENROUTER_OLDER },
};

/** 这个工具/接口能选的模型；没收录的返回 null（界面上让人拉取或自己填）。 */
export function modelMenu(runner: RunnerKind): ModelMenu | null {
  return MENUS[runner] ?? null;
}

/** 把「拉取」到的实时列表并进来：清单里有的保持原位，清单外的放进「更早的版本」末尾（去重）。 */
export function mergeFetched(menu: ModelMenu | null, fetched: ReadonlyArray<string>): ModelMenu {
  const base = menu ?? { latest: [], older: [] };
  const known = new Set([...base.latest, ...base.older].map((m) => m.id));
  const extra = fetched
    .filter((id) => id && !known.has(id) && !(id.startsWith("default") && known.has("default")))
    .filter((id, i, all) => all.indexOf(id) === i)
    .map((id) => ({ id, label: id }));
  if (!menu) return { latest: extra, older: [] };
  return { latest: base.latest, older: [...base.older, ...extra] };
}

/** 老数据里的「default（使用 Claude Code 默认主力）」这类写法，统一认成 default。 */
export function normalizeModelId(model: string | undefined): string {
  const m = (model ?? "").trim();
  return m.startsWith("default") ? "default" : m;
}

/** 给人看的模型名：清单里有就用好记的名字，没有就原样。 */
export function modelLabel(runner: RunnerKind, model: string | undefined): string {
  const id = normalizeModelId(model);
  const menu = modelMenu(runner);
  const hit = menu ? [...menu.latest, ...menu.older].find((m) => m.id === id) : undefined;
  return hit?.label ?? (id || "未选");
}

/** 选中的模型在「更早的版本」里吗（是的话界面要自动展开，免得看不到选了谁）。 */
export function isOlderChoice(menu: ModelMenu, model: string | undefined): boolean {
  const id = normalizeModelId(model);
  return !menu.latest.some((m) => m.id === id) && menu.older.some((m) => m.id === id);
}
