import { describe, expect, it } from "vitest";

import type { ProviderQuota } from "./quota";
import { resetLine, balanceRing, leftLevel, providerColor, costlyTasks, quotaStrip, resetText, runwayText, spendTotals, weekStart, yuan } from "./spend";
import type { TaskSession, UsageLedgerEntry } from "./types";

// 2026-12-09 周三 中午
const NOW = new Date(2026, 11, 9, 12, 0).getTime();
const at = (d: number, h = 10) => new Date(2026, 11, d, h).getTime();

const ledger: UsageLedgerEntry[] = [
  { at: at(9), roleId: "ds", billing: "api", costCny: 0.5, runner: "deepseek-api" },
  { at: at(8), roleId: "lead", billing: "subscription", costCny: 1, runner: "claude-cli" },
  { at: at(3), roleId: "ds", billing: "api", costCny: 2, runner: "deepseek-api" },
  { at: new Date(2026, 10, 20).getTime(), roleId: "ds", billing: "api", costCny: 4 },
  { at: at(9), roleId: "x", billing: "demo", costCny: 9 },
];

describe("花了多少", () => {
  const t = spendTotals(ledger, (id) => (id === "ds" ? "dsh-cli" : undefined), NOW);
  it("按今天 / 这周（周一起）/ 这个月 / 一共分开，演练不算", () => {
    expect(t.today.paid).toBe(0.5);
    expect(t.week.paid).toBe(0.5);
    expect(t.week.subValue).toBe(1);
    expect(t.month.paid).toBe(2.5);
    expect(t.all.paid).toBe(6.5);
  });
  it("按谁花的分，旧记录没有 runner 用角色现在的设置补", () => {
    expect(t.all.byProvider.map((p) => p.provider)).toEqual(["deepseek", "claude"]);
    expect(t.all.byProvider[0]!.paid).toBe(6.5);
  });
  it("周一是这周第一天", () => {
    expect(new Date(weekStart(NOW)).getDate()).toBe(7);
  });
});

describe("左下角那一行", () => {
  const claude: ProviderQuota = {
    provider: "claude",
    windows: [
      { kind: "session", label: "5 小时", usedPct: 59, resetsAt: NOW + 3600_000 },
      { kind: "weekly", label: "本周", usedPct: 25, resetsAt: NOW + 86_400_000 * 2 },
    ],
    updatedAt: NOW,
  };
  it("说余额和用得最多那档还剩多少", () => {
    const rows = quotaStrip([claude], [{ provider: "deepseek", ok: true, currency: "CNY", total: 137.47, granted: 0, toppedUp: 137.47, available: true, checkedAt: NOW }], NOW);
    expect(rows.map((r) => r.text)).toEqual(["DeepSeek ¥137", "Claude 剩 41%"]);
    expect(rows.some((r) => r.warn)).toBe(false);
  });
  it("余额不到 ¥10 或用过 80% 就提醒；过了重新算的时间就当用了 0", () => {
    const hot: ProviderQuota = { ...claude, windows: [{ kind: "session", label: "5 小时", usedPct: 85, resetsAt: NOW + 1000 }] };
    const rows = quotaStrip([hot], [{ provider: "deepseek", ok: true, currency: "CNY", total: 6, granted: 0, toppedUp: 6, available: true, checkedAt: NOW }], NOW);
    expect(rows.every((r) => r.warn)).toBe(true);
    const reset: ProviderQuota = { ...claude, windows: [{ kind: "session", label: "5 小时", usedPct: 100, resetsAt: NOW - 1 }] };
    expect(quotaStrip([reset], [], NOW)[0]!.text).toBe("Claude 剩 100%");
  });
  it("没填 Key 查不到余额就不说", () => {
    expect(quotaStrip([], [{ provider: "deepseek", ok: false, reason: "no-key", message: "", checkedAt: NOW }], NOW)).toEqual([]);
  });
});

describe("细节", () => {
  it("花销按每家颜色；剩多少按绿黄红", () => {
    expect(providerColor("deepseek")).toBe("#4D6BFE");
    expect([leftLevel(82), leftLevel(41), leftLevel(15)]).toEqual(["ok", "mid", "low"]);
  });
  it("余额圆环：够用几周决定满不满、什么颜色", () => {
    expect(balanceRing(137.47, 4.71, NOW).level).toBe("ok");
    expect(balanceRing(5, 4.71, NOW).level).toBe("low");
    expect(balanceRing(50, 0, NOW).fill).toBe(1);
  });
  it("钱和余额能用多久", () => {
    expect(yuan(0)).toBe("¥0");
    expect(yuan(0.004)).toBe("<¥0.01");
    expect(yuan(137.47, true)).toBe("¥137");
    expect(runwayText(137.47, 4.71, NOW)).toMatch(/约 \d+ 周/);
    expect(runwayText(100, 0, NOW)).toBeNull();
  });
  it("几点重新算", () => {
    expect(resetText(new Date(2026, 11, 9, 15, 30).getTime(), NOW)).toBe("下午 3:30 重新算");
    expect(resetText(new Date(2026, 11, 10, 8, 0).getTime(), NOW)).toBe("明天上午 8:00 重新算");
    expect(resetText(new Date(2026, 11, 11, 8, 0).getTime(), NOW)).toBe("周五上午 8:00 重新算");
  });
  it("先说还有多久再说几点", () => {
    expect(resetLine(NOW + 62 * 60_000, NOW)).toBe("1 小时 2 分后重新算 · 下午 1:02");
    expect(resetLine(NOW + (2 * 1440 + 6 * 60) * 60_000, NOW)).toBe("2 天 6 小时后重新算 · 周五晚上 6:00");
    expect(resetLine(NOW - 1, NOW)).toBe("已经重新算了");
  });
  it("最花钱的几件，演练不算", () => {
    const s = (id: string, api: number, sub: number, mode = "api") =>
      ({ id, title: id, steps: [{ kind: "bill", bill: { billingMode: mode, apiCostCny: api, subEquivalentCny: sub } }] }) as unknown as TaskSession;
    expect(costlyTasks([s("a", 0.1, 0), s("b", 0.8, 0), s("c", 0, 0.5, "subscription"), s("d", 9, 0, "demo")]).map((x) => x.id)).toEqual(["b", "a", "c"]);
  });
});
