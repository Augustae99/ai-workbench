import { describe, expect, it } from "vitest";

import { isOlderChoice, mergeFetched, modelLabel, modelMenu, normalizeModelId } from "./model-catalog";

describe("模型清单", () => {
  it("Claude 列全：最新四款摊开，Opus 5 / Sonnet 5 / Fable 5 / Opus 4.8 在更早的版本里", () => {
    const menu = modelMenu("claude-cli")!;
    expect(menu.latest.map((m) => m.id)).toEqual([
      "claude-opus-5-5",
      "claude-sonnet-5-5",
      "claude-haiku-5-5",
      "claude-fable-5-2",
    ]);
    const older = menu.older.map((m) => m.id);
    for (const id of ["claude-opus-5", "claude-sonnet-5", "claude-fable-5", "claude-fable-5-1", "claude-opus-4-8"]) {
      expect(older).toContain(id);
    }
    // Claude Code 的别名也认得，老员工的 opus / default 不会丢
    expect(older).toContain("opus");
    expect(older).toContain("default");
  });

  it("每家最新的在前，同一家里没有重复", () => {
    for (const runner of ["claude-cli", "anthropic-api", "openai-api", "codex-cli", "gemini-api", "grok-api", "openrouter-api"] as const) {
      const menu = modelMenu(runner)!;
      const ids = [...menu.latest, ...menu.older].map((m) => m.id);
      expect(new Set(ids).size).toBe(ids.length);
      expect(menu.latest.length).toBeGreaterThan(0);
    }
  });

  it("API 版 Claude 不列 Claude Code 的别名", () => {
    const ids = modelMenu("anthropic-api")!.older.map((m) => m.id);
    expect(ids).not.toContain("opus");
    expect(ids).not.toContain("default");
  });

  it("没收录的接口返回 null，拉取到的列表照样能选", () => {
    expect(modelMenu("qwen-api")).toBeNull();
    const merged = mergeFetched(null, ["qwen3.8-flash", "qwen3.7-max", "qwen3.8-flash"]);
    expect(merged.latest.map((m) => m.id)).toEqual(["qwen3.8-flash", "qwen3.7-max"]);
  });

  it("拉取到的新型号放进更早的版本末尾，已有的不重复", () => {
    const merged = mergeFetched(modelMenu("grok-api"), ["grok-4.7", "grok-5-preview"]);
    expect(merged.latest.map((m) => m.id)).toContain("grok-4.7");
    expect(merged.older.at(-1)?.id).toBe("grok-5-preview");
    expect(merged.older.filter((m) => m.id === "grok-4.7")).toHaveLength(0);
  });

  it("老写法 default（…）认成 default，名字好记", () => {
    expect(normalizeModelId("default（使用 Claude Code 默认主力）")).toBe("default");
    expect(modelLabel("claude-cli", "claude-opus-5-5")).toBe("Opus 5.5");
    expect(modelLabel("claude-cli", "default（使用 Claude Code 默认主力）")).toBe("跟着 Claude Code 默认");
    expect(modelLabel("qwen-api", "qwen3.8-flash")).toBe("qwen3.8-flash");
  });

  it("选中的是旧版本时要自动展开", () => {
    const menu = modelMenu("claude-cli")!;
    expect(isOlderChoice(menu, "claude-opus-4-8")).toBe(true);
    expect(isOlderChoice(menu, "claude-opus-5-5")).toBe(false);
    expect(isOlderChoice(menu, "什么也不是")).toBe(false);
  });
});
