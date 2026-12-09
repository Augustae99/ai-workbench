import type { TaskSession } from "./types";

/**
 * 轻量闯关：每收下一个任务算过一关。只往上加，不扣分、不排行、不催你，
 * 到几个整数关给一句小称号。
 */

export const MILESTONES: ReadonlyArray<readonly [number, string]> = [
  [1, "新手村毕业"],
  [5, "上手了"],
  [10, "熟练工"],
  [30, "老手"],
  [100, "传奇队长"],
];

/** 收下过的任务（闲聊不算）。 */
export function clearedSessions(sessions: ReadonlyArray<Pick<TaskSession, "status" | "category" | "updatedAt">>) {
  return sessions.filter((s) => s.status === "done" && s.category !== "chat");
}

/** 这周一 0 点（本地时间）。 */
export function weekStart(now: number): number {
  const d = new Date(now);
  const day = (d.getDay() + 6) % 7; // 周一 = 0
  d.setHours(0, 0, 0, 0);
  d.setDate(d.getDate() - day);
  return d.getTime();
}

export interface QuestProgress {
  /** 一共过了几关。 */
  readonly cleared: number;
  /** 这周过了几关。 */
  readonly thisWeek: number;
  /** 正好落在里程碑上时的称号。 */
  readonly title: string | null;
  /** 下一个里程碑还差几关；全过了是 null。 */
  readonly toNext: number | null;
  readonly nextTitle: string | null;
}

export function questProgress(
  sessions: ReadonlyArray<Pick<TaskSession, "status" | "category" | "updatedAt">>,
  now = Date.now(),
): QuestProgress {
  const done = clearedSessions(sessions);
  const cleared = done.length;
  const since = weekStart(now);
  const thisWeek = done.filter((s) => s.updatedAt >= since).length;
  const hit = MILESTONES.find(([n]) => n === cleared);
  const next = MILESTONES.find(([n]) => n > cleared);
  return {
    cleared,
    thisWeek,
    title: hit ? hit[1] : null,
    toNext: next ? next[0] - cleared : null,
    nextTitle: next ? next[1] : null,
  };
}

/** 侧边栏那一行。一关都没过时不显示。 */
export function questLine(p: QuestProgress): string | null {
  if (p.cleared === 0) return null;
  return p.thisWeek > 0 ? `已过 ${p.cleared} 关 · 这周 ${p.thisWeek} 关` : `已过 ${p.cleared} 关`;
}

/** 收下那一刻的一句：「通过第 12 关」，碰上里程碑再加称号。 */
export function clearedLine(p: QuestProgress): string {
  return p.title ? `通过第 ${p.cleared} 关 · 解锁「${p.title}」` : `通过第 ${p.cleared} 关`;
}

/** 这条任务是第几关（按收下的先后数）；没收下是 null。 */
export function levelOf(
  sessions: ReadonlyArray<Pick<TaskSession, "id" | "status" | "category" | "updatedAt">>,
  id: string,
): QuestProgress | null {
  const done = clearedSessions(sessions) as Array<Pick<TaskSession, "id" | "status" | "category" | "updatedAt">>;
  const me = done.find((s) => s.id === id);
  if (!me) return null;
  const upTo = done.filter((s) => s.updatedAt < me.updatedAt || (s.updatedAt === me.updatedAt && s.id <= me.id));
  return questProgress(upTo, me.updatedAt);
}

export interface RankBar {
  /** 现在的称号（还没过第 1 关时是「新人」）。 */
  readonly rank: string;
  readonly nextRank: string | null;
  /** 这一段经验条走了多少，0～1。 */
  readonly progress: number;
  /** 还差几关升到下一个称号。 */
  readonly toNext: number | null;
}

/** 经验条：从上一个称号走到下一个称号的那一段。 */
export function rankBar(cleared: number): RankBar {
  let from = 0;
  let rank = "新人";
  for (const [n, t] of MILESTONES) {
    if (cleared >= n) {
      from = n;
      rank = t;
    }
  }
  const next = MILESTONES.find(([n]) => n > cleared);
  if (!next) return { rank, nextRank: null, progress: 1, toNext: null };
  const span = next[0] - from;
  return { rank, nextRank: next[1], progress: Math.max(0, Math.min(1, (cleared - from) / span)), toNext: next[0] - cleared };
}
