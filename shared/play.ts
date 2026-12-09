/**
 * 让人想再派一个活的小东西：稀有礼盒、连续打卡火苗、AI 员工升级、成就徽章、每周战报。
 * 全是从任务记录里现算的真数（不估「省了多少」），只往上加、不扣东西、不排行。
 * 平时界面不出现，只在交结果、收下的那一刻和左下角一个小火苗。
 */
import { clearedSessions, weekStart } from "./quest";
import { checkCount } from "./reward";
import { seatOfRole, type SeatKey } from "./relay-view";
import { lastBill } from "./timeline";
import type { AgentRole, TaskSession } from "./types";

const DAY = 86_400_000;

/* ---------- 1. 稀有礼盒 ---------- */

export type GiftTier = "normal" | "gold" | "rainbow";

export const TIER_NAME: Record<GiftTier, string> = { normal: "礼盒", gold: "金色礼盒", rainbow: "彩虹礼盒" };

function median(xs: number[]): number | null {
  if (xs.length < 3) return null;
  const s = [...xs].sort((a, b) => a - b);
  const m = Math.floor(s.length / 2);
  return s.length % 2 ? s[m]! : (s[m - 1]! + s[m]!) / 2;
}

/** 由任务 id 定下来的一点运气：同一个礼盒什么时候看都一样。大约十个里一个。 */
export function luck(id: string): boolean {
  let h = 2166136261;
  for (let i = 0; i < id.length; i += 1) h = Math.imul(h ^ id.charCodeAt(i), 16777619);
  return (h >>> 0) % 10 === 0;
}

/**
 * 这个礼盒有多稀有：一次过、比平时快很多、比平时省很多，各算一分；
 * 3 分是彩虹，2 分是金色，再加一点运气（偶尔升一档）。
 * 「平时」是这条之前、同一类活的中位数，至少要有 3 条才比。
 */
export function giftTier(
  session: TaskSession,
  sessions: ReadonlyArray<TaskSession>,
  roles: ReadonlyArray<AgentRole> = [],
): { readonly tier: GiftTier; readonly reasons: ReadonlyArray<string> } {
  const bill = lastBill(session);
  if (!bill) return { tier: "normal", reasons: [] };
  const reasons: string[] = [];
  const { passed, total } = checkCount(session, roles);
  if (bill.reworkCount === 0 && total > 0 && passed === total) reasons.push("一次过");
  const before = sessions
    .filter((s) => s.id !== session.id && s.category === session.category && s.createdAt < session.createdAt)
    .map(lastBill)
    .filter((b): b is NonNullable<typeof b> => Boolean(b));
  const usualTime = median(before.map((b) => b.durationMs).filter((d) => d > 0));
  if (usualTime !== null && bill.durationMs > 0 && bill.durationMs <= usualTime * 0.6) reasons.push("比平时快");
  const usualCost = median(before.map((b) => b.apiCostCny).filter((c) => c > 0));
  if (usualCost !== null && bill.apiCostCny > 0 && bill.apiCostCny <= usualCost * 0.6) reasons.push("比平时省");
  let score = reasons.length;
  if (luck(session.id)) {
    score += 1;
    reasons.push("运气好");
  }
  return { tier: score >= 3 ? "rainbow" : score === 2 ? "gold" : "normal", reasons };
}

/* ---------- 2. 连续打卡火苗 ---------- */

function dayKey(t: number): number {
  const d = new Date(t);
  d.setHours(0, 0, 0, 0);
  return d.getTime();
}

export interface Streak {
  /** 连着几天都收下过活（今天还没收下也算着昨天那串）。 */
  readonly days: number;
  /** 今天收下过了没。 */
  readonly today: boolean;
  /** 最长的一串。 */
  readonly best: number;
}

/** 每天至少收下一个活，火苗加一天；隔了一整天没收下就从头来。 */
export function streakOf(sessions: ReadonlyArray<TaskSession>, now = Date.now()): Streak {
  const days = new Set(clearedSessions(sessions).map((s) => dayKey(s.updatedAt)));
  const today = dayKey(now);
  const step = (d: number) => dayKey(d - DAY / 2);
  let cur = days.has(today) ? today : step(today);
  let run = 0;
  while (days.has(cur)) {
    run += 1;
    cur = step(cur);
  }
  let best = 0;
  for (const d of days) {
    if (days.has(step(d))) continue;
    let n = 0;
    let x = d;
    while (days.has(x)) {
      n += 1;
      x = dayKey(x + DAY * 1.5);
    }
    best = Math.max(best, n);
  }
  return { days: run, today: days.has(today), best: Math.max(best, run) };
}

/* ---------- 3. AI 员工升级 ---------- */

export const SEAT_LEVELS: ReadonlyArray<readonly [number, string]> = [
  [0, "见习"],
  [5, "熟手"],
  [15, "能手"],
  [40, "高手"],
  [100, "大师"],
  [250, "传奇"],
];

export interface SeatLevel {
  readonly level: number;
  readonly title: string;
  /** 一共干完、查完几块活。 */
  readonly done: number;
  readonly toNext: number | null;
  /** 这一级走了多少，0～1。 */
  readonly progress: number;
}

export function levelFor(done: number): SeatLevel {
  let i = 0;
  while (i + 1 < SEAT_LEVELS.length && done >= SEAT_LEVELS[i + 1]![0]) i += 1;
  const next = SEAT_LEVELS[i + 1];
  const from = SEAT_LEVELS[i]![0];
  return {
    level: i + 1,
    title: SEAT_LEVELS[i]![1],
    done,
    toNext: next ? next[0] - done : null,
    progress: next ? (done - from) / (next[0] - from) : 1,
  };
}

/** 三位各自的等级：拆活、干活、检查，做完一步算一次（演练也算，不算出错的）。 */
export function seatLevels(sessions: ReadonlyArray<TaskSession>, roles: ReadonlyArray<AgentRole>): Record<SeatKey, SeatLevel> {
  const count: Record<SeatKey, number> = { lead: 0, deepseek: 0, codex: 0 };
  for (const s of sessions) {
    const leadId = s.relay?.leadId;
    for (const st of s.steps) {
      if (!st.roleId || (st.kind !== "plan" && st.kind !== "work" && st.kind !== "review")) continue;
      if (st.status !== "pass" && st.status !== "reject") continue;
      const role = roles.find((r) => r.id === st.roleId) ?? { id: st.roleId, layer: st.kind === "plan" ? ("lead" as const) : ("execute" as const), runner: "demo" as const };
      count[seatOfRole(role, leadId)] += 1;
    }
  }
  return { lead: levelFor(count.lead), deepseek: levelFor(count.deepseek), codex: levelFor(count.codex) };
}

/* ---------- 4. 成就徽章 ---------- */

export interface Badge {
  readonly id: string;
  readonly name: string;
  /** 怎么拿到（没拿到时给你看）。 */
  readonly how: string;
  readonly icon: "flag" | "flame" | "sparkles" | "gem" | "trophy" | "clock" | "moon" | "sun" | "layers" | "zap" | "brain";
}

export const BADGES: ReadonlyArray<Badge> = [
  { id: "first", name: "第一关", how: "收下第一个活", icon: "flag" },
  { id: "ten", name: "十全十美", how: "一共收下 10 个活", icon: "trophy" },
  { id: "fifty", name: "半百", how: "一共收下 50 个活", icon: "trophy" },
  { id: "hundred", name: "百战", how: "一共收下 100 个活", icon: "trophy" },
  { id: "streak3", name: "三天不断", how: "连续 3 天都收下过活", icon: "flame" },
  { id: "streak7", name: "一整周", how: "连续 7 天都收下过活", icon: "flame" },
  { id: "streak30", name: "一个月", how: "连续 30 天都收下过活", icon: "flame" },
  { id: "perfect5", name: "稳", how: "5 个活一次过、条条打勾", icon: "sparkles" },
  { id: "gold", name: "金光", how: "开出一个金色礼盒", icon: "gem" },
  { id: "rainbow", name: "彩虹", how: "开出一个彩虹礼盒", icon: "gem" },
  { id: "week10", name: "高产的一周", how: "一周收下 10 个活", icon: "zap" },
  { id: "routine", name: "到点就干", how: "收下一个定时做的活", icon: "clock" },
  { id: "spaces", name: "分门别类", how: "在两个以上的工作区收下过活", icon: "layers" },
  { id: "night", name: "夜猫子", how: "半夜 0 点到 5 点收下一个活", icon: "moon" },
  { id: "early", name: "早起", how: "早上 5 点到 8 点收下一个活", icon: "sun" },
  { id: "levelup", name: "带出来了", how: "有一位 AI 升到 Lv.3", icon: "brain" },
];

/** 现在拿到了哪些徽章。 */
export function earnedBadges(sessions: ReadonlyArray<TaskSession>, roles: ReadonlyArray<AgentRole>, now = Date.now()): Set<string> {
  const got = new Set<string>();
  const done = clearedSessions(sessions) as TaskSession[];
  const n = done.length;
  if (n >= 1) got.add("first");
  if (n >= 10) got.add("ten");
  if (n >= 50) got.add("fifty");
  if (n >= 100) got.add("hundred");
  const st = streakOf(sessions, now);
  if (st.best >= 3) got.add("streak3");
  if (st.best >= 7) got.add("streak7");
  if (st.best >= 30) got.add("streak30");
  let perfect = 0;
  for (const s of done) {
    const t = giftTier(s, sessions, roles);
    if (t.reasons.includes("一次过")) perfect += 1;
    if (t.tier !== "normal") got.add("gold");
    if (t.tier === "rainbow") got.add("rainbow");
    if (s.routineId) got.add("routine");
    const h = new Date(s.updatedAt).getHours();
    if (h < 5) got.add("night");
    else if (h < 8) got.add("early");
  }
  if (perfect >= 5) got.add("perfect5");
  const weeks = new Map<number, number>();
  for (const s of done) weeks.set(weekStart(s.updatedAt), (weeks.get(weekStart(s.updatedAt)) ?? 0) + 1);
  if (Array.from(weeks.values()).some((c) => c >= 10)) got.add("week10");
  if (new Set(done.map((s) => s.workspaceId ?? "main")).size >= 2) got.add("spaces");
  if (Object.values(seatLevels(sessions, roles)).some((l) => l.level >= 3)) got.add("levelup");
  return got;
}

/* ---------- 5. 每周战报 ---------- */

export interface WeeklyReport {
  readonly weekStart: number;
  /** 「12 月 1 日 – 12 月 7 日」 */
  readonly range: string;
  readonly cleared: number;
  /** 它们一共干了多久（真用时，不是估的「省了多少」）。 */
  readonly workMs: number;
  readonly costCny: number;
  readonly perfect: number;
  readonly gold: number;
  readonly rainbow: number;
  readonly streak: number;
  /** 这周干活最多的那位。 */
  readonly mvp: { readonly seat: SeatKey; readonly pieces: number } | null;
  /** 这周最好的一件：最稀有的礼盒里最快的那个。 */
  readonly best: { readonly id: string; readonly title: string; readonly why: string } | null;
}

/** 上一周（周一到周日）的战报；那周一个都没收下就是 null。 */
export function weeklyReport(
  sessions: ReadonlyArray<TaskSession>,
  roles: ReadonlyArray<AgentRole>,
  now = Date.now(),
): WeeklyReport | null {
  const end = weekStart(now);
  const start = weekStart(end - DAY);
  const done = (clearedSessions(sessions) as TaskSession[]).filter((s) => s.updatedAt >= start && s.updatedAt < end);
  if (done.length === 0) return null;
  let workMs = 0;
  let costCny = 0;
  let perfect = 0;
  let gold = 0;
  let rainbow = 0;
  const pieces: Record<SeatKey, number> = { lead: 0, deepseek: 0, codex: 0 };
  const ranked: Array<{ s: TaskSession; rank: number; ms: number; why: string }> = [];
  for (const s of done) {
    const bill = lastBill(s);
    workMs += bill?.durationMs ?? 0;
    costCny += bill?.apiCostCny ?? 0;
    const t = giftTier(s, sessions, roles);
    if (t.reasons.includes("一次过")) perfect += 1;
    if (t.tier === "gold") gold += 1;
    if (t.tier === "rainbow") rainbow += 1;
    ranked.push({ s, rank: t.tier === "rainbow" ? 2 : t.tier === "gold" ? 1 : 0, ms: bill?.durationMs ?? Infinity, why: t.reasons.join("、") || TIER_NAME[t.tier] });
    for (const p of s.relay?.pieces ?? []) {
      const role = roles.find((r) => r.id === p.workerId);
      pieces[seatOfRole(role ?? { id: p.workerId, layer: "execute", runner: "demo" }, s.relay?.leadId)] += 1;
    }
  }
  ranked.sort((a, b) => b.rank - a.rank || a.ms - b.ms);
  const top = (Object.entries(pieces) as Array<[SeatKey, number]>).sort((a, b) => b[1] - a[1])[0]!;
  const fmt = (t: number) => `${new Date(t).getMonth() + 1} 月 ${new Date(t).getDate()} 日`;
  return {
    weekStart: start,
    range: `${fmt(start)} – ${fmt(end - DAY)}`,
    cleared: done.length,
    workMs,
    costCny,
    perfect,
    gold,
    rainbow,
    streak: streakOf(sessions, end - 1).days,
    mvp: top[1] > 0 ? { seat: top[0], pieces: top[1] } : null,
    best: ranked[0] ? { id: ranked[0].s.id, title: ranked[0].s.title, why: ranked[0].why } : null,
  };
}
