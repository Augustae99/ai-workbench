import { describe, expect, it } from "vitest";

import { docBlocks, exportName } from "./doc-blocks";

describe("排成一页文档", () => {
  it("标题、段落、列表、引用分开", () => {
    const blocks = docBlocks("# 小红书文案\n\n第一段。\n接着说。\n\n- 好处一\n- 好处二\n\n1. 第一步\n2. 第二步\n\n> 一句金句\n\n---\n");
    expect(blocks).toEqual([
      { kind: "heading", level: 1, text: "小红书文案" },
      { kind: "para", text: "第一段。\n接着说。" },
      { kind: "list", ordered: false, items: ["好处一", "好处二"] },
      { kind: "list", ordered: true, items: ["第一步", "第二步"] },
      { kind: "quote", text: "一句金句" },
    ]);
  });

  it("代码块不拆开，原样留着给收起来", () => {
    const blocks = docBlocks("看这里：\n```\n- 不是列表\n# 不是标题\n```");
    expect(blocks).toHaveLength(1);
    expect(blocks[0]).toMatchObject({ kind: "para" });
  });

  it("没写任何记号的就是几段话", () => {
    expect(docBlocks("一句。\n\n两句。").map((b) => b.kind)).toEqual(["para", "para"]);
  });

  it("导出的文件名用任务标题", () => {
    expect(exportName("写一段介绍/工作台的文案")).toBe("写一段介绍 工作台的文案.md");
    expect(exportName("  ")).toBe("成果.md");
  });
});
