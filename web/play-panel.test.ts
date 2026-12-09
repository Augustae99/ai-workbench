import { describe, expect, it } from "vitest";

import type { WeeklyReport } from "../shared/play";
import { reportLines, spanText } from "./Play";

const base: WeeklyReport = {
  weekStart: 0,
  range: "12 月 1 日 – 12 月 7 日",
  cleared: 6,
  workMs: 2 * 3600_000 + 5 * 60_000,
  costCny: 0.42,
  perfect: 4,
  gold: 1,
  rainbow: 0,
  streak: 3,
  mvp: { seat: "deepseek", pieces: 7 },
  best: null,
};

describe("战报上的数字", () => {
  it("用时说人话", () => {
    expect(spanText(40_000)).toBe("40 秒");
    expect(spanText(12 * 60_000)).toBe("12 分钟");
    expect(spanText(2 * 3600_000 + 5 * 60_000)).toBe("2 小时 5 分");
    expect(spanText(3600_000)).toBe("1 小时");
  });

  it("只摆真数，有稀有礼盒、连着几天才出那一格", () => {
    const lines = reportLines(base);
    expect(lines.map((l) => l.label)).toEqual(["收下", "它们替你干了", "花了", "一次过", "稀有礼盒", "连着"]);
    expect(lines[1]!.value).toBe("2 小时 5 分");
    expect(lines[2]!.value).toBe("¥0.42");
    expect(lines[4]!.value).toBe("金色 1");
    const plain = reportLines({ ...base, gold: 0, streak: 1, costCny: 0 });
    expect(plain.map((l) => l.label)).toEqual(["收下", "它们替你干了", "花了", "一次过"]);
    expect(plain[2]!.value).toBe("包月内");
  });
});
