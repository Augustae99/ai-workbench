/**
 * 定时任务：做过一次觉得好的活，让它到点自己再做一遍（每天 / 工作日 / 每周）。
 * - 放在原来那个工作区里，结果进「等你看」，要你点收下，不会自己收下；
 * - 没人在旁边：只交给填了 Key 的 AI（DeepSeek 接口拆活、干活、检查），不用 Claude 的登录；
 * - 只写东西给你看，不改文件；
 * - 工作台开着才会到点开工；错过的当天打开时补一次，隔天的不补。
 * 纯函数，前后端共用。
 */
import type { TaskSession } from "./types";

export type RoutineRepeat = "day" | "weekday" | "week";

export interface RoutineSchedule {
  readonly repeat: RoutineRepeat;
  /** 24 小时制 "09:00"。 */
  readonly time: string;
  /** repeat = week 时：0 = 周日 … 6 = 周六。 */
  readonly weekday?: number;
}

export interface Routine {
  readonly id: string;
  readonly title: string;
  /** 到点发出去的那句话。 */
  readonly prompt: string;
  readonly schedule: RoutineSchedule;
  /** 放在哪个工作区；没写的算「工作」。 */
  readonly workspaceId?: string;
  readonly enabled: boolean;
  readonly createdAt: number;
  readonly lastRunAt?: number;
  /** 最近一次开工的任务。 */
  readonly lastSessionId?: string;
  /** 从哪条任务「定时再做」来的。 */
  readonly fromSession?: string;
}

export const MAX_ROUTINES = 20;
export const ROUTINE_TITLE_MAX = 24;
export const ROUTINE_PROMPT_MAX = 2000;

export const REPEAT_LABEL: Record<RoutineRepeat, string> = { day: "每天", weekday: "工作日", week: "每周" };
export const WEEKDAY_LABEL = ["日", "一", "二", "三", "四", "五", "六"] as const;

export function isValidTime(time: unknown): time is string {
  return typeof time === "string" && /^([01]\d|2[0-3]):[0-5]\d$/.test(time);
}

/** 清洗提交上来的时间安排；坏数据返回 null。 */
export function normalizeSchedule(value: unknown): RoutineSchedule | null {
  if (!value || typeof value !== "object") return null;
  const v = value as Record<string, unknown>;
  if (v.repeat !== "day" && v.repeat !== "weekday" && v.repeat !== "week") return null;
  if (!isValidTime(v.time)) return null;
  if (v.repeat === "week") {
    const wd = Number(v.weekday);
    if (!Number.isInteger(wd) || wd < 0 || wd > 6) return null;
    return { repeat: "week", time: v.time, weekday: wd };
  }
  return { repeat: v.repeat, time: v.time };
}

/** 给人看：「每天 9:00」「工作日 9:00」「每周一 9:30」。 */
export function scheduleLabel(s: RoutineSchedule): string {
  const [h, m] = s.time.split(":");
  const time = `${Number(h)}:${m}`;
  if (s.repeat === "week") return `每周${WEEKDAY_LABEL[s.weekday ?? 1]} ${time}`;
  return `${REPEAT_LABEL[s.repeat]} ${time}`;
}

function runsOn(s: RoutineSchedule, day: Date): boolean {
  const wd = day.getDay();
  if (s.repeat === "day") return true;
  if (s.repeat === "weekday") return wd >= 1 && wd <= 5;
  return wd === (s.weekday ?? 1);
}

/** 今天（按本机时间）该开工的那个时刻；今天不该开工就是 null。 */
export function slotToday(s: RoutineSchedule, now: number): number | null {
  const day = new Date(now);
  if (!runsOn(s, day)) return null;
  const [h, m] = s.time.split(":").map(Number);
  day.setHours(h ?? 0, m ?? 0, 0, 0);
  return day.getTime();
}

/** 下一次开工时间（最多往后看 8 天）。 */
export function nextRunAt(s: RoutineSchedule, now: number): number | null {
  for (let i = 0; i < 8; i += 1) {
    const day = new Date(now);
    day.setDate(day.getDate() + i);
    if (i > 0) day.setHours(0, 0, 0, 0);
    const slot = slotToday(s, day.getTime());
    if (slot !== null && slot > now) return slot;
  }
  return null;
}

/** 给人看下一次：「今天 18:00」「明天 9:00」「周一 9:30」。 */
export function nextRunLabel(s: RoutineSchedule, now: number): string {
  const at = nextRunAt(s, now);
  if (at === null) return "";
  const d = new Date(at);
  const time = `${d.getHours()}:${String(d.getMinutes()).padStart(2, "0")}`;
  const today = new Date(now);
  today.setHours(0, 0, 0, 0);
  const days = Math.round((new Date(d).setHours(0, 0, 0, 0) - today.getTime()) / 86_400_000);
  if (days === 0) return `今天 ${time}`;
  if (days === 1) return `明天 ${time}`;
  return `周${WEEKDAY_LABEL[d.getDay()]} ${time}`;
}

/** 到点了没：今天的时刻已过、今天还没跑过、建好之后才到的点。错过的只在当天补一次。 */
export function isDue(r: Routine, now: number): boolean {
  if (!r.enabled) return false;
  const slot = slotToday(r.schedule, now);
  if (slot === null || slot > now) return false;
  return (r.lastRunAt ?? 0) < slot && r.createdAt <= slot + 60_000;
}

/**
 * 电脑没开错过的那一次（今天之前、最近 7 天里最后一个该做没做的点）。
 * 今天的点交给 isDue 补；更早的不自己补，只告诉你「哪次没做」，你点「现在做一次」才做。
 */
export function missedSlot(r: Routine, now: number): number | null {
  if (!r.enabled) return null;
  const today = new Date(now);
  today.setHours(0, 0, 0, 0);
  const todaySlot = slotToday(r.schedule, now);
  // 今天已经做过（或今天的点还会自己补）就不提以前的。
  if ((r.lastRunAt ?? 0) >= today.getTime()) return null;
  if (todaySlot !== null && todaySlot <= now) return null;
  for (let i = 1; i <= 7; i += 1) {
    const day = new Date(today);
    day.setDate(day.getDate() - i);
    const slot = slotToday(r.schedule, day.getTime());
    if (slot === null) continue;
    if (r.createdAt > slot + 60_000) return null;
    return (r.lastRunAt ?? 0) < slot ? slot : null;
  }
  return null;
}

/** 「昨天 9:00」「周一 9:30」 */
export function slotLabel(slot: number, now: number): string {
  const d = new Date(slot);
  const time = `${d.getHours()}:${String(d.getMinutes()).padStart(2, "0")}`;
  const today = new Date(now);
  today.setHours(0, 0, 0, 0);
  const days = Math.round((today.getTime() - new Date(slot).setHours(0, 0, 0, 0)) / 86_400_000);
  if (days === 1) return `昨天 ${time}`;
  return `周${WEEKDAY_LABEL[d.getDay()]} ${time}`;
}

/** 到点发出去的话：标明没人在旁边，别问问题，直接给结果。 */
export function routinePrompt(r: Pick<Routine, "prompt">): string {
  return `${r.prompt}\n\n（这是到点自动开工的定时任务，没人在旁边：不要问问题，直接做；只写出来给人看，不改文件；结果写简短。）`;
}

/** 「定时再做」：拿这条任务最开始你说的那句话（接着说的那些不算）。 */
export function routineSeed(session: TaskSession): { title: string; prompt: string } | null {
  const first = session.steps.find((s) => s.kind === "user");
  const prompt = first?.content.trim().slice(0, ROUTINE_PROMPT_MAX) ?? "";
  if (!prompt) return null;
  return { title: session.title.trim().slice(0, ROUTINE_TITLE_MAX) || prompt.slice(0, ROUTINE_TITLE_MAX), prompt };
}

/** 坏数据丢掉。 */
export function readRoutines(raw: unknown): Routine[] {
  if (!Array.isArray(raw)) return [];
  const out: Routine[] = [];
  for (const r of raw) {
    const v = r as Partial<Routine>;
    const schedule = normalizeSchedule(v?.schedule);
    if (typeof v?.id !== "string" || typeof v.prompt !== "string" || !v.prompt.trim() || !schedule) continue;
    out.push({
      id: v.id,
      title: typeof v.title === "string" && v.title.trim() ? v.title.trim().slice(0, ROUTINE_TITLE_MAX) : v.prompt.slice(0, ROUTINE_TITLE_MAX),
      prompt: v.prompt.slice(0, ROUTINE_PROMPT_MAX),
      schedule,
      enabled: v.enabled !== false,
      createdAt: typeof v.createdAt === "number" ? v.createdAt : 0,
      ...(typeof v.workspaceId === "string" ? { workspaceId: v.workspaceId } : {}),
      ...(typeof v.lastRunAt === "number" ? { lastRunAt: v.lastRunAt } : {}),
      ...(typeof v.lastSessionId === "string" ? { lastSessionId: v.lastSessionId } : {}),
      ...(typeof v.fromSession === "string" ? { fromSession: v.fromSession } : {}),
    });
  }
  return out.slice(0, MAX_ROUTINES);
}

/** 这个工作区里的定时任务（没写工作区的算「工作」）。 */
export function routinesIn(list: ReadonlyArray<Routine>, workspaceId: string, mainId = "main"): Routine[] {
  return list.filter((r) => (r.workspaceId ?? mainId) === workspaceId);
}
