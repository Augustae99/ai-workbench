/**
 * 接力在界面上怎么摆：三个座位（Claude / DeepSeek / Codex）谁亮、一句话说现在在干嘛、交给你的结果是什么。
 * 全是纯函数，界面只管画。
 */
import { findHowTo, withoutHowTo } from "./delivery";
import { teamTimeline } from "./timeline";
import type { AgentRole, TaskSession, TaskStep } from "./types";

export type SeatKey = "lead" | "deepseek" | "codex";
export type SeatState = "idle" | "active" | "done" | "stuck" | "off";

export interface SeatView {
  readonly key: SeatKey;
  /** 给人看的名字：Claude / DeepSeek / Codex。 */
  readonly name: string;
  /** 这位负责什么。 */
  readonly job: string;
  readonly roleId?: string;
  readonly state: SeatState;
  /** 这次在替 Codex 干后端的活。 */
  readonly standIn?: boolean;
  /** 还没接上。 */
  readonly absent?: boolean;
}

const SEAT_TEXT: Record<SeatKey, { name: string; job: string }> = {
  lead: { name: "Claude", job: "拆活" },
  deepseek: { name: "DeepSeek", job: "复杂的活" },
  codex: { name: "Codex", job: "后端的活" },
};

const isDeepSeek = (runner: string) => runner === "deepseek-api" || runner === "dsh-cli";

export function seatOfRole(role: Pick<AgentRole, "id" | "layer" | "runner"> | undefined, leadId?: string): SeatKey {
  if (!role) return "deepseek";
  // 定时任务没人在旁边，由 DeepSeek 接口拆活：坐的还是 DeepSeek 那个位子。
  if (role.id === leadId || (!leadId && role.layer === "lead")) return isDeepSeek(role.runner) ? "deepseek" : "lead";
  if (role.runner === "codex-cli" || role.runner === "openai-api") return "codex";
  return "deepseek";
}

const WORK_KINDS = new Set<TaskStep["kind"]>(["plan", "work", "review"]);

/**
 * 三个座位。crew 是现在能用的三位（首页用）；session 给了就按这次任务里谁干了什么来亮灯。
 */
export function relaySeats(input: {
  readonly roles: ReadonlyArray<AgentRole>;
  readonly lead?: AgentRole | null;
  readonly deepseek?: AgentRole | null;
  readonly codex?: AgentRole | null;
  readonly session?: TaskSession | null;
}): SeatView[] {
  const { session } = input;
  const leadId = session?.relay?.leadId ?? input.lead?.id;
  const roleOf = (id?: string) => input.roles.find((r) => r.id === id);
  const seatOfStep = (s: TaskStep): SeatKey | null => {
    if (!WORK_KINDS.has(s.kind) || !s.roleId) return null;
    return seatOfRole(roleOf(s.roleId) ?? { id: s.roleId, layer: s.kind === "plan" ? "lead" : "execute", runner: "demo" }, leadId);
  };
  const steps = session ? session.steps.filter((s) => seatOfStep(s) !== null) : [];
  const standIn = Boolean(session?.relay?.pieces.some((p) => p.standIn));
  // 卡住、出错、停下、上次没做完：最后没做完的那位不能显示「完成」。
  const stopped = session?.status === "paused" || session?.status === "error" || session?.status === "cancelled";
  const lastReject = stopped ? [...steps].reverse().find((s) => s.status === "reject") : undefined;

  const all = (["lead", "deepseek", "codex"] as const).map((key) => {
    const mine = steps.filter((s) => seatOfStep(s) === key);
    const role = key === "lead" ? input.lead : key === "deepseek" ? input.deepseek : input.codex;
    const firstMine = mine[0];
    const roleId = role?.id ?? firstMine?.roleId;
    const absent = key === "codex" && !role && mine.length === 0;
    const planned =
      (key === "lead" && !isDeepSeek(roleOf(leadId)?.runner ?? "")) ||
      !session?.relay ||
      session.relay.pieces.some(
        (p) => seatOfRole(roleOf(p.workerId), leadId) === key || seatOfRole(roleOf(p.checkerId), leadId) === key,
      );
    let state: SeatState = "idle";
    if (session) {
      if (mine.some((s) => s.status === "running")) state = "active";
      else if (lastReject && seatOfStep(lastReject) === key) state = "stuck";
      else if (mine.length > 0) state = "done";
      else state = (session.status === "running" && planned) || waitingAnswer(session) ? "idle" : "off";
    }
    if (absent) state = "off";
    return {
      key,
      ...SEAT_TEXT[key],
      ...(roleId ? { roleId } : {}),
      state,
      ...(key === "deepseek" && standIn ? { standIn: true } : {}),
      ...(absent ? { absent: true } : {}),
    };
  });
  // 没接上的不摆出来：接了谁就显示谁。
  return all.filter((seat) => !seat.absent);
}

/** 接力条下面那一句：现在谁在干什么、大概还要多久；卡住时说要你做什么。 */
export function relayLine(
  session: TaskSession,
  sessions: ReadonlyArray<TaskSession>,
  roles: ReadonlyArray<AgentRole>,
  now: number,
): { readonly text: string; readonly eta?: string; readonly slow?: boolean } {
  if (session.status === "running") {
    const rows = teamTimeline(session, sessions, roles, now).filter((r) => r.state === "working");
    if (rows.length === 0) {
      // 没人在干：要么还没开始，要么在两步之间（跑自动检查、交接）。
      if (session.steps.some((s) => s.kind === "work")) return { text: "在交接下一步" };
      return { text: "准备开工" };
    }
    // 用上面头像的名字（Claude / DeepSeek / Codex）说，不用员工表里的「总控」「执行」。
    const leadId = session.relay?.leadId;
    const say = (r: (typeof rows)[number]) => {
      if (!r.roleId) return r.doing; // 机器自己跑的检查：「在跑自动检查」就够了
      const role = roles.find((x) => x.id === r.roleId);
      return `${role ? SEAT_TEXT[seatOfRole(role, leadId)].name : r.who} ${r.doing}`;
    };
    if (rows.length > 1) return { text: rows.map(say).join("，") };
    const row = rows[0]!;
    return { text: say(row), ...(row.eta ? { eta: row.eta } : {}), ...(row.slow ? { slow: true } : {}) };
  }
  if (session.status === "paused") return { text: "卡住了，等你说怎么改" };
  if (session.status === "waiting_approval") return { text: "做好了，等你收下" };
  if (session.status === "done") return { text: waitingAnswer(session) ? "想先问你一句" : session.category === "chat" ? "答完了" : "收下了" };
  if (session.status === "cancelled") return { text: "停下了" };
  return { text: "出错停下了" };
}

export interface ResultView {
  /** answer：总指挥直接答；text：写出来的东西；files：改了文件；stuck：卡住了；ask：开工前先问你；none：还没有。 */
  readonly kind: "answer" | "text" | "files" | "stuck" | "ask" | "none";
  readonly text: string;
  /** 改文件的活：怎么看到。 */
  readonly howTo: string | null;
  readonly files: ReadonlyArray<string>;
}

function lastStep(session: TaskSession, pick: (s: TaskStep) => boolean): TaskStep | undefined {
  return [...session.steps].reverse().find(pick);
}

/** 交给你的结果。新接力读 relay.result；以前的任务读旧的汇总和产出。 */
export function resultOf(session: TaskSession): ResultView {
  const files = session.deliveredFiles ?? session.touchedFiles ?? [];
  if (session.status === "paused" || session.status === "error" || session.status === "cancelled") {
    const alert = lastStep(session, (s) => s.kind === "alert");
    const text =
      session.status === "paused" && alert
        ? alert.content
        : session.status === "cancelled"
          ? "你点了停止，这次没动你的项目。"
          : alert?.content || "这次没做完。";
    return { kind: "stuck", text, howTo: null, files };
  }
  if (session.status === "running") return { kind: "none", text: "", howTo: null, files: [] };

  const relay = session.relay;
  if (relay?.questions?.length && session.status === "done") return { kind: "ask", text: "", howTo: null, files: [] };
  if (relay) {
    const text = relay.result ?? "";
    if (relay.mode === "answer") return { kind: "answer", text, howTo: null, files: [] };
    if (relay.mode === "write") return { kind: "text", text, howTo: null, files: [] };
    return { kind: "files", text: withoutHowTo(text), howTo: findHowTo(text), files };
  }
  // 以前的任务：汇总在 summary，写东西的活正文在最后一次产出里。
  const summary = lastStep(session, (s) => s.kind === "summary" && !s.id.endsWith("-merged") && !s.id.endsWith("-rollback"))?.content ?? "";
  const work = lastStep(session, (s) => s.kind === "work" && s.status !== "running")?.content ?? "";
  if (session.category === "chat") return { kind: "answer", text: work || summary, howTo: null, files: [] };
  if (session.category === "content") return { kind: "text", text: work || summary, howTo: null, files: [] };
  return { kind: "files", text: withoutHowTo(summary), howTo: findHowTo(summary), files };
}

export type BadgeTone = "accent" | "ok" | "warn" | "danger" | "muted";

/** 任务列表里那个小标签。 */
export function sessionBadge(session: TaskSession): { readonly text: string; readonly tone: BadgeTone } {
  switch (session.status) {
    case "running":
      return { text: "在做", tone: "accent" };
    case "waiting_approval":
      return { text: "等你收下", tone: "ok" };
    case "paused":
      return { text: "卡住了", tone: "warn" };
    case "done":
      if (waitingAnswer(session)) return { text: "等你选", tone: "accent" };
      return { text: session.category === "chat" ? "答完了" : "收下了", tone: "muted" };
    case "cancelled":
      return { text: "停了", tone: "muted" };
    default:
      return { text: "出错了", tone: "danger" };
  }
}

/** 开工前问了你、还没答。 */
export function waitingAnswer(session: TaskSession): boolean {
  return session.status === "done" && Boolean(session.relay?.questions?.length);
}

/** 任务列表分组：要你看的、在做的、以前的。 */
export function groupSessions(sessions: ReadonlyArray<TaskSession>): {
  readonly pinned: TaskSession[];
  readonly needsYou: TaskSession[];
  readonly running: TaskSession[];
  readonly earlier: TaskSession[];
  readonly archived: TaskSession[];
} {
  const all = [...sessions].sort((a, b) => b.updatedAt - a.updatedAt);
  // 归档的不出现在上面三堆；在干的活不会被归档（服务器拦着），万一有也照常显示。
  const live = all.filter((s) => !s.archived || s.status === "running");
  // 置顶的只出现在最上面那一堆，不在下面重复。
  const byTime = live.filter((s) => !s.pinned);
  return {
    pinned: live.filter((s) => s.pinned),
    archived: all.filter((s) => s.archived && s.status !== "running"),
    needsYou: byTime.filter((s) => s.status === "waiting_approval" || s.status === "paused" || waitingAnswer(s)),
    running: byTime.filter((s) => s.status === "running"),
    earlier: byTime.filter(
      (s) => s.status !== "waiting_approval" && s.status !== "paused" && s.status !== "running" && !waitingAnswer(s),
    ),
  };
}

/**
 * 你后来说的话怎么显示。以前「按问题再试一次」会把检查意见原文（REJECT、给机器读的 JSON）塞进你的话里，
 * 气泡里只留一句人话。
 */
export function askText(content: string): string {
  if (/按上次检查提出的问题修好/.test(content)) return "按检查的意见再试一次";
  const lines = content
    .split("\n")
    .filter((line) => !/^\s*\{\s*"criteria"/.test(line) && !/^\s*(\d+\.\s*)?(PASS|REJECT)\s*$/i.test(line))
    .filter((line) => line.trim());
  // 只说了一句：不带「1.」编号。
  if (lines.length === 1) return lines[0]!.replace(/^\s*1\.\s*/, "").trim();
  return lines.join("\n").trim();
}

export type CheckState = "todo" | "checking" | "pass" | "fail";

export interface PieceView {
  readonly task: string;
  readonly worker: string;
  readonly checker: string;
  /** 正在干：它写到哪了（只有能读到的时候才有）。 */
  readonly live: string | null;
  /** 正在干：干到第几步、在干嘛。 */
  readonly doing: string | null;
  readonly items: ReadonlyArray<{ readonly text: string; readonly state: CheckState; readonly note?: string }>;
}

/** 这次检查真给出了结论（PASS / REJECT 或逐条结果）；出错、没答、只想去翻文件的不算。 */
function hasVerdict(step: TaskStep): boolean {
  return /^\s*\**\s*(PASS|REJECT)\b/im.test(step.content) || /"criteria"\s*:/.test(step.content);
}

/** 检查结论最后那行 {"criteria":[{"text","pass","note"}]}：逐条的过没过。 */
export function checkResults(content: string): Array<{ text: string; pass: boolean; note?: string }> | null {
  const line = [...content.split("\n")].reverse().find((l) => /^\s*\{\s*"criteria"/.test(l));
  if (!line) return null;
  try {
    const parsed = JSON.parse(line.trim()) as { criteria?: Array<{ text?: unknown; pass?: unknown; note?: unknown }> };
    if (!Array.isArray(parsed.criteria)) return null;
    return parsed.criteria.map((c) => ({
      text: typeof c.text === "string" ? c.text : "",
      pass: c.pass === true,
      ...(typeof c.note === "string" && c.note ? { note: c.note } : {}),
    }));
  } catch {
    return null;
  }
}

/**
 * 每一块活：谁在做、它写到哪了、要做到的那几条各自过没过。
 * 干活时几条是空圈；检查时转圈；查完逐条打勾或打叉，没过的写一句为什么。
 */
export function pieceViews(session: TaskSession, roles: ReadonlyArray<AgentRole> = []): PieceView[] {
  const relay = session.relay;
  if (!relay || relay.mode === "answer") return [];
  // 用头像的名字（DeepSeek / Codex）说谁做谁查，不用员工表里的「执行」「质检位」。
  const nameOf = (id: string, fallback: string) => {
    const role = roles.find((r) => r.id === id);
    return role ? SEAT_TEXT[seatOfRole(role, relay.leadId)].name : fallback;
  };
  return relay.pieces.map((p, i) => {
    const mine = session.steps.filter((s) => s.piece === i);
    const work = [...mine].reverse().find((s) => s.kind === "work");
    const review = [...mine].reverse().find((s) => s.kind === "review");
    // 返修时：最后一次检查在最后一次干活之前，那次的结论已经过期，重新算「还没查」。
    const reviewFresh = review && (!work || review.at >= work.at) ? review : undefined;
    const results = reviewFresh && reviewFresh.status !== "running" ? checkResults(reviewFresh.content) : null;
    const items = p.criteria.map((text, j) => {
      // 检查没跑完（出错、没答出字）：不算没过，还是空圈。
      if (!reviewFresh || (reviewFresh.status !== "running" && !hasVerdict(reviewFresh))) return { text, state: "todo" as const };
      if (reviewFresh.status === "running") return { text, state: "checking" as const };
      const r = results?.[j];
      if (r) return { text, state: r.pass ? ("pass" as const) : ("fail" as const), ...(r.note && !r.pass ? { note: r.note } : {}) };
      return { text, state: reviewFresh.status === "pass" ? ("pass" as const) : ("fail" as const) };
    });
    const working = work?.status === "running";
    const worker = nameOf(p.workerId, p.workerName);
    const checker = nameOf(p.checkerId, p.checkerName);
    return {
      task: p.task,
      worker,
      checker: checker === worker ? `另一位 ${checker}` : checker,
      live: working && work?.live ? work.live : null,
      doing: working && work?.content ? work.content : null,
      items,
    };
  });
}

export interface HomeCard {
  readonly id: string;
  readonly title: string;
  /** 成果开头一小段。 */
  readonly excerpt: string;
  readonly waiting: boolean;
}

export interface HomeView {
  /** 最近交来的几样成果（等你收下的排前面）。 */
  readonly recent: ReadonlyArray<HomeCard>;
  /** 这周：交了几样、它们一共干了多久、花了多少钱。都是记下来的真数，不估「帮你省了多少」。 */
  readonly week: { readonly delivered: number; readonly workMs: number; readonly costCny: number } | null;
  /** 你常说的话：说过两次以上的排前面，不够就用最近说过的，最多 3 句。 */
  readonly phrases: ReadonlyArray<string>;
}

function firstAsk(session: TaskSession): string {
  return (session.steps.find((s) => s.kind === "user")?.content ?? session.title).trim();
}

function excerptOf(session: TaskSession): string {
  const r = resultOf(session);
  const text = (r.text || (r.kind === "files" ? `改好了 ${r.files.length} 个文件` : ""))
    .replace(/[#>*`_-]+/g, " ")
    .replace(/\s+/g, " ")
    .trim();
  return text.length > 60 ? `${text.slice(0, 60)}…` : text;
}

/** 本周一 0 点（按本机时间）。 */
export function weekStart(now: number): number {
  const d = new Date(now);
  const day = (d.getDay() + 6) % 7;
  d.setHours(0, 0, 0, 0);
  return d.getTime() - day * 86_400_000;
}

export function homeView(sessions: ReadonlyArray<TaskSession>, now: number): HomeView {
  const delivered = sessions.filter(
    (s) => (s.status === "waiting_approval" || (s.status === "done" && !waitingAnswer(s))) && resultOf(s).kind !== "none",
  );
  const recent = delivered
    .filter((s) => !s.archived)
    .sort((a, b) => Number(b.status === "waiting_approval") - Number(a.status === "waiting_approval") || b.updatedAt - a.updatedAt)
    .slice(0, 3)
    .map((s) => ({ id: s.id, title: s.title, excerpt: excerptOf(s), waiting: s.status === "waiting_approval" }));

  const since = weekStart(now);
  const thisWeek = delivered.filter((s) => s.updatedAt >= since);
  let workMs = 0;
  let costCny = 0;
  for (const s of thisWeek) {
    for (const step of s.steps) {
      if (step.kind === "bill" && step.bill) {
        workMs += step.bill.durationMs;
        costCny += step.bill.apiCostCny;
      }
    }
  }
  const week = thisWeek.length > 0 ? { delivered: thisWeek.length, workMs, costCny } : null;

  const counts = new Map<string, { text: string; n: number; at: number }>();
  for (const s of sessions) {
    const text = firstAsk(s);
    // 停掉的、只是「再试一次」「继续」这种接话的，不算你常说的。
    if (!text || text.length > 80 || s.status === "cancelled" || /^(再试一次|再来一次|重试|继续|好的?|可以)[。.!！]?$/.test(text.trim())) continue;
    const key = text.replace(/[\s，。,.!！?？]+/g, "");
    const cur = counts.get(key);
    counts.set(key, { text: cur && cur.at > s.createdAt ? cur.text : text, n: (cur?.n ?? 0) + 1, at: Math.max(cur?.at ?? 0, s.createdAt) });
  }
  const phrases = [...counts.values()]
    .sort((a, b) => Number(b.n >= 2) - Number(a.n >= 2) || b.n - a.n || b.at - a.at)
    .slice(0, 3)
    .map((p) => p.text);

  return { recent, week, phrases };
}

/**
 * 搜任务：标题、你说过的话、交来的结果里找。空格隔开的几个词都得出现（不分大小写）。
 * 归档的也搜。按最近更新排。
 */
export function searchSessions(sessions: ReadonlyArray<TaskSession>, query: string): TaskSession[] {
  const terms = query.toLowerCase().split(/\s+/).filter(Boolean);
  if (terms.length === 0) return [];
  return [...sessions]
    .filter((s) => {
      const hay = [s.title, ...s.steps.filter((x) => x.kind === "user").map((x) => x.content), resultOf(s).text]
        .join("\n")
        .toLowerCase();
      return terms.every((t) => hay.includes(t));
    })
    .sort((a, b) => b.updatedAt - a.updatedAt);
}
