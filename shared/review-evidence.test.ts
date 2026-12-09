import { describe, expect, it } from "vitest";

import { reviewEvidence } from "./review-evidence";

const base = { contentOnly: false, output: "第一句。第二句。第三句。", diffSummary: "0 个文件", gateLogs: "通过", changedFiles: [] as string[] };

describe("交给质检看的材料", () => {
  it("写东西的活只看正文", () => {
    expect(reviewEvidence({ ...base, contentOnly: true })).toBe("产出内容：\n第一句。第二句。第三句。");
  });

  it("改代码的活一个文件都没改时，把正文也给质检看", () => {
    const text = reviewEvidence(base);
    expect(text).toContain("回答正文");
    expect(text).toContain("第一句。第二句。第三句。");
    expect(text).toContain("机器检查结果：\n通过");
  });

  it("改了文件就照旧只看改动", () => {
    const text = reviewEvidence({ ...base, changedFiles: ["a.ts"], fullDiff: "+x" });
    expect(text).not.toContain("回答正文");
    expect(text).toContain("改动内容：\n+x");
  });
});
