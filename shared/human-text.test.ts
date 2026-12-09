import { describe, expect, it } from "vitest";

import { humanize, techCount } from "./human-text";

describe("结果只给人话，技术细节收起来", () => {
  it("文件名、行内代码、代码块都单独拿出来", () => {
    const pieces = humanize(
      "完成了。**改动清单**：\n- 新增 `shared/voice.ts` + shared/voice.test.ts（4 个测试）\n- 调用 `supportsRecognition()`\n```ts\nconst a = 1;\nconst b = 2;\n```\n就这些。",
    );
    expect(pieces.filter((p) => p.kind === "tech").map((p) => [p.text, p.kind === "tech" ? p.label : ""])).toEqual([
      ["shared/voice.ts", "文件"],
      ["shared/voice.test.ts", "文件"],
      ["supportsRecognition()", "代码"],
    ]);
    const block = pieces.find((p) => p.kind === "block");
    expect(block).toMatchObject({ lang: "ts", lines: 2 });
    expect(pieces.find((p) => p.kind === "text" && p.bold)?.text).toBe("改动清单");
    expect(techCount(pieces)).toBe(4);
  });

  it("纯人话原样保留，标题记号去掉", () => {
    const pieces = humanize("## 你能用到的\n点一下就能说。");
    expect(pieces).toEqual([{ kind: "text", text: "你能用到的\n点一下就能说。" }]);
  });
});
