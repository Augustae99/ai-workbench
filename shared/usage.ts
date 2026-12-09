import type { RunnerKind, UsageLedgerEntry } from "./types";

/** 用量按“哪一家 AI”汇总；侧边栏和设置页都用这一套。 */
export type ProviderKey =
  | "claude"
  | "deepseek"
  | "gemini"
  | "openai"
  | "qwen"
  | "kimi"
  | "glm"
  | "minimax"
  | "hunyuan"
  | "grok"
  | "muse"
  | "openrouter"
  | "custom"
  | "demo";

export const PROVIDER_LABEL: Record<ProviderKey, string> = {
  claude: "Claude",
  deepseek: "DeepSeek",
  gemini: "Gemini",
  openai: "OpenAI",
  qwen: "通义千问",
  kimi: "Kimi",
  glm: "智谱 GLM",
  minimax: "MiniMax",
  hunyuan: "混元",
  grok: "Grok",
  muse: "Muse",
  openrouter: "OpenRouter",
  custom: "自定义接口",
  demo: "演练",
};

const RUNNER_PROVIDER: Record<RunnerKind, ProviderKey> = {
  demo: "demo",
  "claude-cli": "claude",
  "anthropic-api": "claude",
  "gemini-cli": "gemini",
  "gemini-api": "gemini",
  "codex-cli": "openai",
  "openai-api": "openai",
  "dsh-cli": "deepseek",
  "deepseek-api": "deepseek",
  "qwen-api": "qwen",
  "glm-api": "glm",
  "kimi-api": "kimi",
  "minimax-api": "minimax",
  "hunyuan-api": "hunyuan",
  "grok-api": "grok",
  "muse-api": "muse",
  "openrouter-api": "openrouter",
  "custom-api": "custom",
};

export function providerForRunner(runner: RunnerKind | undefined): ProviderKey {
  return (runner && RUNNER_PROVIDER[runner]) || "custom";
}

/** 从模型名认出是哪家（OpenRouter 的 openai/gpt-5、Ollama 的 qwen3:32b 这类）。认不出返回 null。 */
export function providerForModel(model: string): ProviderKey | null {
  const m = model.toLowerCase();
  if (/claude|anthropic/.test(m)) return "claude";
  if (/deepseek/.test(m)) return "deepseek";
  if (/gemini|google\//.test(m)) return "gemini";
  if (/gpt|openai|codex|\bo[1-9]/.test(m)) return "openai";
  if (/qwen|qwq|alibaba/.test(m)) return "qwen";
  if (/glm|zhipu|z-ai/.test(m)) return "glm";
  if (/kimi|moonshot/.test(m)) return "kimi";
  if (/minimax/.test(m)) return "minimax";
  if (/hunyuan|tencent/.test(m)) return "hunyuan";
  if (/grok|x-ai|xai/.test(m)) return "grok";
  if (/llama|muse|meta-/.test(m)) return "muse";
  return null;
}

/** 员工头像用哪家的 logo：一个 Key 接多家（OpenRouter）或本地模型时，按模型认；否则按接法。 */
export function providerForRole(role: { readonly runner: RunnerKind; readonly model?: string }): ProviderKey {
  const byRunner = providerForRunner(role.runner);
  if ((byRunner === "openrouter" || byRunner === "custom") && role.model) {
    return providerForModel(role.model) ?? byRunner;
  }
  return byRunner;
}

export interface UsageBucket {
  readonly calls: number;
  readonly inputTokens: number;
  readonly outputTokens: number;
  /** 真正从 API 余额里扣的钱。 */
  readonly paidCny: number;
  /** 订阅（Claude CLI 等）跑的活，按同款 API 价折算的价值。 */
  readonly subValueCny: number;
}

export interface ProviderUsage {
  readonly provider: ProviderKey;
  readonly label: string;
  readonly billing: "api" | "subscription" | "mixed";
  readonly today: UsageBucket;
  readonly week: UsageBucket;
}

export interface UsageSummary {
  readonly providers: ReadonlyArray<ProviderUsage>;
  readonly today: UsageBucket;
  readonly week: UsageBucket;
}

const EMPTY: UsageBucket = { calls: 0, inputTokens: 0, outputTokens: 0, paidCny: 0, subValueCny: 0 };

function add(bucket: UsageBucket, entry: UsageLedgerEntry): UsageBucket {
  return {
    calls: bucket.calls + 1,
    inputTokens: bucket.inputTokens + (entry.inputTokens ?? 0),
    outputTokens: bucket.outputTokens + (entry.outputTokens ?? 0),
    paidCny: bucket.paidCny + (entry.billing === "api" ? entry.costCny : 0),
    subValueCny: bucket.subValueCny + (entry.billing === "subscription" ? entry.costCny : 0),
  };
}

function startOfDay(now: number): number {
  const d = new Date(now);
  d.setHours(0, 0, 0, 0);
  return d.getTime();
}

/**
 * 把账本按 AI 家族汇总成“今天 / 近 7 天”两档。
 * 演练模式不算钱也不算 token，直接跳过；旧记录没有 runner，就用角色现在的设置补。
 */
export function summarizeUsage(
  ledger: ReadonlyArray<UsageLedgerEntry>,
  runnerOfRole: (roleId: string) => RunnerKind | undefined,
  now = Date.now(),
): UsageSummary {
  const dayStart = startOfDay(now);
  const weekStart = now - 7 * 86_400_000;
  const map = new Map<ProviderKey, { today: UsageBucket; week: UsageBucket; billings: Set<string> }>();
  let today = EMPTY;
  let week = EMPTY;

  for (const entry of ledger) {
    if (entry.billing === "demo" || entry.at < weekStart || entry.at > now) continue;
    const provider = providerForRunner(entry.runner ?? runnerOfRole(entry.roleId));
    if (provider === "demo") continue;
    const row = map.get(provider) ?? { today: EMPTY, week: EMPTY, billings: new Set<string>() };
    row.week = add(row.week, entry);
    row.billings.add(entry.billing);
    week = add(week, entry);
    if (entry.at >= dayStart) {
      row.today = add(row.today, entry);
      today = add(today, entry);
    }
    map.set(provider, row);
  }

  const providers = [...map.entries()]
    .map(([provider, row]): ProviderUsage => ({
      provider,
      label: PROVIDER_LABEL[provider],
      billing: row.billings.size > 1 ? "mixed" : row.billings.has("subscription") ? "subscription" : "api",
      today: row.today,
      week: row.week,
    }))
    .sort((a, b) => b.week.paidCny + b.week.subValueCny - (a.week.paidCny + a.week.subValueCny) || b.week.calls - a.week.calls);

  return { providers, today, week };
}

/** 12345 → “1.2 万”，方便非程序员读。 */
export function formatTokens(n: number): string {
  if (n < 10_000) return String(Math.round(n));
  if (n < 100_000_000) return `${(n / 10_000).toFixed(n < 100_000 ? 1 : 0)} 万`;
  return `${(n / 100_000_000).toFixed(1)} 亿`;
}

export function formatCny(n: number): string {
  if (n <= 0) return "¥0";
  if (n < 0.01) return "<¥0.01";
  return `¥${n.toFixed(2)}`;
}

/** 官方余额接口的结果；拿不到时说清原因，不瞎猜。 */
export type ProviderBalance =
  | {
      readonly provider: ProviderKey;
      readonly ok: true;
      readonly currency: string;
      readonly total: number;
      readonly granted: number;
      readonly toppedUp: number;
      readonly available: boolean;
      readonly checkedAt: number;
    }
  | {
      readonly provider: ProviderKey;
      readonly ok: false;
      readonly reason: "no-key" | "unsupported" | "failed";
      readonly message: string;
      readonly checkedAt: number;
    };

/** 解析 DeepSeek GET /user/balance 的返回；优先人民币。 */
export function parseDeepSeekBalance(body: unknown, checkedAt = Date.now()): ProviderBalance {
  const data = body as {
    is_available?: boolean;
    balance_infos?: Array<{ currency?: string; total_balance?: string; granted_balance?: string; topped_up_balance?: string }>;
  };
  const infos = Array.isArray(data?.balance_infos) ? data.balance_infos : [];
  const info = infos.find((item) => item.currency === "CNY") ?? infos[0];
  const num = (value: string | undefined) => {
    const n = Number(value);
    return Number.isFinite(n) ? n : 0;
  };
  if (!info) {
    return { provider: "deepseek", ok: false, reason: "failed", message: "DeepSeek 没返回余额", checkedAt };
  }
  return {
    provider: "deepseek",
    ok: true,
    currency: info.currency ?? "CNY",
    total: num(info.total_balance),
    granted: num(info.granted_balance),
    toppedUp: num(info.topped_up_balance),
    available: data.is_available !== false,
    checkedAt,
  };
}

export interface UsageReport {
  readonly summary: UsageSummary;
  readonly balances: ReadonlyArray<ProviderBalance>;
}
