import { describe, expect, it } from "vitest";
import { canTidy, cleanTitle, deleteWarning } from "./session-admin";

describe("任务的小整理", () => {
  it("改名：去空白、限 40 字、空的不收", () => {
    expect(cleanTitle("  周报   第二版 ")).toBe("周报 第二版");
    expect(cleanTitle("   ")).toBeNull();
    expect(cleanTitle(42)).toBeNull();
    expect(cleanTitle("字".repeat(60))).toHaveLength(40);
  });

  it("在干的活不能归档或删除", () => {
    expect(canTidy({ status: "running" })).toBe(false);
    expect(canTidy({ status: "waiting_approval" })).toBe(true);
  });

  it("等你收下的删除时提醒改动也会扔掉", () => {
    expect(deleteWarning({ status: "waiting_approval", worktreePath: "/x" })).toContain("还没收下的改动");
    expect(deleteWarning({ status: "done" })).toBe("删了找不回来。");
  });
});
