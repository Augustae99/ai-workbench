import { isDue, readRoutines, routinePrompt, type Routine } from "../shared/routines";
import type { TaskSession } from "../shared/types";
import { dispatchUserTask } from "./dispatcher";
import { readRoutineList, writeRoutineList } from "./store";

/**
 * 定时任务的闹钟：工作台开着时每 30 秒看一眼，到点的就开工（走同一套接力，见 runRelay 的 routineId）。
 * 开工前先记下「跑过了」，这次失败也不会一直重试；结果进「等你看」，要你点收下。
 */

export type RoutineRunResult =
  | { readonly ok: true; readonly sessionId: string }
  | { readonly ok: false; readonly message: string };

export interface RoutineHooks {
  readonly emit?: (session: TaskSession) => void;
  readonly onChange?: () => void;
}

const inFlight = new Set<string>();

function patchRoutine(id: string, patch: Partial<Routine>) {
  writeRoutineList(readRoutines(readRoutineList()).map((r) => (r.id === id ? { ...r, ...patch } : r)));
}

/** 开工一次（到点了，或你点了「现在做一次」）。开出任务就返回，不等它做完。 */
export function runRoutine(routine: Routine, hooks: RoutineHooks = {}, now = Date.now()): Promise<RoutineRunResult> {
  if (inFlight.has(routine.id)) return Promise.resolve({ ok: false, message: "上一次还在做。" });
  inFlight.add(routine.id);
  patchRoutine(routine.id, { lastRunAt: now });
  return new Promise((resolve) => {
    let settled = false;
    const done = (r: RoutineRunResult) => {
      if (settled) return;
      settled = true;
      resolve(r);
    };
    dispatchUserTask(routine.prompt, {
      aiPrompt: routinePrompt(routine),
      routineId: routine.id,
      title: routine.title,
      ...(routine.workspaceId ? { workspaceId: routine.workspaceId } : {}),
      ...(hooks.emit ? { emit: hooks.emit } : {}),
      onSessionCreated: (session) => {
        patchRoutine(routine.id, { lastSessionId: session.id });
        hooks.onChange?.();
        done({ ok: true, sessionId: session.id });
      },
    })
      .then((session) => done({ ok: true, sessionId: session.id }))
      .catch((error: unknown) => done({ ok: false, message: error instanceof Error ? error.message : "没做成。" }))
      .finally(() => {
        inFlight.delete(routine.id);
        hooks.onChange?.();
      });
  });
}

/** 看一眼哪些到点了，逐个开工。返回这次开工了几条。 */
export async function tickRoutines(now = Date.now(), hooks: RoutineHooks = {}): Promise<number> {
  const due = readRoutines(readRoutineList()).filter((r) => isDue(r, now));
  for (const routine of due) await runRoutine(routine, hooks, now);
  return due.length;
}

let timer: ReturnType<typeof setInterval> | null = null;

export function startRoutineClock(hooks: RoutineHooks, everyMs = 30_000) {
  if (timer) return;
  const tick = () => void tickRoutines(Date.now(), hooks).catch(() => undefined);
  timer = setInterval(tick, everyMs);
  timer.unref?.();
  setTimeout(tick, 5_000).unref?.();
}

export function stopRoutineClock() {
  if (timer) clearInterval(timer);
  timer = null;
}
