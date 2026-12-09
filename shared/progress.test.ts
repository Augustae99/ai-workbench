import { describe, expect, it } from "vitest";

import { EMPTY_PROGRESS, activitiesFromLine, addActivities, classifyTool, keepTail, liveTextFromLine, progressText } from "./progress";

describe("干活时显示在干嘛", () => {
  it("认得 Claude Code 的工具调用", () => {
    const line = JSON.stringify({
      type: "assistant",
      message: { content: [{ type: "tool_use", name: "Read" }, { type: "tool_use", name: "Edit" }] },
    });
    expect(activitiesFromLine(line)).toEqual(["read", "edit"]);
  });

  it("认得 DSH 的步骤和工具调用；认不出的行不算", () => {
    expect(activitiesFromLine(JSON.stringify({ type: "status", phase: "step_start", step: 1 }))).toEqual(["think"]);
    expect(activitiesFromLine(JSON.stringify({ type: "tool_call", name: "bash" }))).toEqual(["run"]);
    expect(activitiesFromLine(JSON.stringify({ type: "tool_call", call: { tool: "apply_patch" } }))).toEqual(["edit"]);
    expect(activitiesFromLine("not json")).toEqual([]);
    expect(activitiesFromLine(JSON.stringify({ type: "status", phase: "step_end" }))).toEqual([]);
  });

  it("拼成一句人话，不带文件名", () => {
    let s = EMPTY_PROGRESS;
    expect(progressText(s)).toBe("");
    s = addActivities(s, ["think", "read", "read", "search", "edit", "run", "edit"]);
    expect(progressText(s)).toBe("第 7 步 · 正在改文件 · 看了 3 处、改了 2 处、操作了 1 次");
    expect(classifyTool("Glob")).toBe("search");
    expect(classifyTool("Write")).toBe("edit");
  });
});

describe("点开头像看它正在写什么", () => {
  it("Claude 的文字块整段给；工具调用的参数不收", () => {
    const line = JSON.stringify({ type: "assistant", message: { content: [{ type: "text", text: "第一句。" }, { type: "tool_use", name: "Edit", input: { file_path: "a.ts" } }] } });
    expect(liveTextFromLine(line)).toEqual({ text: "第一句。", append: false });
    expect(liveTextFromLine(JSON.stringify({ type: "assistant", message: { content: [{ type: "tool_use", name: "Bash", input: { command: "rm" } }] } }))).toBeNull();
  });

  it("一小段一小段吐的字接在后面", () => {
    expect(liveTextFromLine(JSON.stringify({ type: "text_delta", delta: "你好" }))).toEqual({ text: "你好", append: true });
    expect(liveTextFromLine(JSON.stringify({ type: "content_delta", delta: { text: "世界" } }))).toEqual({ text: "世界", append: true });
    expect(liveTextFromLine("不是 JSON")).toBeNull();
    expect(liveTextFromLine(JSON.stringify({ type: "final", text: "最终" }))).toBeNull();
  });

  it("只留最后一小段", () => {
    expect(keepTail("一二三四五", 3)).toBe("…三四五");
    expect(keepTail("短", 3)).toBe("短");
  });
});
