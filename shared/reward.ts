/**
 * 交结果那一刻的爽感：礼盒（第一次打开时先拆开）+ 游戏结算式的账单。
 * 平时界面不出现这些；只在「做好了」那一下热闹。
 */
import { levelOf, questProgress } from "./quest";
import { pieceViews, resultOf } from "./relay-view";
import { billLines, lastBill, type BillLine } from "./timeline";
import type { AgentRole, TaskSession } from "./types";

/** 礼盒：新交来、等你收下、你还没拆过的才包着。直接答的问题、卡住的不包。 */
export function giftWrapped(
  session: TaskSession,
  opened: ReadonlySet<string>,
  since: number,
): boolean {
  if (session.status !== "waiting_approval") return false;
  if (opened.has(session.id) || session.updatedAt < since) return false;
  const kind = resultOf(session).kind;
  return kind === "text" || kind === "files";
}

/** 礼盒上的一句：谁做的、谁查的、几条打了勾。 */
export function giftLine(session: TaskSession, roles: ReadonlyArray<AgentRole> = []): string {
  const pieces = pieceViews(session, roles);
  const workers = Array.from(new Set(pieces.map((p) => p.worker)));
  const checkers = Array.from(new Set(pieces.map((p) => p.checker)));
  const { passed, total } = checkCount(session, roles);
  const parts: string[] = [];
  if (workers.length > 0) parts.push(`${workers.join("、")} 做的`);
  if (checkers.length > 0) parts.push(`${checkers.join("、")} 查过`);
  if (total > 0) parts.push(`${passed}/${total} 条打勾`);
  return parts.join(" · ");
}

export function checkCount(session: TaskSession, roles: ReadonlyArray<AgentRole> = []): { passed: number; total: number } {
  const items = pieceViews(session, roles).flatMap((p) => p.items);
  return { passed: items.filter((i) => i.state === "pass").length, total: items.length };
}

export interface Settlement {
  /** 「第 12 关 · 过关」或「第 12 关 · 收下就过关」。 */
  readonly stage: string;
  readonly cleared: boolean;
  /** 「完美 · 一次过」「一次过」「修了 2 轮才过」。 */
  readonly badge: string;
  readonly perfect: boolean;
  readonly rows: ReadonlyArray<BillLine>;
}

/**
 * 游戏结算：等你收下时预告这是第几关，收下后写「过关」。
 * 直接答的问题、卡住的、还没账单的不结算（照旧一行小字）。
 */
export function settlement(
  session: TaskSession,
  sessions: ReadonlyArray<TaskSession>,
  roles: ReadonlyArray<AgentRole> = [],
): Settlement | null {
  const bill = lastBill(session);
  if (!bill || session.relay?.mode === "answer") return null;
  const waiting = session.status === "waiting_approval";
  const done = session.status === "done";
  if (!waiting && !done) return null;
  const level = done ? levelOf(sessions, session.id) : null;
  if (done && !level) return null;
  const n = level ? level.cleared : questProgress(sessions).cleared + 1;
  const { passed, total } = checkCount(session, roles);
  const perfect = bill.reworkCount === 0 && total > 0 && passed === total;
  const badge = bill.reworkCount > 0 ? `修了 ${bill.reworkCount} 轮才过` : perfect ? "完美 · 一次过" : "一次过";
  const rows: BillLine[] = billLines(bill, session).filter((l) => l.label !== "谁干的" && l.label !== "改了几轮");
  if (total > 0) rows.splice(1, 0, { label: "检查", value: `${passed} / ${total} 条打勾` });
  return {
    stage: done ? `第 ${n} 关 · 过关` : `第 ${n} 关 · 收下就过关`,
    cleared: done,
    badge,
    perfect,
    rows,
  };
}
