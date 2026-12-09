import { describe, expect, it } from "vitest";

import { sanitizeSidebarWidgets, ledgerEntry } from "../server/store";
import type { UsageLedgerEntry } from "./types";
import { formatCny, formatTokens, parseDeepSeekBalance, providerForRunner, summarizeUsage } from "./usage";

const NOW = new Date(2026, 11, 5, 15, 0, 0).getTime();
const HOUR = 3_600_000;

describe("usage summary", () => {
  const ledger: UsageLedgerEntry[] = [
    { at: NOW - HOUR, roleId: "exec", billing: "api", costCny: 0.3, runner: "dsh-cli", inputTokens: 9000, outputTokens: 1000 },
    { at: NOW - 2 * HOUR, roleId: "lead", billing: "subscription", costCny: 1.2, runner: "claude-cli", inputTokens: 20000, outputTokens: 2000 },
    // 旧记录没有 runner：按角色现在的设置补成 DeepSeek
    { at: NOW - 3 * 86_400_000, roleId: "rev", billing: "api", costCny: 0.05 },
    // 演练不算；8 天前的不算
    { at: NOW - HOUR, roleId: "exec", billing: "demo", costCny: 0, runner: "demo" },
    { at: NOW - 8 * 86_400_000, roleId: "exec", billing: "api", costCny: 9, runner: "dsh-cli" },
  ];
  const roleRunner = (id: string) => (id === "rev" ? ("deepseek-api" as const) : undefined);

  it("splits paid money from subscription value, today vs last 7 days", () => {
    const s = summarizeUsage(ledger, roleRunner, NOW);
    expect(s.today.paidCny).toBeCloseTo(0.3);
    expect(s.today.subValueCny).toBeCloseTo(1.2);
    expect(s.today.inputTokens + s.today.outputTokens).toBe(32000);
    expect(s.week.paidCny).toBeCloseTo(0.35);
    expect(s.week.calls).toBe(3);
  });

  it("groups by AI family and labels how each one is billed", () => {
    const s = summarizeUsage(ledger, roleRunner, NOW);
    const byKey = Object.fromEntries(s.providers.map((p) => [p.provider, p]));
    expect(Object.keys(byKey).sort()).toEqual(["claude", "deepseek"]);
    expect(byKey.claude!.billing).toBe("subscription");
    expect(byKey.deepseek!.billing).toBe("api");
    expect(byKey.deepseek!.week.calls).toBe(2);
    expect(byKey.deepseek!.today.calls).toBe(1);
  });

  it("maps every runner to a family", () => {
    expect(providerForRunner("dsh-cli")).toBe("deepseek");
    expect(providerForRunner("anthropic-api")).toBe("claude");
    expect(providerForRunner("codex-cli")).toBe("openai");
    expect(providerForRunner(undefined)).toBe("custom");
  });

  it("writes runner, model and tokens into new ledger rows", () => {
    const row = ledgerEntry(
      { id: "exec", runner: "dsh-cli", model: "deepseek-flash" },
      { billing: "api", costCny: 0.02, model: "deepseek-v4-pro", inputTokens: 100, outputTokens: null },
      NOW,
    );
    expect(row).toEqual({
      at: NOW,
      roleId: "exec",
      billing: "api",
      costCny: 0.02,
      runner: "dsh-cli",
      model: "deepseek-v4-pro",
      inputTokens: 100,
    });
  });

  it("formats numbers for non-programmers", () => {
    expect(formatTokens(9999)).toBe("9999");
    expect(formatTokens(32000)).toBe("3.2 万");
    expect(formatTokens(1_250_000)).toBe("125 万");
    expect(formatCny(0)).toBe("¥0");
    expect(formatCny(0.004)).toBe("<¥0.01");
    expect(formatCny(1.234)).toBe("¥1.23");
  });
});

describe("DeepSeek balance", () => {
  it("reads the CNY balance from the official response", () => {
    const b = parseDeepSeekBalance(
      {
        is_available: true,
        balance_infos: [
          { currency: "USD", total_balance: "1.00", granted_balance: "0", topped_up_balance: "1.00" },
          { currency: "CNY", total_balance: "23.10", granted_balance: "3.10", topped_up_balance: "20.00" },
        ],
      },
      NOW,
    );
    expect(b).toMatchObject({ ok: true, currency: "CNY", total: 23.1, granted: 3.1, toppedUp: 20, available: true });
  });

  it("reports a failure instead of guessing when the shape is wrong", () => {
    expect(parseDeepSeekBalance({}, NOW)).toMatchObject({ ok: false, reason: "failed" });
  });
});

describe("sidebar widgets setting", () => {
  it("defaults to everything, drops unknown and duplicate entries", () => {
    expect(sanitizeSidebarWidgets(undefined)).toEqual(["team", "usage"]);
    expect(sanitizeSidebarWidgets(["usage", "x", "usage"])).toEqual(["usage"]);
    expect(sanitizeSidebarWidgets([])).toEqual([]);
  });

});
