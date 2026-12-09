import { describe, expect, it } from "vitest";

import {
  isDue,
  missedSlot,
  slotLabel,
  nextRunLabel,
  normalizeSchedule,
  readRoutines,
  routinePrompt,
  routineSeed,
  routinesIn,
  scheduleLabel,
  type Routine,
} from "./routines";
import type { TaskSession } from "./types";

// 2026-12-08 是周二。
const at = (d: number, h: number, m = 0) => new Date(2026, 11, d, h, m).getTime();
const base: Routine = {
  id: "r1",
  title: "早报",
  prompt: "整理今天要做的三件事",
  schedule: { repeat: "day", time: "09:00" },
  enabled: true,
  createdAt: at(1, 8),
};

describe("定时任务", () => {
  it("时间安排：坏数据不收，给人看的说法", () => {
    expect(normalizeSchedule({ repeat: "day", time: "9:00" })).toBeNull();
    expect(normalizeSchedule({ repeat: "week", time: "09:30" })).toBeNull();
    expect(normalizeSchedule({ repeat: "week", time: "09:30", weekday: 1 })).toEqual({ repeat: "week", time: "09:30", weekday: 1 });
    expect(scheduleLabel({ repeat: "weekday", time: "09:05" })).toBe("工作日 9:05");
    expect(scheduleLabel({ repeat: "week", time: "18:00", weekday: 1 })).toBe("每周一 18:00");
  });

  it("到点开工；当天错过补一次，跑过了不再跑；隔天的不补", () => {
    expect(isDue(base, at(8, 8, 59))).toBe(false);
    expect(isDue(base, at(8, 9))).toBe(true);
    expect(isDue(base, at(8, 15))).toBe(true);
    expect(isDue({ ...base, lastRunAt: at(8, 9) }, at(8, 15))).toBe(false);
    expect(isDue({ ...base, lastRunAt: at(7, 9) }, at(8, 9, 1))).toBe(true);
    expect(isDue({ ...base, enabled: false }, at(8, 10))).toBe(false);
    // 今天 10 点才建的，今天 9 点那次不补。
    expect(isDue({ ...base, createdAt: at(8, 10) }, at(8, 11))).toBe(false);
    // 工作日的周六不跑。
    expect(isDue({ ...base, schedule: { repeat: "weekday", time: "09:00" } }, at(12, 10))).toBe(false);
  });

  it("下一次是什么时候", () => {
    expect(nextRunLabel({ repeat: "day", time: "18:00" }, at(8, 10))).toBe("今天 18:00");
    expect(nextRunLabel({ repeat: "day", time: "09:00" }, at(8, 10))).toBe("明天 9:00");
    expect(nextRunLabel({ repeat: "week", time: "09:30", weekday: 1 }, at(8, 10))).toBe("周一 9:30");
  });

  it("定时再做：用最开始说的那句话；到点发出去时说明没人在旁边", () => {
    const session = {
      id: "s1",
      title: "写周报",
      steps: [
        { id: "a", kind: "user", title: "你的指令", content: "  帮我写这周的周报 ", status: "info", at: 1 },
        { id: "b", kind: "user", title: "你接着说", content: "再短一点", status: "info", at: 2 },
      ],
    } as unknown as TaskSession;
    expect(routineSeed(session)).toEqual({ title: "写周报", prompt: "帮我写这周的周报" });
    expect(routineSeed({ ...session, steps: [] })).toBeNull();
    expect(routinePrompt({ prompt: "写周报" })).toContain("不要问问题");
  });

  it("坏数据丢掉；按工作区分", () => {
    const list = readRoutines([base, { id: "x" }, { ...base, id: "r2", workspaceId: "ws-a", schedule: { repeat: "nope" } }, { ...base, id: "r3", workspaceId: "ws-a" }]);
    expect(list.map((r) => r.id)).toEqual(["r1", "r3"]);
    expect(routinesIn(list, "main").map((r) => r.id)).toEqual(["r1"]);
    expect(routinesIn(list, "ws-a").map((r) => r.id)).toEqual(["r3"]);
  });

  it("电脑一整天没开：告诉你哪次没做，今天做过或今天的点会补就不提", () => {
    // 上次 12 月 6 日做过，7 日电脑没开，8 日早上 8 点（今天 9 点还没到）打开
    const r = { ...base, lastRunAt: at(6, 9) };
    expect(missedSlot(r, at(8, 8))).toBe(at(7, 9));
    expect(slotLabel(at(7, 9), at(8, 8))).toBe("昨天 9:00");
    // 今天 9 点已过：今天的会自己补，不再提昨天的
    expect(missedSlot(r, at(8, 10))).toBeNull();
    // 昨天做过了
    expect(missedSlot({ ...base, lastRunAt: at(7, 9) }, at(8, 8))).toBeNull();
    // 暂停了不提；建好之前的点不算
    expect(missedSlot({ ...r, enabled: false }, at(8, 8))).toBeNull();
    expect(missedSlot({ ...base, createdAt: at(7, 20) }, at(8, 8))).toBeNull();
  });
});

