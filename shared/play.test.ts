import { describe, expect, it } from "vitest";

import { BADGES, earnedBadges, giftTier, levelFor, luck, seatLevels, streakOf, weeklyReport } from "./play";
import type { AgentRole, TaskBill, TaskSession } from "./types";

const at = (d: number, h = 12) => new Date(2026, 11, d, h).getTime();
const bill = (p: Partial<TaskBill>): TaskBill =>
  ({ billingMode: "api", apiCostCny: 0.1, subEquivalentCny: 0, missingTokens: false, inputTokens: 0, outputTokens: 0, durationMs: 60_000, reworkCount: 0, firstPassSuccess: true, caughtIssuesCount: 0, changedFileCount: 0, todayApiCostCny: 0, ...p }) as TaskBill;
const role = (p: Partial<AgentRole> & Pick<AgentRole, "id" | "layer" | "runner">): AgentRole =>
  ({ name: p.id, track: "code", model: "", writable: false, enabled: true, instructions: "", whenToUse: "", ...p }) as AgentRole;
const roles = [role({ id: "lead", layer: "lead", runner: "claude-cli" }), role({ id: "ds", layer: "execute", runner: "dsh-cli" }), role({ id: "qa", layer: "review", runner: "deepseek-api" })];

let n = 0;
function done(day: number, p: Partial<TaskSession> & { b?: Partial<TaskBill>; pass?: boolean } = {}): TaskSession {
  n += 1;
  const id = p.id ?? `s${n}`;
  return {
    id,
    title: `活${n}`,
    category: "content",
    status: "done",
    reworkRound: 0,
    createdAt: at(day, p.updatedAt ? new Date(p.updatedAt).getHours() : 12) - 1000 + n,
    updatedAt: at(day),
    relay: { mode: "write", leadId: "lead", leadName: "总控", pieces: [{ seat: "deepseek", task: "写", criteria: ["好"], workerId: "ds", workerName: "执行", checkerId: "qa", checkerName: "质检" }] },
    steps: [
      { id: "p", kind: "plan", roleId: "lead", title: "", content: "", status: "pass", at: 1 },
      { id: "w", kind: "work", roleId: "ds", piece: 0, title: "", content: "", status: "pass", at: 2 },
      { id: "r", kind: "review", roleId: "qa", piece: 0, title: "", content: p.pass === false ? "REJECT" : "PASS\n1. 过", status: p.pass === false ? "reject" : "pass", at: 3 },
      { id: "b", kind: "bill", title: "", content: "", status: "info", at: 4, bill: bill(p.b ?? {}) },
    ],
    ...p,
  } as TaskSession;
}

describe("稀有礼盒", () => {
  it("一次过、比平时快、比平时省：几样占了几样就几档", () => {
    // 找几个没运气加成的 id。
    const ids = Array.from({ length: 40 }, (_, i) => `t${i}`).filter((id) => !luck(id));
    const usual = [done(1, { id: ids[0] }), done(1, { id: ids[1] }), done(1, { id: ids[2] })];
    const rainbow = done(2, { id: ids[3], b: { durationMs: 10_000, apiCostCny: 0.01 } });
    const gold = done(2, { id: ids[4], b: { durationMs: 10_000 } });
    const plain = done(2, { id: ids[5], b: { reworkCount: 1 } });
    const all = [...usual, rainbow, gold, plain];
    expect(giftTier(rainbow, all, roles)).toEqual({ tier: "rainbow", reasons: ["一次过", "比平时快", "比平时省"] });
    expect(giftTier(gold, all, roles).tier).toBe("gold");
    expect(giftTier(plain, all, roles).tier).toBe("normal");
    // 头几个没得比，只看一次过。
    expect(giftTier(usual[0]!, all, roles).reasons).toEqual(["一次过"]);
  });
  it("运气：同一个 id 永远一样，大约十个里一个", () => {
    const hits = Array.from({ length: 1000 }, (_, i) => luck(`id-${i}`)).filter(Boolean).length;
    expect(hits).toBeGreaterThan(60);
    expect(hits).toBeLessThan(140);
    expect(luck("abc")).toBe(luck("abc"));
  });
});

describe("连续打卡火苗", () => {
  it("连着几天；今天还没收下也接着昨天；断了一天从头来", () => {
    const list = [done(3), done(4), done(5), done(6), done(6, { category: "chat" })];
    expect(streakOf(list, at(6, 20))).toEqual({ days: 4, today: true, best: 4 });
    expect(streakOf(list, at(7, 9))).toEqual({ days: 4, today: false, best: 4 });
    expect(streakOf(list, at(8, 9)).days).toBe(0);
    expect(streakOf([done(1), done(2), done(3), done(5)], at(5, 20))).toEqual({ days: 1, today: true, best: 3 });
  });
});

describe("AI 员工升级", () => {
  it("干完、查完一步算一次", () => {
    expect(levelFor(0)).toMatchObject({ level: 1, title: "见习", toNext: 5 });
    expect(levelFor(15)).toMatchObject({ level: 3, title: "能手", toNext: 25 });
    expect(levelFor(999)).toMatchObject({ level: 6, toNext: null, progress: 1 });
    const lv = seatLevels(Array.from({ length: 5 }, () => done(1)), roles);
    expect([lv.lead.done, lv.deepseek.done, lv.codex.done]).toEqual([5, 10, 0]);
    expect(lv.deepseek.level).toBe(2);
  });
});

describe("成就徽章", () => {
  it("按记录现算；没拿到的都有怎么拿", () => {
    const got = earnedBadges([done(3), done(4), done(5, { routineId: "r1" }), done(5, { workspaceId: "ws" }), done(6, { updatedAt: at(6, 2) })], roles, at(6, 20));
    expect(got.has("first")).toBe(true);
    expect(got.has("streak3")).toBe(true);
    expect(got.has("routine")).toBe(true);
    expect(got.has("spaces")).toBe(true);
    expect(got.has("night")).toBe(true);
    expect(got.has("ten")).toBe(false);
    expect(BADGES.every((b) => b.how.length > 0)).toBe(true);
    expect(new Set(BADGES.map((b) => b.id)).size).toBe(BADGES.length);
  });
});

describe("每周战报", () => {
  it("上一周的真数：收下几个、干了多久、花了多少、最得力的、最好的一件", () => {
    // 2026-12-07 是周一。
    const list = [done(1, { b: { durationMs: 120_000, apiCostCny: 0.2 } }), done(2, { b: { durationMs: 60_000, apiCostCny: 0.1 } }), done(8)];
    const r = weeklyReport(list, roles, at(8, 10))!;
    expect(r.range).toBe("11 月 30 日 – 12 月 6 日");
    expect([r.cleared, r.workMs, Number(r.costCny.toFixed(2))]).toEqual([2, 180_000, 0.3]);
    expect(r.mvp).toEqual({ seat: "deepseek", pieces: 2 });
    expect(r.best?.title).toBeTruthy();
    expect(weeklyReport([done(8)], roles, at(8, 10))).toBeNull();
  });
});
