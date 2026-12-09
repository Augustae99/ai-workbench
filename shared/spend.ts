/**
 * 额度和花销：左下角那一行 + 「额度和花销」那一页用的算法。
 * 全是真数：钱从账本（ledger.json）里算，额度是 Claude Code / Codex 自己报的，余额是 DeepSeek 官方接口查的。
 */
import type { ProviderQuota, QuotaWindow } from "./quota";
import { effectiveUsed } from "./quota";
import type { RunnerKind, TaskSession, UsageLedgerEntry } from "./types";
import type { ProviderBalance, ProviderKey } from "./usage";
import { PROVIDER_LABEL, providerForRunner } from "./usage";

/** 每家一个颜色（只用在进度条和小色块上，字一律用正文颜色）。 */
export const PROVIDER_COLOR: Partial<Record<ProviderKey, string>> = {
  claude: "#D97757",
  deepseek: "#4D6BFE",
  openai: "#10A37F",
  gemini: "#8E75D8",
};
export const OTHER_COLOR = "#8E8E93";

export interface SpendSlice {
  readonly provider: ProviderKey;
  readonly label: string;
  /** 真花出去的钱（按量付费）。 */
  readonly paid: number;
  /** 包月里跑的活，按同款价格算相当于多少（不另花钱）。 */
  readonly subValue: number;
}

export interface SpendPeriod {
  readonly paid: number;
  readonly subValue: number;
  readonly byProvider: ReadonlyArray<SpendSlice>;
}

export interface SpendTotals {
  readonly today: SpendPeriod;
  readonly week: SpendPeriod;
  readonly month: SpendPeriod;
  readonly all: SpendPeriod;
}

export type SpendPeriodKey = keyof SpendTotals;
export const PERIOD_LABEL: Record<SpendPeriodKey, string> = { today: "今天", week: "这周", month: "这个月", all: "一共" };

function dayStart(now: number): number {
  const d = new Date(now);
  d.setHours(0, 0, 0, 0);
  return d.getTime();
}
/** 这周从周一算起（和上周战报一样）。 */
export function weekStart(now: number): number {
  const d = new Date(dayStart(now));
  const dow = (d.getDay() + 6) % 7;
  d.setDate(d.getDate() - dow);
  return d.getTime();
}
function monthStart(now: number): number {
  const d = new Date(dayStart(now));
  d.setDate(1);
  return d.getTime();
}

function period(entries: ReadonlyArray<{ provider: ProviderKey; e: UsageLedgerEntry }>): SpendPeriod {
  const map = new Map<ProviderKey, { paid: number; subValue: number }>();
  let paid = 0;
  let subValue = 0;
  for (const { provider, e } of entries) {
    const row = map.get(provider) ?? { paid: 0, subValue: 0 };
    if (e.billing === "api") {
      row.paid += e.costCny;
      paid += e.costCny;
    } else {
      row.subValue += e.costCny;
      subValue += e.costCny;
    }
    map.set(provider, row);
  }
  const byProvider = [...map.entries()]
    .map(([provider, r]) => ({ provider, label: PROVIDER_LABEL[provider], paid: r.paid, subValue: r.subValue }))
    .sort((a, b) => b.paid - a.paid || b.subValue - a.subValue);
  return { paid, subValue, byProvider };
}

/** 账本 → 今天 / 这周 / 这个月 / 一共。演练不算。 */
export function spendTotals(
  ledger: ReadonlyArray<UsageLedgerEntry>,
  runnerOfRole: (roleId: string) => RunnerKind | undefined,
  now = Date.now(),
): SpendTotals {
  const rows: Array<{ provider: ProviderKey; e: UsageLedgerEntry }> = [];
  for (const e of ledger) {
    if (e.billing === "demo" || e.at > now || !(e.costCny > 0)) continue;
    const provider = providerForRunner(e.runner ?? runnerOfRole(e.roleId));
    if (provider === "demo") continue;
    rows.push({ provider, e });
  }
  const since = (t: number) => rows.filter((r) => r.e.at >= t);
  return {
    today: period(since(dayStart(now))),
    week: period(since(weekStart(now))),
    month: period(since(monthStart(now))),
    all: period(rows),
  };
}

export interface CostlyTask {
  readonly id: string;
  readonly title: string;
  readonly paid: number;
  readonly subValue: number;
}

/** 最花钱的几件（真花的钱在前，再看包月相当于多少）。演练的不算。 */
export function costlyTasks(sessions: ReadonlyArray<TaskSession>, limit = 5): CostlyTask[] {
  const out: CostlyTask[] = [];
  for (const s of sessions) {
    let paid = 0;
    let subValue = 0;
    for (const step of s.steps) {
      if (step.kind !== "bill" || !step.bill || step.bill.billingMode === "demo") continue;
      paid += step.bill.apiCostCny;
      subValue += step.bill.subEquivalentCny;
    }
    if (paid + subValue > 0) out.push({ id: s.id, title: s.title, paid, subValue });
  }
  return out.sort((a, b) => b.paid - a.paid || b.subValue - a.subValue).slice(0, limit);
}

/** 钱：¥0、<¥0.01、¥4.71、¥137。 */
export function yuan(n: number, whole = false): string {
  if (n <= 0) return "¥0";
  if (n < 0.01) return "<¥0.01";
  return whole && n >= 100 ? `¥${Math.floor(n)}` : `¥${n.toFixed(2)}`;
}

/** 按这周的花法，余额还能用大约几周；这周还没花钱就不说。 */
export function runwayText(balance: number, weekPaid: number, now = Date.now()): string | null {
  if (balance <= 0 || weekPaid <= 0) return null;
  const days = Math.max(1, (now - weekStart(now)) / 86_400_000);
  const perWeek = (weekPaid / days) * 7;
  const weeks = balance / perWeek;
  if (weeks >= 52) return "按这周的花法够用一年以上";
  if (weeks >= 2) return `按这周的花法还能用约 ${Math.floor(weeks)} 周`;
  const d = Math.floor(weeks * 7);
  return d >= 1 ? `按这周的花法还能用约 ${d} 天` : "按这周的花法快用完了";
}

export const LOW_BALANCE_CNY = 10;
export const HIGH_USED_PCT = 80;

export interface QuotaRow {
  readonly provider: ProviderKey;
  readonly text: string;
  readonly warn: boolean;
}

/** 一档额度用得最狠的那个（左下角只说它）。 */
function worst(q: ProviderQuota, now: number): QuotaWindow | null {
  let best: QuotaWindow | null = null;
  for (const w of q.windows) if (!best || effectiveUsed(w, now) > effectiveUsed(best, now)) best = w;
  return best;
}

/**
 * 左下角那一行：「DeepSeek ¥137 · Claude 剩 41%」。
 * DeepSeek 余额低于 ¥10，或包月哪一档用过 80%，就标 warn（那一行变橙色）。
 */
export function quotaStrip(
  quotas: ReadonlyArray<ProviderQuota>,
  balances: ReadonlyArray<ProviderBalance>,
  now = Date.now(),
): QuotaRow[] {
  const rows: QuotaRow[] = [];
  for (const b of balances) {
    if (!b.ok) continue;
    rows.push({ provider: b.provider, text: `${PROVIDER_LABEL[b.provider]} ${yuan(b.total, true)}`, warn: b.total < LOW_BALANCE_CNY || !b.available });
  }
  for (const q of quotas) {
    const w = worst(q, now);
    if (!w) continue;
    const provider: ProviderKey = q.provider === "codex" ? "openai" : "claude";
    const used = effectiveUsed(w, now);
    rows.push({ provider, text: `${q.provider === "codex" ? "Codex" : "Claude"} 剩 ${100 - used}%`, warn: used >= HIGH_USED_PCT });
  }
  return rows;
}

/** 剩多少的颜色档（学 LimitRing：够用绿、一半黄、快没了红）。 */
export type LeftLevel = "ok" | "mid" | "low";
export function leftLevel(leftPct: number): LeftLevel {
  if (leftPct > 50) return "ok";
  if (leftPct > 100 - HIGH_USED_PCT) return "mid";
  return "low";
}

/** DeepSeek 余额圆环：按这周的花法还能用几周，12 周以上算满。 */
export function balanceRing(balance: number, weekPaid: number, now = Date.now()): { readonly fill: number; readonly level: LeftLevel } {
  if (balance < LOW_BALANCE_CNY) return { fill: Math.max(0.04, balance / LOW_BALANCE_CNY / 5), level: "low" };
  if (weekPaid <= 0) return { fill: 1, level: "ok" };
  const days = Math.max(1, (now - weekStart(now)) / 86_400_000);
  const weeks = balance / ((weekPaid / days) * 7);
  return { fill: Math.min(1, weeks / 12), level: weeks >= 4 ? "ok" : weeks >= 1 ? "mid" : "low" };
}

/** 花销条里每家的颜色。 */
export function providerColor(provider: ProviderKey): string {
  return PROVIDER_COLOR[provider] ?? OTHER_COLOR;
}

/** 「下午 3:30 重新算」「周四 早上 8:00 重新算」。 */
export function resetText(resetsAt: number | null, now = Date.now()): string {
  if (resetsAt === null) return "不知道几点重新算";
  if (resetsAt <= now) return "已经重新算了";
  const d = new Date(resetsAt);
  const h = d.getHours();
  const part = h < 6 ? "凌晨" : h < 12 ? "上午" : h < 13 ? "中午" : h < 18 ? "下午" : "晚上";
  const hh = h % 12 === 0 ? 12 : h % 12;
  const clock = `${part} ${hh}:${String(d.getMinutes()).padStart(2, "0")}`;
  const sameDay = dayStart(resetsAt) === dayStart(now);
  if (sameDay) return `${clock} 重新算`;
  if (dayStart(resetsAt) - dayStart(now) === 86_400_000) return `明天${clock} 重新算`;
  return `周${"日一二三四五六"[d.getDay()]}${clock} 重新算`;
}

export interface SpendReport {
  readonly totals: SpendTotals;
  readonly quotas: ReadonlyArray<ProviderQuota>;
  readonly balances: ReadonlyArray<ProviderBalance>;
  readonly now: number;
}

/** 「1 小时 2 分后重新算 · 下午 3:30」（学 LimitRing 先说还有多久）。 */
export function resetLine(resetsAt: number | null, now = Date.now()): string {
  if (resetsAt === null || resetsAt <= now) return resetText(resetsAt, now);
  const min = Math.max(1, Math.round((resetsAt - now) / 60_000));
  const d = Math.floor(min / 1440);
  const h = Math.floor((min % 1440) / 60);
  const m = min % 60;
  const left = d > 0 ? `${d} 天 ${h} 小时` : h > 0 ? `${h} 小时 ${m} 分` : `${m} 分钟`;
  return `${left}后重新算 · ${resetText(resetsAt, now).replace(/ 重新算$/, "")}`;
}
