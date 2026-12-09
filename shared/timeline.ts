/**
 * 团队时间线和事后账单：给人看的几句话。
 * 干活时一眼看懂「谁在干、干到哪、大概还要多久、卡在哪」；做完给一张像小票一样的账单。
 * 全是纯函数，界面只管摆。
 */
import type { AgentRole, TaskBill, TaskSession, TaskStep } from "./types";

export type LaneState = "done" | "working" | "next" | "stuck";

export interface TimelineRow {
  readonly key: string;
  readonly roleId?: string;
  /** 谁：员工名字；机器自己跑的检查写「自动检查」。 */
  readonly who: string;
  /** 在干什么（大白话）。 */
  readonly doing: string;
  readonly state: LaneState;
  /** 已经干了多久 / 一共用了多久。 */
  readonly time?: string;
  /** 大概还要多久（只有正在干的那一格有）。 */
  readonly eta?: string;
  /** 正在干的那一格：最新一步在干嘛；卡住那一格：卡在哪、要你做什么。 */
  readonly note?: string;
  /** 比平时久很多，可能卡住了。 */
  readonly slow?: boolean;
  /** 这一格没过、打回去重做了（后面已经接着修）。 */
  readonly bounced?: boolean;
}

const LANE_KINDS = new Set<TaskStep["kind"]>(["plan", "work", "gate", "review"]);

export function durationText(ms: number): string {
  const secs = Math.max(0, Math.round(ms / 1000));
  if (secs < 60) return `${secs} 秒`;
  const mins = Math.floor(secs / 60);
  if (mins < 60) return secs % 60 === 0 ? `${mins} 分钟` : `${mins} 分 ${secs % 60} 秒`;
  const hours = Math.floor(mins / 60);
  return mins % 60 === 0 ? `${hours} 小时` : `${hours} 小时 ${mins % 60} 分`;
}

function doingText(step: TaskStep, afterYourNote = false): string {
  const running = step.status === "running";
  if (step.kind === "plan") return running ? "在拆活" : "派好了";
  if (step.kind === "gate") {
    if (running) return "在跑自动检查";
    return step.status === "reject" ? "自动检查没过" : "自动检查过了";
  }
  if (step.kind === "review") {
    if (running) return "在检查";
    return step.status === "reject" ? "觉得还要改，打回去了" : "检查通过";
  }
  const fixing = /自己修第\s*(\d+)\s*次/.exec(step.title)?.[1];
  if (fixing) return running ? `在按检查意见修（第 ${fixing} 次）` : `按检查意见修好了（第 ${fixing} 次）`;
  if (afterYourNote) return running ? "在按你说的改" : "按你说的改好了";
  return running ? "在动手做" : "做好了";
}

/**
 * 这位员工做这类事平时要多久：取过去几次同一位、同一类步骤的中位数。
 * 不够 1 次就返回 null（第一次，估不准）。
 */
export function typicalMs(
  sessions: ReadonlyArray<TaskSession>,
  roleId: string | undefined,
  kind: TaskStep["kind"],
  excludeSessionId?: string,
  /** 只跟同一类活比：写三句话 9 秒，改代码要几分钟，混在一起会把改代码误报成「卡住了」。 */
  category?: TaskSession["category"],
): number | null {
  const samples: number[] = [];
  const ordered = [...sessions].sort((a, b) => b.updatedAt - a.updatedAt);
  for (const s of ordered) {
    if (s.id === excludeSessionId) continue;
    if (category && s.category !== category) continue;
    for (const step of s.steps) {
      if (step.kind !== kind || step.status === "running") continue;
      if ((step.roleId ?? "") !== (roleId ?? "")) continue;
      if (!step.durationMs || step.durationMs <= 0) continue;
      samples.push(step.durationMs);
    }
    if (samples.length >= 12) break;
  }
  if (samples.length === 0) return null;
  const sorted = samples.slice(0, 12).sort((a, b) => a - b);
  return sorted[Math.floor(sorted.length / 2)]!;
}

/** 「大概还要多久」：按平时用时减去已经过去的时间，往上取整到分钟。 */
export function etaText(typical: number | null, elapsedMs: number): { text: string; slow: boolean } {
  if (typical === null) return { text: "第一次做这类活，估不准", slow: false };
  const left = typical - elapsedMs;
  if (left > 45_000) return { text: `大概还要 ${Math.ceil(left / 60_000)} 分钟`, slow: false };
  // 超过平时的两倍、而且已经干了 3 分钟以上才说可能卡住；平时只要十几秒的活，慢一点不吓人。
  if (left > 0) return { text: "快好了", slow: false };
  // 已经过了平时的用时还说「快好了」会让人越等越慌：老实说慢一点。
  if (left > -typical || elapsedMs < 180_000) return { text: "比平时慢一点，还在做", slow: false };
  return { text: "比平时久，可能卡住了", slow: true };
}

/** 卡住时第一句话：卡在哪、要你做什么。 */
export function stuckNote(session: TaskSession): string {
  const lastReject = [...session.steps].reverse().find((s) => LANE_KINDS.has(s.kind) && s.status === "reject");
  if (lastReject?.kind === "gate") return "自动检查一直没过。点「告诉它怎么改」给它指个方向。";
  if (lastReject?.kind === "review") return "检查的同事觉得还没做好。看看它的意见，再告诉它怎么改。";
  return "停下来等你说怎么办。";
}

function roleFor(roles: ReadonlyArray<AgentRole>, layer: AgentRole["layer"]): AgentRole | undefined {
  return roles.find((r) => r.layer === layer && r.enabled !== false);
}

/**
 * 团队时间线：一格一位员工的一个动作，从上往下按时间排。
 * 还在干时，后面没轮到的人也摆出来（灰色「等着」），让人知道还有几步。
 */
export function teamTimeline(
  session: TaskSession,
  sessions: ReadonlyArray<TaskSession>,
  roles: ReadonlyArray<AgentRole>,
  now: number,
): TimelineRow[] {
  const steps = session.steps.filter((s) => LANE_KINDS.has(s.kind));
  const paused = session.status === "paused";
  const lastReject = paused ? [...steps].reverse().find((s) => s.status === "reject") : undefined;
  const revisedAt = session.steps.filter((s) => s.kind === "user" && s.title === "你指出要改的地方").map((s) => s.at);
  const afterNote = (step: TaskStep) => revisedAt.some((t) => t <= step.at);
  const rows: TimelineRow[] = steps.map((step) => {
    const who = step.roleName ?? (step.kind === "gate" ? "自动检查" : "员工");
    if (step.status === "running") {
      const elapsed = Math.max(0, now - step.at);
      const typical = typicalMs(sessions, step.roleId, step.kind, session.id, session.category);
      // 自动检查一般很快，也没记过用时：不说「估不准」吓人。
      const eta = typical === null && step.kind === "gate" ? null : etaText(typical, elapsed);
      const lines = step.content.split("\n").filter(Boolean);
      const live = lines.length > 1 ? lines[lines.length - 1] : undefined;
      return {
        key: step.id,
        ...(step.roleId ? { roleId: step.roleId } : {}),
        who,
        doing: doingText(step, afterNote(step)),
        state: "working",
        time: `已经 ${durationText(elapsed)}`,
        ...(eta ? { eta: eta.text } : {}),
        ...(live ? { note: live } : {}),
        ...(eta?.slow ? { slow: true } : {}),
      };
    }
    const stuck = lastReject !== undefined && step.id === lastReject.id;
    return {
      key: step.id,
      ...(step.roleId ? { roleId: step.roleId } : {}),
      who,
      doing: doingText(step, afterNote(step)),
      state: stuck ? "stuck" : "done",
      ...(step.durationMs ? { time: `用了 ${durationText(step.durationMs)}` } : {}),
      ...(stuck ? { note: stuckNote(session) } : {}),
      ...(step.status === "reject" && !stuck ? { bounced: true } : {}),
    };
  });

  if (session.status === "running" && session.relay) {
    // 接力：按每块活算后面还有谁要上场。
    session.relay.pieces.forEach((piece, i) => {
      const mine = steps.filter((s) => s.piece === i);
      const lastWork = mine.map((s) => s.kind).lastIndexOf("work");
      const lastReview = mine.map((s) => s.kind).lastIndexOf("review");
      if (lastWork < 0) {
        rows.push({ key: `next-work-${i}`, roleId: piece.workerId, who: piece.workerName, doing: "等着动手", state: "next" });
      }
      if (lastReview < lastWork || lastWork < 0) {
        rows.push({ key: `next-review-${i}`, roleId: piece.checkerId, who: piece.checkerName, doing: "等着检查", state: "next" });
      }
    });
  } else if (session.status === "running" && session.category !== "chat") {
    const has = (k: TaskStep["kind"]) => steps.some((s) => s.kind === k);
    const exec = roleFor(roles, "execute");
    const review = roleFor(roles, "review");
    if (!has("work")) {
      rows.push({ key: "next-work", ...(exec ? { roleId: exec.id } : {}), who: session.routing?.roleName ?? exec?.name ?? "执行", doing: "等着动手", state: "next" });
    }
    // 返修时质检还要再看一遍：最后一次检查在最后一次动手之前，就把它摆在后面等着。
    const lastIndex = (k: TaskStep["kind"]) => steps.map((s) => s.kind).lastIndexOf(k);
    if (review && (!has("review") || lastIndex("review") < lastIndex("work"))) {
      rows.push({ key: "next-review", roleId: review.id, who: review.name, doing: "等着检查", state: "next" });
    }
  }
  return rows;
}

/** 首页「最近一件事」：在干的 > 等你处理的 > 最近更新的。 */
export function latestSession(sessions: ReadonlyArray<TaskSession>): TaskSession | null {
  const running = sessions.filter((s) => s.status === "running");
  const needs = sessions.filter((s) => s.status === "waiting_approval" || s.status === "paused");
  const pool = running.length > 0 ? running : needs.length > 0 ? needs : sessions;
  return [...pool].sort((a, b) => b.updatedAt - a.updatedAt)[0] ?? null;
}

export function lastBill(session: TaskSession): TaskBill | null {
  const step = [...session.steps].reverse().find((s) => s.bill || s.receipt?.bill);
  return step?.bill ?? step?.receipt?.bill ?? null;
}

function money(n: number): string {
  if (n <= 0) return "0 元";
  if (n < 0.01) return "不到 1 分钱";
  if (n < 1) return `${(n * 100).toFixed(0)} 分钱`;
  return `${n.toFixed(2)} 元`;
}

export interface BillLine {
  readonly label: string;
  readonly value: string;
}

/**
 * 事后账单：像小票一样几行。
 * 按次付费的写实际花了多少；订阅的写「包月里，相当于 X」；算不出就写「算不出」，不编数字。
 */
export function billLines(bill: TaskBill, session: TaskSession): BillLine[] {
  const who = Array.from(
    new Set(session.steps.filter((s) => LANE_KINDS.has(s.kind) && s.roleName).map((s) => s.roleName!)),
  );
  let cost: string;
  if (bill.billingMode === "demo") cost = "演练，没花钱";
  else if (bill.missingTokens && bill.apiCostCny <= 0) cost = "包月里，这次算不出相当于多少";
  else if (bill.billingMode === "api") cost = money(bill.apiCostCny);
  else if (bill.billingMode === "subscription") cost = `包月里，相当于 ${money(bill.subEquivalentCny)}`;
  // 一部分走接口按次付费、一部分在包月里：只说真花出去的钱，包月那部分本来就不另收。
  else cost = `${money(bill.apiCostCny)}（包月那部分不另花钱）`;
  const lines: BillLine[] = [];
  if (who.length > 0) lines.push({ label: "谁干的", value: who.join("、") });
  lines.push({ label: "用时", value: durationText(bill.durationMs) });
  lines.push({ label: "花费", value: cost });
  lines.push({
    label: "改了几轮",
    value: bill.reworkCount > 0 ? `${bill.reworkCount} 轮（检查拦下后自己修好）` : "一次就过",
  });
  if (bill.changedFileCount > 0) lines.push({ label: "动了几个文件", value: `${bill.changedFileCount} 个` });
  return lines;
}

/** 账单底部一句累计：今天一共花了多少。 */
export function billTotalLine(bill: TaskBill): string | null {
  if (bill.billingMode === "demo") return null;
  const parts: string[] = [];
  if (bill.todayApiCostCny > 0) parts.push(`今天一共花了 ${money(bill.todayApiCostCny)}`);
  if (bill.todaySubEquivalentCny > 0) parts.push(`包月今天相当于用了 ${money(bill.todaySubEquivalentCny)}`);
  return parts.length > 0 ? parts.join("，") : null;
}
