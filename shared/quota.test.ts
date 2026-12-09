import { describe, expect, it } from "vitest";

import { effectiveUsed, mergeQuota, parseClaudeRateLimit, parseCodexRateLimits, quotaAge, windowLine } from "./quota";

// 2026-12-07 本机 Claude Code 2.1.337 实际吐出的一条（id 已删）。
const CLAUDE_EVENT = JSON.stringify({
  type: "rate_limit_event",
  rate_limit_info: {
    status: "allowed",
    resetsAt: 1796628000,
    rateLimitType: "five_hour",
    unifiedWindows: {
      five_hour: { utilization: 0.63, resetsAt: 1796628000, status: "allowed" },
      seven_day: { utilization: 0.48, resetsAt: 1796860800, status: "allowed" },
    },
  },
});

describe("订阅额度", () => {
  it("从 Claude Code 的 stream-json 读出 5 小时和本周", () => {
    const stdout = [
      '{"type":"system","subtype":"init"}',
      "不是 JSON 的一行",
      CLAUDE_EVENT,
      '{"type":"result","subtype":"success","result":"好"}',
    ].join("\n");
    const q = parseClaudeRateLimit(stdout, 1)!;
    expect(q.provider).toBe("claude");
    expect(q.windows).toEqual([
      { kind: "session", label: "5 小时", usedPct: 63, resetsAt: 1796628000_000 },
      { kind: "weekly", label: "本周", usedPct: 48, resetsAt: 1796860800_000 },
    ]);
  });

  it("用 API Key 时没有额度事件，返回 null", () => {
    expect(parseClaudeRateLimit('{"type":"result","result":"好"}', 1)).toBeNull();
  });

  it("读 Codex app-server 的回复，带上重置次数", () => {
    const q = parseCodexRateLimits(
      {
        rateLimits: {
          primary: { usedPercent: 12, windowDurationMins: 300, resetsAt: 1796628000 },
          secondary: { usedPercent: 81, windowDurationMins: 10080, resetsAt: "2026-12-10T00:00:00Z" },
          planType: "pro",
        },
        rateLimitResetCredits: { availableCount: 2 },
      },
      1,
    )!;
    expect(q.windows.map((w) => [w.label, w.usedPct])).toEqual([
      ["5 小时", 12],
      ["本周", 81],
    ]);
    expect(q.resetCredits).toBe(2);
    expect(q.plan).toBe("pro");
    expect(parseCodexRateLimits({}, 1)).toBeNull();
  });

  it("过了重置时间就当满额；一句话写剩多少", () => {
    const now = new Date(2026, 11, 7, 12, 0).getTime();
    const later = new Date(2026, 11, 7, 15, 0).getTime();
    const w = { kind: "session" as const, label: "5 小时", usedPct: 63, resetsAt: later };
    expect(windowLine(w, now)).toBe("剩 37% · 15:00 重置");
    expect(effectiveUsed(w, later + 1)).toBe(0);
    expect(windowLine(w, later + 1)).toBe("剩 100%");
  });

  it("同一家新的替换旧的；更新时间写成人话", () => {
    const a = { provider: "claude" as const, windows: [], updatedAt: 0 };
    const b = { provider: "claude" as const, windows: [], updatedAt: 5 };
    expect(mergeQuota([a], b)).toEqual([b]);
    expect(quotaAge({ ...a, updatedAt: 0 }, 12 * 60_000)).toBe("12 分钟前");
  });
});

describe("额度用完先跳过", () => {
  it("用完的那家几点恢复；命令行员工暂停派活，API Key 员工照常", async () => {
    const { quotaOutUntil } = await import("./quota");
    const { roleStatus } = await import("./ai-family");
    const now = new Date(2026, 11, 7, 12, 0).getTime();
    const back = new Date(2026, 11, 7, 15, 0).getTime();
    const out = quotaOutUntil(
      [
        { provider: "claude", updatedAt: now, windows: [{ kind: "session", label: "5 小时", usedPct: 100, resetsAt: back }] },
        { provider: "codex", updatedAt: now, windows: [{ kind: "session", label: "5 小时", usedPct: 100, resetsAt: now - 1 }] },
      ],
      now,
    );
    expect(out).toEqual({ claude: back });
    const config = {
      apiKeyStatus: { anthropic: true } as Record<string, boolean>,
      cliInstalled: { claude: true, gemini: false, codex: false, dsh: false },
      customEndpoint: { baseUrl: "", defaultModel: "", hasKey: false },
      demoMode: false,
      quotaOutUntil: out,
    };
    const cli = roleStatus({ runner: "claude-cli", enabled: true } as never, config as never, now);
    expect(cli).toEqual({ state: "quota", label: "额度用完了 · 15:00 恢复" });
    const api = roleStatus({ runner: "anthropic-api", enabled: true } as never, config as never, now);
    expect(api.state).toBe("ready");
  });
});
