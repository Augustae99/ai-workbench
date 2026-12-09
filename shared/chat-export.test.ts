import { execFileSync } from "node:child_process";
import { mkdtempSync, readFileSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { describe, expect, it } from "vitest";

import { CHUNK_CHARS, docxText, exportChunks, exportCoverage, MAX_CHUNKS, mergePicks, parseChatExport, wantedExportFile } from "./chat-export";
import { isZip, zipEntries, zipText } from "./zip";

const chatgpt = [
  {
    title: "周报",
    mapping: {
      a: { message: { author: { role: "system" }, content: { parts: ["你是助手"] }, create_time: 1_700_000_000 } },
      b: { message: { author: { role: "user" }, content: { content_type: "text", parts: ["我在做一个叫 AI 工作台的本地应用"] }, create_time: 1_700_000_100 } },
      c: { message: { author: { role: "assistant" }, content: { parts: ["好的"] }, create_time: 1_700_000_200 } },
      d: { message: null },
      e: { message: { author: { role: "user" }, content: { parts: ["继续"] }, create_time: 1_700_000_300 } },
    },
  },
];
const claude = [
  {
    uuid: "1",
    name: "改文案",
    chat_messages: [
      { sender: "human", text: "我喜欢苹果式的简约界面，文案要大白话", created_at: "2026-11-01T10:00:00Z" },
      { sender: "assistant", text: "明白", created_at: "2026-11-01T10:00:05Z" },
      { sender: "human", text: "", content: [{ type: "text", text: "别用英文技术词" }], created_at: "2026-11-02T10:00:00Z" },
    ],
  },
];

describe("带进来：ChatGPT / Claude 导出的聊天记录", () => {
  it("只拿你自己说的话，认得两家的格式", () => {
    const g = parseChatExport([{ name: "conversations.json", text: JSON.stringify(chatgpt) }]);
    expect([g.source, g.conversations]).toEqual(["chatgpt", 1]);
    expect(g.mine.map((m) => m.text)).toEqual(["我在做一个叫 AI 工作台的本地应用", "继续"]);
    expect(g.mine[0]!.at).toBe(1_700_000_100_000);

    const c = parseChatExport([
      { name: "data/conversations.json", text: JSON.stringify(claude) },
      { name: "memories.json", text: JSON.stringify([{ conversations_memory: "- 他是独立开发者", updated_at: "2026-01-01T00:00:00Z", uuid: "0f1e2d3c-4b5a-6978-8a9b-0c1d2e3f4a5b" }]) },
      { name: "users.json", text: "{}" },
      { name: "坏的.json", text: "{oops" },
    ]);
    expect(c.source).toBe("claude");
    expect(c.mine.map((m) => m.text)).toEqual(["我喜欢苹果式的简约界面，文案要大白话", "别用英文技术词"]);
    expect(c.memories).toEqual(["他是独立开发者"]);
  });

  it("要读的文件：对话和记忆的 json", () => {
    expect(wantedExportFile("personal/conversations-000.json")).toBe(true);
    expect(wantedExportFile("memories.json")).toBe(true);
    expect(wantedExportFile("users.json")).toBe(false);
    expect(wantedExportFile("conversations.html")).toBe(false);
  });

  it("分段：原来记得的在前，新话在前，去掉「继续」和代码，重复的只留一句，有上限", () => {
    const exp = parseChatExport([
      { name: "conversations.json", text: JSON.stringify(chatgpt) },
      { name: "memories.json", text: JSON.stringify(["他是独立开发者"]) },
    ]);
    const chunks = exportChunks({ ...exp, mine: [...exp.mine, { text: "const a = () => { return [1]; };", at: 5 }, { text: "我在做一个叫 AI 工作台的本地应用", at: 1 }] });
    expect(chunks).toEqual(["- 【它原来记得的】他是独立开发者\n- 我在做一个叫 AI 工作台的本地应用"]);
    expect(exportCoverage(exp, chunks).lines).toBe(1);

    const many = { source: "claude" as const, conversations: 1, memories: [], mine: Array.from({ length: 2000 }, (_, i) => ({ text: `第 ${i} 句：${"字".repeat(200)}`, at: i })) };
    const big = exportChunks(many);
    expect(big.length).toBe(MAX_CHUNKS);
    expect(big.every((c) => c.length <= CHUNK_CHARS)).toBe(true);
    expect(big[0]!.startsWith("- 第 1999 句")).toBe(true);
  });

  it("几段挑出来的合在一起：几段都提到的排前面，重复的只留一条", () => {
    expect(mergePicks([["他喜欢短句", "他在做 AI 工作台"], ["他在做 AI 工作台。", "他用 Mac"]], 3)).toEqual(["他在做 AI 工作台", "他喜欢短句", "他用 Mac"]);
  });

  it("Word 里的正文", () => {
    expect(docxText('<w:body><w:p><w:r><w:t>张三</w:t></w:r></w:p><w:p><w:r><w:t>产品经理 &amp; 开发</w:t><w:tab/><w:t>上海</w:t></w:r></w:p></w:body>')).toBe("张三\n产品经理 & 开发\t上海");
  });

  it("读压缩包（真的用 zip 命令打的包，有压缩的也有不压缩的）", async () => {
    const dir = mkdtempSync(join(tmpdir(), "wb-zip-"));
    writeFileSync(join(dir, "conversations.json"), JSON.stringify(claude).repeat(1));
    writeFileSync(join(dir, "note.txt"), "hello");
    execFileSync("zip", ["-q", "-X", "a.zip", "conversations.json"], { cwd: dir });
    execFileSync("zip", ["-q", "-X", "-0", "a.zip", "note.txt"], { cwd: dir });
    const bytes = new Uint8Array(readFileSync(join(dir, "a.zip")));
    expect(isZip(bytes)).toBe(true);
    const entries = zipEntries(bytes);
    expect(entries.map((e) => e.name).sort()).toEqual(["conversations.json", "note.txt"]);
    expect(await zipText(bytes, entries.find((e) => e.name === "note.txt")!)).toBe("hello");
    const conv = JSON.parse(await zipText(bytes, entries.find((e) => e.name === "conversations.json")!));
    expect(conv[0].name).toBe("改文案");
    expect(() => zipEntries(new Uint8Array([1, 2, 3, 4, 5]))).toThrow();
  });
});
