import { quotaOutLabel } from "./quota";
import type { AgentRole, ApiProviderId, RunnerKind, WorkbenchConfig } from "./types";

/**
 * 「AI 清单」：把各种接法（命令行 / 官方接口）归成用户认得的几家 AI。
 * 用户可以整家关掉（像 Orca 那样想要啥开啥）；没接上、登录过期的自动标出来，派活时跳过。
 * 纯函数，前后端共用。
 */

export type AiFamilyId =
  | "claude"
  | "deepseek"
  | "gpt"
  | "gemini"
  | "qwen"
  | "glm"
  | "kimi"
  | "minimax"
  | "hunyuan"
  | "grok"
  | "muse"
  | "openrouter"
  | "custom";

export interface AiFamilySpec {
  readonly id: AiFamilyId;
  readonly name: string;
  readonly runners: ReadonlyArray<RunnerKind>;
  /** 接上它要什么：任一满足即算接上。 */
  readonly keys: ReadonlyArray<ApiProviderId>;
  readonly cli?: keyof WorkbenchConfig["cliInstalled"];
}

export const AI_FAMILIES: ReadonlyArray<AiFamilySpec> = [
  { id: "claude", name: "Claude", runners: ["claude-cli", "anthropic-api"], keys: ["anthropic"], cli: "claude" },
  { id: "deepseek", name: "DeepSeek", runners: ["dsh-cli", "deepseek-api"], keys: ["deepseek"] },
  { id: "gpt", name: "GPT / Codex", runners: ["codex-cli", "openai-api"], keys: ["openai"], cli: "codex" },
  { id: "gemini", name: "Gemini", runners: ["gemini-cli", "gemini-api"], keys: ["gemini"], cli: "gemini" },
  { id: "qwen", name: "通义千问", runners: ["qwen-api"], keys: ["qwen"] },
  { id: "glm", name: "智谱 GLM", runners: ["glm-api"], keys: ["glm"] },
  { id: "kimi", name: "Kimi", runners: ["kimi-api"], keys: ["kimi"] },
  { id: "minimax", name: "MiniMax", runners: ["minimax-api"], keys: ["minimax"] },
  { id: "hunyuan", name: "腾讯混元", runners: ["hunyuan-api"], keys: ["hunyuan"] },
  { id: "grok", name: "Grok", runners: ["grok-api"], keys: ["grok"] },
  { id: "muse", name: "Meta Muse", runners: ["muse-api"], keys: ["muse"] },
  { id: "openrouter", name: "OpenRouter", runners: ["openrouter-api"], keys: ["openrouter"] },
  { id: "custom", name: "自定义 / 本地模型", runners: ["custom-api"], keys: ["custom"] },
];

export const AI_FAMILY_BY_ID: Readonly<Record<AiFamilyId, AiFamilySpec>> = Object.fromEntries(
  AI_FAMILIES.map((f) => [f.id, f]),
) as Readonly<Record<AiFamilyId, AiFamilySpec>>;

export function isAiFamilyId(value: unknown): value is AiFamilyId {
  return typeof value === "string" && value in AI_FAMILY_BY_ID;
}

export function familyOf(runner: RunnerKind): AiFamilySpec | null {
  return AI_FAMILIES.find((f) => f.runners.includes(runner)) ?? null;
}

/** 登录过期标记多久后自动失效（重新登录后最晚这么久会恢复；跑成功一次会立刻恢复）。 */
export const AUTH_FAIL_TTL_MS = 6 * 60 * 60 * 1000;

export type AiState = "ready" | "off" | "expired" | "quota" | "missing";

export interface AiStatus {
  readonly state: AiState;
  /** 给人看的短句，例如「登录过期了」。 */
  readonly label: string;
}

type AvailabilityConfig = Pick<
  WorkbenchConfig,
  "apiKeyStatus" | "cliInstalled" | "customEndpoint" | "demoMode"
> & {
  readonly hiddenAis?: ReadonlyArray<string>;
  readonly aiAuthFailedAt?: Readonly<Partial<Record<string, number>>>;
  /** 订阅额度用完的那几家：几点恢复（见 shared/quota.ts）。只影响命令行（订阅）这条接法。 */
  readonly quotaOutUntil?: Readonly<Partial<Record<string, number>>>;
};

function connected(family: AiFamilySpec, runner: RunnerKind | null, config: AvailabilityConfig): boolean {
  const keyOk = (id: ApiProviderId) =>
    id === "custom" ? Boolean(config.customEndpoint.baseUrl) : Boolean(config.apiKeyStatus[id]);
  if (runner) {
    if (runner === "dsh-cli") return config.cliInstalled.dsh && keyOk("deepseek");
    if (runner.endsWith("-cli")) return family.cli ? config.cliInstalled[family.cli] : false;
    return family.keys.some(keyOk);
  }
  if (family.id === "deepseek" && config.cliInstalled.dsh && keyOk("deepseek")) return true;
  return family.keys.some(keyOk) || (family.cli ? config.cliInstalled[family.cli] : false);
}

/** 一家 AI 现在能不能用。runner 给了就按那条接法判断。 */
export function aiStatus(
  family: AiFamilySpec,
  config: AvailabilityConfig,
  runner: RunnerKind | null = null,
  now = Date.now(),
): AiStatus {
  if (config.hiddenAis?.includes(family.id)) return { state: "off", label: "已关掉" };
  if (!connected(family, runner, config)) {
    return { state: "missing", label: family.cli && runner?.endsWith("-cli") ? "没装命令行" : "没接上" };
  }
  const failedAt = config.aiAuthFailedAt?.[family.id];
  if (failedAt && now - failedAt < AUTH_FAIL_TTL_MS) return { state: "expired", label: "登录过期了" };
  const outUntil = config.quotaOutUntil?.[family.id];
  if (outUntil && outUntil > now && (runner === null || runner.endsWith("-cli"))) {
    return { state: "quota", label: quotaOutLabel(outUntil, now) };
  }
  return { state: "ready", label: "能用" };
}

/** 员工现在能不能干活。演练模式不花钱、不连模型，所以永远能用。 */
export function roleStatus(role: AgentRole, config: AvailabilityConfig, now = Date.now()): AiStatus {
  if (config.demoMode || role.runner === "demo") return { state: "ready", label: "能用" };
  const family = familyOf(role.runner);
  if (!family) return { state: "ready", label: "能用" };
  return aiStatus(family, config, role.runner, now);
}

export function roleReady(role: AgentRole, config: AvailabilityConfig, now = Date.now()): boolean {
  return roleStatus(role, config, now).state === "ready";
}

/** 设置里的 AI 清单：接上的排前面，没接上的收进「更多 AI」。 */
export function splitAiFamilies(config: AvailabilityConfig): {
  readonly mine: AiFamilySpec[];
  readonly more: AiFamilySpec[];
} {
  const mine: AiFamilySpec[] = [];
  const more: AiFamilySpec[] = [];
  for (const family of AI_FAMILIES) {
    (connected(family, null, config) ? mine : more).push(family);
  }
  return { mine, more };
}
