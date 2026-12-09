import { describe, expect, it } from "vitest";

import { addNotes, cleanNote, demoDigest, learnPrompt, looksSensitive, memoryMarkdown, parseNotes, readNotes, type MemoryNote } from "./memory";

let n = 0;
const id = () => `m${++n}`;

describe("它记得的你", () => {
  it("一句话去掉项目符号、最多 80 字；空的、「无」、像隐私的不收", () => {
    expect(cleanNote("- 他在做一个 AI 工作台")).toBe("他在做一个 AI 工作台");
    expect(cleanNote("3. 喜欢短句")).toBe("喜欢短句");
    expect(cleanNote("字".repeat(100))).toHaveLength(80);
    expect(cleanNote("无")).toBeNull();
    expect(cleanNote("他的电话是 138 0013 8000")).toBeNull();
    expect(cleanNote("密码是 abc")).toBeNull();
    expect(looksSensitive("sk-abcdefghijklmnopqrstuv")).toBe(true);
    expect(looksSensitive("喜欢苹果式的简洁设计")).toBe(false);
  });

  it("加的时候去掉重复的；超过 60 句先挤掉最早的「自己学的」", () => {
    const first = addNotes([], ["喜欢短句", "在做 AI 工作台"], "you", 1, id);
    expect(first.added).toHaveLength(2);
    const again = addNotes(first.list, ["喜欢短句。", "不喜欢英文技术词"], "auto", 2, id, "s1");
    expect(again.added.map((x) => [x.text, x.fromSession])).toEqual([["不喜欢英文技术词", "s1"]]);
    let list: MemoryNote[] = again.list;
    for (let i = 0; i < 70; i++) list = addNotes(list, [`第 ${i} 条自己学的事情`], "auto", 10 + i, id).list;
    expect(list).toHaveLength(60);
    expect(list.filter((x) => x.source === "you")).toHaveLength(2);
  });

  it("带给 AI 的那段：你写的优先，不超过 1500 字", () => {
    const notes: MemoryNote[] = [
      { id: "a", text: "自己学的一条", source: "auto", at: 5 },
      { id: "b", text: "你写的一条", source: "you", at: 1 },
    ];
    const md = memoryMarkdown(notes);
    expect(md.indexOf("你写的一条")).toBeLessThan(md.indexOf("自己学的一条"));
    expect(memoryMarkdown([])).toBe("");
    const many = Array.from({ length: 60 }, (_, i): MemoryNote => ({ id: `x${i}`, text: "字".repeat(70), source: "you", at: i }));
    expect(memoryMarkdown(many).length).toBeLessThanOrEqual(1500);
  });

  it("从 AI 回答里取一条条；演练模式照原样挑", () => {
    expect(parseNotes("好的：\n- 他在做读书会\n- 他喜欢短句\n说明：以上")).toEqual(["他在做读书会", "他喜欢短句"]);
    expect(parseNotes("无")).toEqual([]);
    expect(demoDigest("- 我在做读书会\n- 我喜欢短句")).toEqual(["我在做读书会", "我喜欢短句"]);
    expect(demoDigest("我在做读书会。周末办活动。")).toEqual(["我在做读书会", "周末办活动"]);
    expect(learnPrompt({ asks: ["写周报"], result: "正文", known: [] })).toContain("写周报");
  });

  it("读存下来的：坏数据丢掉", () => {
    expect(readNotes([{ id: "a", text: " 好 ", source: "weird", at: 1 }, { text: "没 id" }, null])).toEqual([
      { id: "a", text: "好", source: "you", at: 1 },
    ]);
    expect(readNotes("x")).toEqual([]);
  });
});
