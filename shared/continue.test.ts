import { describe, expect, it } from "vitest";

import { canContinue, canRevise, cleanReviewNote, stuckMessage, cleanNotes, continuationPrompt, reviseTargets, revisionPrompt } from "./continue";
import type { TaskSession } from "./types";

const base: TaskSession = {
  id: "s1",
  title: "点评工作台",
  category: "code",
  status: "error",
  reworkRound: 0,
  createdAt: 1,
  updatedAt: 2,
  steps: [
    { id: "a", kind: "user", title: "你的指令", content: "你觉得我这个 AI 工作台做得怎么样呢？", status: "info", at: 1 },
    { id: "b", kind: "work", title: "Claude开发 正在干活", content: "工作在独立复印件", status: "running", at: 2 },
    { id: "c", kind: "alert", title: "任务中途出错已停止", content: "「Claude开发」这次没跑完", status: "reject", at: 3 },
  ],
};

describe("在同一个对话里接着说", () => {
  it("只有停下来的任务能接着说", () => {
    expect(canContinue({ status: "error" })).toBe(true);
    expect(canContinue({ status: "done" })).toBe(true);
    expect(canContinue({ status: "cancelled" })).toBe(true);
    expect(canContinue({ status: "running" })).toBe(false);
    expect(canContinue({ status: "waiting_approval" })).toBe(false);
    expect(canContinue({ status: "paused" })).toBe(false);
  });

  it("把之前说过什么、卡在哪带给员工", () => {
    const text = continuationPrompt(base, "继续干活");
    expect(text).toContain("你觉得我这个 AI 工作台做得怎么样呢？");
    expect(text).toContain("中途出错");
    expect(text).toContain("这次没跑完");
    expect(text.endsWith("这次要做：继续干活")).toBe(true);
  });
});

describe("指着说哪里不对", () => {
  const base = {
    id: "s1",
    title: "写说明",
    category: "code" as const,
    status: "waiting_approval" as const,
    reworkRound: 0,
    workspacePath: "/p",
    createdAt: 1,
    updatedAt: 1,
    steps: [
      { id: "u", kind: "user" as const, title: "你的指令", content: "写一份新手说明", status: "info" as const, at: 1 },
      { id: "m", kind: "summary" as const, title: "做完了", content: "写好了说明。", status: "info" as const, at: 2 },
    ],
  };

  it("只有等你收下、还没放进项目的干活任务能接着改", () => {
    expect(canRevise(base)).toBe(true);
    expect(canRevise({ ...base, status: "done" })).toBe(false);
    expect(canRevise({ ...base, merged: true })).toBe(false);
    expect(canRevise({ ...base, category: "chat" })).toBe(false);
    expect(canRevise({ ...base, status: "running" })).toBe(false);
    expect(canRevise({ ...base, status: "paused" })).toBe(true); // 卡住了也能告诉它怎么改
  });

  it("清理意见：去掉空的、不认识的，最多 8 条", () => {
    const notes = cleanNotes([{ note: " 短一点 ", target: "第一段" }, { note: "" }, "x", null, { note: "加个例子" }]);
    expect(notes).toEqual([{ note: "短一点", target: "第一段" }, { note: "加个例子" }]);
    expect(cleanNotes(Array.from({ length: 12 }, () => ({ note: "a" })))).toHaveLength(8);
    expect(cleanNotes("nope")).toEqual([]);
  });

  it("发给员工的话带上原要求、上一版结果和要改的几处，并要求别推翻重来", () => {
    const prompt = revisionPrompt(base, [{ target: "docs/a.md", note: "改短" }, { note: "语气轻松点" }]);
    expect(prompt).toContain("写一份新手说明");
    expect(prompt).toContain("写好了说明");
    expect(prompt).toContain("1. 「docs/a.md」：改短");
    expect(prompt).toContain("2. 语气轻松点");
    expect(prompt).toContain("不要推翻重来");
  });

  it("能指的地方：每段话和每个文件，不含「怎么看到」那行", () => {
    const targets = reviseTargets("第一段写了安装步骤。\n怎么看到：打开文件夹\n\n第二段", ["docs/新手指南.md", "docs/新手指南.md"]);
    expect(targets.map((t) => t.label)).toEqual(["第一段写了安装步骤。", "docs/新手指南.md".split("/").pop()]);
    expect(targets[1]).toMatchObject({ kind: "file", value: "docs/新手指南.md" });
  });
});

describe("卡住时说人话", () => {
  it("自动检查没过：一句大白话，原始记录收进技术详情", () => {
    const msg = stuckMessage("机器检查未通过：\nnpm test 退出码 1\nFAIL a.test.ts");
    expect(msg.split("\n")[0]).toBe("自动检查一直没通过（比如测试没跑过、有地方写错了）。");
    expect(msg).toContain("```log\nnpm test 退出码 1");
    expect(msg).toContain("告诉它怎么改");
  });
  it("检查的同事打回：把意见原样给你看", () => {
    const msg = stuckMessage("第 2 条要求没做到");
    expect(msg).toContain("第 2 条要求没做到");
    expect(msg).not.toContain("```");
  });

  it("质检意见给人看时去掉 REJECT 和机器读的 JSON", () => {
    const raw = 'REJECT\n\n问题：没有正文。\n\n{"criteria":[{"text":"a","pass":false}]}';
    expect(cleanReviewNote(raw)).toBe("问题：没有正文。");
    expect(stuckMessage(raw)).not.toContain("REJECT");
    expect(stuckMessage(raw)).not.toContain("criteria");
  });
});
