import { describe, expect, it } from "vitest";

import {
  billLines,
  billTotalLine,
  durationText,
  etaText,
  lastBill,
  latestSession,
  teamTimeline,
  typicalMs,
} from "./timeline";
import type { AgentRole, TaskBill, TaskSession, TaskStep } from "./types";

const roles = [
  { id: "lead", name: "总控", layer: "lead", enabled: true },
  { id: "exec", name: "执行", layer: "execute", enabled: true },
  { id: "qa", name: "质检", layer: "review", enabled: true },
] as unknown as AgentRole[];

function step(p: Partial<TaskStep> & Pick<TaskStep, "id" | "kind">): TaskStep {
  return { title: "", content: "", status: "pass", at: 0, ...p };
}

function session(p: Partial<TaskSession>): TaskSession {
  return { id: "s", title: "活", category: "code", status: "running", reworkRound: 0, createdAt: 0, updatedAt: 0, steps: [], ...p };
}

const past = session({
  id: "old",
  status: "done",
  updatedAt: 5,
  steps: [
    step({ id: "p", kind: "plan", roleId: "lead", roleName: "总控", durationMs: 20_000 }),
    step({ id: "w", kind: "work", roleId: "exec", roleName: "执行", durationMs: 300_000 }),
  ],
});

const bill: TaskBill = {
  billingMode: "api",
  apiCostCny: 0.034,
  subEquivalentCny: 0,
  missingTokens: false,
  inputTokens: 1,
  outputTokens: 1,
  durationMs: 252_000,
  reworkCount: 1,
  firstPassSuccess: false,
  caughtIssuesCount: 1,
  changedFileCount: 3,
  todayApiCostCny: 1.5,
  weekApiCostCny: 3,
  todaySubEquivalentCny: 0,
  weekSubEquivalentCny: 0,
};

describe("团队时间线", () => {
  it("说得出时长", () => {
    expect(durationText(42_000)).toBe("42 秒");
    expect(durationText(192_000)).toBe("3 分 12 秒");
    expect(durationText(120_000)).toBe("2 分钟");
    expect(durationText(3_900_000)).toBe("1 小时 5 分");
  });

  it("按这位员工平时的用时估还要多久；第一次就说估不准", () => {
    expect(typicalMs([past], "exec", "work")).toBe(300_000);
    expect(typicalMs([past], "qa", "review")).toBeNull();
    // 只跟同一类活比
    expect(typicalMs([past], "exec", "work", undefined, past.category === "chat" ? "code" : "chat")).toBeNull();
    expect(typicalMs([past], "exec", "work", undefined, past.category)).toBe(300_000);
    expect(etaText(300_000, 60_000).text).toBe("大概还要 4 分钟");
    expect(etaText(300_000, 280_000).text).toBe("快好了");
    expect(etaText(300_000, 700_000)).toEqual({ text: "比平时久，可能卡住了", slow: true });
    expect(etaText(null, 1000).text).toBe("第一次做这类活，估不准");
    // 平时 9 秒的活干了 45 秒：慢了，但还不到 3 分钟，不吓人
    expect(etaText(9_000, 45_000)).toEqual({ text: "比平时慢一点，还在做", slow: false });
  });

  it("在干的那格写谁、干到哪、还要多久；后面没轮到的人也摆出来", () => {
    const now = 100_000;
    const s = session({
      steps: [
        step({ id: "p", kind: "plan", roleId: "lead", roleName: "总控", durationMs: 15_000 }),
        step({ id: "w", kind: "work", roleId: "exec", roleName: "执行", status: "running", at: 40_000, content: "说明\n第 12 步 · 正在改文件" }),
      ],
    });
    const rows = teamTimeline(s, [past, s], roles, now);
    expect(rows.map((r) => [r.who, r.doing, r.state])).toEqual([
      ["总控", "派好了", "done"],
      ["执行", "在动手做", "working"],
      ["质检", "等着检查", "next"],
    ]);
    expect(rows[0]!.time).toBe("用了 15 秒");
    expect(rows[1]!.time).toBe("已经 1 分钟");
    expect(rows[1]!.eta).toBe("大概还要 4 分钟");
    expect(rows[1]!.note).toBe("第 12 步 · 正在改文件");
  });

  it("返修时把还要再检查一遍的质检摆在后面", () => {
    const s = session({
      steps: [
        step({ id: "w1", kind: "work", roleName: "执行" }),
        step({ id: "r1", kind: "review", roleName: "质检", status: "reject" }),
        step({ id: "w2", kind: "work", roleName: "执行", status: "running", title: "执行 正在干活（检查没过，自己修第 1 次）" }),
      ],
    });
    expect(teamTimeline(s, [s], roles, 0).map((r) => r.doing)).toEqual(["做好了", "觉得还要改，打回去了", "在按检查意见修（第 1 次）", "等着检查"]);
  });

  it("自动检查没记过用时就不说估不准", () => {
    const s = session({ steps: [step({ id: "g", kind: "gate", status: "running", at: 0 })] });
    expect(teamTimeline(s, [s], roles, 5000)[0]!.eta).toBeUndefined();
  });

  it("还没开始动手时，执行和质检都显示在等", () => {
    const s = session({ routing: { roleId: "exec", roleName: "执行", why: "", auto: true }, steps: [step({ id: "p", kind: "plan", roleId: "lead", roleName: "总控", status: "running", at: 0 })] });
    expect(teamTimeline(s, [s], roles, 1000).map((r) => r.doing)).toEqual(["在拆活", "等着动手", "等着检查"]);
  });

  it("自己修和按你说的改，说法不一样", () => {
    const s = session({
      status: "waiting_approval",
      steps: [
        step({ id: "w1", kind: "work", roleName: "执行", title: "执行 完成输出（第 1 次做）", at: 1 }),
        step({ id: "r1", kind: "review", roleName: "质检", status: "reject", at: 2 }),
        step({ id: "w2", kind: "work", roleName: "执行", title: "执行 完成输出（检查没过，自己修第 1 次）", at: 3 }),
        step({ id: "u", kind: "user", title: "你指出要改的地方", at: 4 }),
        step({ id: "w3", kind: "work", roleName: "执行", title: "执行 完成输出（第 1 次做）", at: 5 }),
      ],
    });
    expect(teamTimeline(s, [s], roles, 10).map((r) => r.doing)).toEqual([
      "做好了",
      "觉得还要改，打回去了",
      "按检查意见修好了（第 1 次）",
      "按你说的改好了",
    ]);
    expect(teamTimeline(s, [s], roles, 10)[1]!.bounced).toBe(true);
  });

  it("卡住时，最后一次没过的那格变成「卡住」，第一句说要你做什么", () => {
    const s = session({
      status: "paused",
      steps: [
        step({ id: "w", kind: "work", roleName: "执行" }),
        step({ id: "g", kind: "gate", status: "reject" }),
        step({ id: "al", kind: "alert", status: "reject" }),
      ],
    });
    const rows = teamTimeline(s, [s], roles, 0);
    expect(rows[1]).toMatchObject({ who: "自动检查", state: "stuck" });
    expect(rows[1]!.note).toContain("告诉它怎么改");
  });

  it("首页最近一件事：先看在干的，再看等你的，最后看最新的", () => {
    const a = session({ id: "a", status: "done", updatedAt: 9 });
    const b = session({ id: "b", status: "waiting_approval", updatedAt: 3 });
    const c = session({ id: "c", status: "running", updatedAt: 1 });
    expect(latestSession([a, b, c])?.id).toBe("c");
    expect(latestSession([a, b])?.id).toBe("b");
    expect(latestSession([a])?.id).toBe("a");
    expect(latestSession([])).toBeNull();
  });
});

describe("事后账单", () => {
  const s = session({
    status: "done",
    steps: [
      step({ id: "w", kind: "work", roleName: "执行" }),
      step({ id: "r", kind: "review", roleName: "质检" }),
      step({ id: "b", kind: "bill", bill }),
    ],
  });

  it("按次付费写实际花了多少", () => {
    expect(lastBill(s)).toBe(bill);
    expect(billLines(bill, s)).toEqual([
      { label: "谁干的", value: "执行、质检" },
      { label: "用时", value: "4 分 12 秒" },
      { label: "花费", value: "3 分钱" },
      { label: "改了几轮", value: "1 轮（检查拦下后自己修好）" },
      { label: "动了几个文件", value: "3 个" },
    ]);
    expect(billTotalLine(bill)).toBe("今天一共花了 1.50 元");
  });

  it("订阅写相当于多少钱；算不出就说算不出，不编数字", () => {
    const sub = { ...bill, billingMode: "subscription" as const, apiCostCny: 0, subEquivalentCny: 2.4, reworkCount: 0 };
    const cost = (b: TaskBill) => billLines(b, s).find((l) => l.label === "花费")!.value;
    expect(cost(sub)).toBe("包月里，相当于 2.40 元");
    expect(cost({ ...sub, missingTokens: true })).toBe("包月里，这次算不出相当于多少");
    expect(cost({ ...bill, billingMode: "demo" })).toBe("演练，没花钱");
    expect(cost({ ...bill, apiCostCny: 0.004 })).toBe("不到 1 分钱");
    expect(billLines(sub, s).find((l) => l.label === "改了几轮")!.value).toBe("一次就过");
  });
});

describe("接力的时间线", () => {
  it("两块活：各自后面还有谁要上场", () => {
    const s = session({
      relay: {
        mode: "files",
        leadId: "lead",
        leadName: "总控",
        pieces: [
          { seat: "codex", task: "接口", criteria: [], workerId: "cx", workerName: "Codex", checkerId: "exec", checkerName: "执行" },
          { seat: "deepseek", task: "页面", criteria: [], workerId: "exec", workerName: "执行", checkerId: "cx", checkerName: "Codex" },
        ],
      },
      steps: [
        step({ id: "p", kind: "plan", roleId: "lead", roleName: "总控" }),
        step({ id: "w", kind: "work", roleId: "cx", roleName: "Codex", status: "running", piece: 0 }),
      ],
    });
    expect(teamTimeline(s, [s], roles, 0).map((r) => `${r.who}${r.doing}`)).toEqual([
      "总控派好了",
      "Codex在动手做",
      "执行等着检查",
      "执行等着动手",
      "Codex等着检查",
    ]);
  });
});
