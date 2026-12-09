import { describe, expect, it } from "vitest";

import { giftLine, giftWrapped, settlement } from "./reward";
import type { TaskBill, TaskSession, TaskStep } from "./types";

const bill = (p: Partial<TaskBill> = {}): TaskBill => ({
  billingMode: "api",
  apiCostCny: 0.02,
  subEquivalentCny: 0,
  missingTokens: false,
  inputTokens: 0,
  outputTokens: 0,
  durationMs: 72_000,
  reworkCount: 0,
  firstPassSuccess: true,
  caughtIssuesCount: 0,
  changedFileCount: 0,
  todayApiCostCny: 0,
  weekApiCostCny: 0,
  todaySubEquivalentCny: 0,
  weekSubEquivalentCny: 0,
  ...p,
});
const step = (p: Partial<TaskStep> & Pick<TaskStep, "id" | "kind">): TaskStep => ({ title: "", content: "", status: "pass", at: 0, ...p });
const relay = {
  mode: "write" as const,
  leadId: "lead",
  leadName: "总控",
  result: "正文",
  pieces: [{ seat: "deepseek" as const, task: "写介绍", criteria: ["正好三句", "没有技术词"], workerId: "exec", workerName: "DeepSeek", checkerId: "qa", checkerName: "Codex" }],
};
const task = (p: Partial<TaskSession> = {}, b: TaskBill = bill()): TaskSession => ({
  id: "s",
  title: "介绍",
  category: "content",
  status: "waiting_approval",
  reworkRound: 0,
  relay,
  steps: [step({ id: "w", kind: "work", piece: 0, at: 1 }), step({ id: "r", kind: "review", piece: 0, status: "pass", at: 2, content: "PASS", bill: b })],
  createdAt: 0,
  updatedAt: 100,
  ...p,
});

describe("礼盒", () => {
  it("新交来、等你收下、没拆过的才包着", () => {
    expect(giftWrapped(task(), new Set(), 50)).toBe(true);
    expect(giftWrapped(task(), new Set(["s"]), 50)).toBe(false);
    expect(giftWrapped(task(), new Set(), 200)).toBe(false);
    expect(giftWrapped(task({ status: "done" }), new Set(), 50)).toBe(false);
    expect(giftWrapped(task({ relay: { ...relay, mode: "answer" } }), new Set(), 50)).toBe(false);
  });

  it("礼盒上说谁做谁查、几条打勾", () => {
    expect(giftLine(task())).toBe("DeepSeek 做的 · Codex 查过 · 2/2 条打勾");
  });
});

describe("游戏结算", () => {
  const cleared = (id: string, at: number): TaskSession => task({ id, status: "done", updatedAt: at });

  it("等你收下时预告第几关；一次过、条条打勾算完美", () => {
    const s = settlement(task(), [cleared("a", 1), cleared("b", 2), task()]);
    expect(s).toMatchObject({ stage: "第 3 关 · 收下就过关", cleared: false, badge: "完美 · 一次过", perfect: true });
    expect(s!.rows.map((r) => r.label)).toEqual(["用时", "检查", "花费"]);
    expect(s!.rows[1]!.value).toBe("2 / 2 条打勾");
  });

  it("收下后写过关；修过的不算完美", () => {
    const mine = task({ id: "me", status: "done", updatedAt: 3 }, bill({ reworkCount: 2 }));
    const s = settlement(mine, [cleared("a", 1), mine]);
    expect(s).toMatchObject({ stage: "第 2 关 · 过关", cleared: true, badge: "修了 2 轮才过", perfect: false });
  });

  it("直接答的问题、卡住的、没账单的不结算", () => {
    expect(settlement(task({ relay: { ...relay, mode: "answer" } }), [])).toBeNull();
    expect(settlement(task({ status: "paused" }), [])).toBeNull();
    expect(settlement(task({ steps: [] }), [])).toBeNull();
  });
});
