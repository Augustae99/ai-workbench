/**
 * 订阅额度（还剩多少）：只从官方命令行自己吐出来的信息里读，不碰任何登录凭证。
 * - Claude Code：`--output-format stream-json` 每次跑完会带一条 rate_limit_event（5 小时 / 本周用了百分之几、几点重置）；
 *   所以额度在每次用 Claude 干完活后更新，不会为了查额度专门去调接口。
 * - Codex：本机装了 codex 时，问它自己的 app-server（`account/rateLimits/read`），同样不读 token。
 * 思路参考 Orca（MIT），代码是自己写的；Orca 另有读钥匙串 token 去查的做法，那条违反本项目硬规矩 2，没有照搬。
 */

export type QuotaProvider = "claude" | "codex";
export type QuotaKind = "session" | "weekly" | "other";

export interface QuotaWindow {
  readonly kind: QuotaKind;
  /** 给人看的名字：「5 小时」「本周」「Fable 本周」。 */
  readonly label: string;
  /** 已用百分比 0–100。 */
  readonly usedPct: number;
  /** 毫秒时间戳；不知道就是 null。 */
  readonly resetsAt: number | null;
}

export interface ProviderQuota {
  readonly provider: QuotaProvider;
  readonly windows: ReadonlyArray<QuotaWindow>;
  readonly plan?: string;
  /** Codex 的「重置次数」：还能用几次（只显示，兑换请在 Codex 自己的界面里点）。 */
  readonly resetCredits?: number;
  readonly updatedAt: number;
}

export const QUOTA_LABEL: Record<QuotaProvider, string> = { claude: "Claude", codex: "Codex" };

function toMs(value: unknown): number | null {
  const n = typeof value === "string" ? Number(value) : value;
  if (typeof n === "number" && Number.isFinite(n) && n > 0) return n < 10_000_000_000 ? n * 1000 : n;
  if (typeof value === "string") {
    const t = Date.parse(value);
    return Number.isFinite(t) ? t : null;
  }
  return null;
}

function pct(value: unknown, isFraction: boolean): number | null {
  if (typeof value !== "number" || !Number.isFinite(value)) return null;
  const p = isFraction ? value * 100 : value;
  return Math.max(0, Math.min(100, Math.round(p)));
}

const CLAUDE_WINDOW: Record<string, { kind: QuotaKind; label: string }> = {
  five_hour: { kind: "session", label: "5 小时" },
  seven_day: { kind: "weekly", label: "本周" },
  seven_day_opus: { kind: "other", label: "Opus 本周" },
  seven_day_fable: { kind: "other", label: "Fable 本周" },
  fable_weekly: { kind: "other", label: "Fable 本周" },
};

const ORDER: Record<QuotaKind, number> = { session: 0, weekly: 1, other: 2 };

function sortWindows(list: QuotaWindow[]): QuotaWindow[] {
  return list.sort((a, b) => ORDER[a.kind] - ORDER[b.kind]);
}

/** 从 Claude Code stream-json 输出里取最后一条 rate_limit_event。没有（比如用的是 API Key）就是 null。 */
export function parseClaudeRateLimit(stdout: string, now: number): ProviderQuota | null {
  let info: Record<string, unknown> | null = null;
  for (const line of stdout.split("\n")) {
    const t = line.trim();
    if (!t.startsWith("{") || !t.includes("rate_limit_event")) continue;
    try {
      const obj = JSON.parse(t) as { type?: string; rate_limit_info?: Record<string, unknown> };
      if (obj.type === "rate_limit_event" && obj.rate_limit_info) info = obj.rate_limit_info;
    } catch {
      // 不是 JSON 的行跳过。
    }
  }
  if (!info) return null;
  const windows: QuotaWindow[] = [];
  const unified = info.unifiedWindows as Record<string, { utilization?: unknown; resetsAt?: unknown }> | undefined;
  if (unified && typeof unified === "object") {
    for (const [key, w] of Object.entries(unified)) {
      const used = pct(w?.utilization, true);
      if (used === null) continue;
      const meta = CLAUDE_WINDOW[key] ?? { kind: "other" as const, label: key.replace(/_/g, " ") };
      windows.push({ ...meta, usedPct: used, resetsAt: toMs(w?.resetsAt) });
    }
  }
  if (windows.length === 0) {
    // 老版本只有当前这一档。
    const meta = CLAUDE_WINDOW[String(info.rateLimitType)];
    const used = pct(info.utilization, true);
    if (meta && used !== null) windows.push({ ...meta, usedPct: used, resetsAt: toMs(info.resetsAt) });
  }
  if (windows.length === 0) return null;
  return { provider: "claude", windows: sortWindows(windows), updatedAt: now };
}

interface CodexWindow {
  readonly usedPercent?: unknown;
  readonly windowDurationMins?: unknown;
  readonly resetsAt?: unknown;
}

/** Codex app-server `account/rateLimits/read` 的结果。 */
export function parseCodexRateLimits(result: unknown, now: number): ProviderQuota | null {
  const r = (result ?? {}) as {
    rateLimits?: { primary?: CodexWindow | null; secondary?: CodexWindow | null; planType?: unknown } | null;
    rateLimitResetCredits?: { availableCount?: unknown } | null;
  };
  const windows: QuotaWindow[] = [];
  for (const w of [r.rateLimits?.primary, r.rateLimits?.secondary]) {
    const used = pct(w?.usedPercent, false);
    if (!w || used === null) continue;
    const mins = Number(w.windowDurationMins);
    const kind: QuotaKind = Math.abs(mins - 300) <= 1 ? "session" : Math.abs(mins - 10080) <= 1 ? "weekly" : "other";
    const label = kind === "session" ? "5 小时" : kind === "weekly" ? "本周" : Number.isFinite(mins) ? `${Math.round(mins / 60)} 小时` : "额度";
    windows.push({ kind, label, usedPct: used, resetsAt: toMs(w.resetsAt) });
  }
  if (windows.length === 0) return null;
  const credits = Number(r.rateLimitResetCredits?.availableCount);
  return {
    provider: "codex",
    windows: sortWindows(windows),
    ...(typeof r.rateLimits?.planType === "string" ? { plan: r.rateLimits.planType } : {}),
    ...(Number.isInteger(credits) && credits >= 0 ? { resetCredits: credits } : {}),
    updatedAt: now,
  };
}

function clock(at: number, now: number): string {
  const d = new Date(at);
  const hm = `${d.getHours()}:${String(d.getMinutes()).padStart(2, "0")}`;
  if (d.toDateString() === new Date(now).toDateString()) return hm;
  const tomorrow = new Date(now);
  tomorrow.setDate(tomorrow.getDate() + 1);
  if (d.toDateString() === tomorrow.toDateString()) return `明天 ${hm}`;
  return `${d.getMonth() + 1}月${d.getDate()}日`;
}

/** 已经过了重置时间的窗口，额度其实已经满了：按 0% 算。 */
export function effectiveUsed(w: QuotaWindow, now: number): number {
  return w.resetsAt !== null && w.resetsAt <= now ? 0 : w.usedPct;
}

/** 一档额度的一句话：「剩 37% · 15:00 重置」。 */
export function windowLine(w: QuotaWindow, now: number): string {
  const left = 100 - effectiveUsed(w, now);
  const reset = w.resetsAt !== null && w.resetsAt > now ? ` · ${clock(w.resetsAt, now)} 重置` : "";
  return `剩 ${left}%${reset}`;
}

/** 多久之前更新的：「刚刚」「12 分钟前」「3 小时前」。 */
export function quotaAge(q: ProviderQuota, now: number): string {
  const min = Math.floor((now - q.updatedAt) / 60_000);
  if (min < 1) return "刚刚";
  if (min < 60) return `${min} 分钟前`;
  const h = Math.floor(min / 60);
  return h < 24 ? `${h} 小时前` : `${Math.floor(h / 24)} 天前`;
}

/** 合并：同一家用新的替换旧的。 */
export function mergeQuota(list: ReadonlyArray<ProviderQuota>, next: ProviderQuota): ProviderQuota[] {
  return [...list.filter((q) => q.provider !== next.provider), next].sort((a, b) =>
    a.provider.localeCompare(b.provider),
  );
}

/** 额度对应哪家 AI（shared/ai-family.ts 的 id）。 */
export const QUOTA_FAMILY: Record<QuotaProvider, string> = { claude: "claude", codex: "gpt" };

/** 官方的用量 / 升级页面：额度用完时一键过去看看或加量。重置额度只能在官方那边做。 */
export const QUOTA_PAGE: Record<QuotaProvider, string> = {
  claude: "https://claude.ai/settings/usage",
  codex: "https://chatgpt.com/settings/usage",
};

/** 哪几家订阅额度已经用完、几点恢复（family id → 毫秒）。自动派活会先跳过它们。 */
export function quotaOutUntil(
  quotas: ReadonlyArray<ProviderQuota>,
  now: number,
): Partial<Record<string, number>> {
  const out: Partial<Record<string, number>> = {};
  for (const q of quotas) {
    for (const w of q.windows) {
      if (w.resetsAt === null || w.resetsAt <= now || w.usedPct < 100) continue;
      const family = QUOTA_FAMILY[q.provider];
      out[family] = Math.max(out[family] ?? 0, w.resetsAt);
    }
  }
  return out;
}

/** 「额度用完了 · 15:00 恢复」。 */
export function quotaOutLabel(until: number, now: number): string {
  return `额度用完了 · ${clock(until, now)} 恢复`;
}
