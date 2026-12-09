/**
 * 交给质检看的材料。
 * 写东西的活看正文；改代码的活看改动清单。改代码的活要是一个文件都没改（比如只要一段文字），
 * 也把它写的正文一起给质检，不然质检什么都看不到，只能一遍遍打回（2026-12-07 真任务里踩到的坑）。
 */
export function reviewEvidence(input: {
  readonly contentOnly: boolean;
  readonly output: string;
  readonly changedFiles: ReadonlyArray<string>;
  readonly diffSummary: string;
  readonly fullDiff?: string;
  readonly gateLogs: string;
}): string {
  if (input.contentOnly) return `产出内容：\n${input.output}`;
  const parts = [`客观改动清单：\n${input.diffSummary}`, `改动内容：\n${input.fullDiff || "（这次没有改文件）"}`];
  if (input.changedFiles.length === 0 && input.output.trim()) {
    parts.push(`这次没有改文件，下面是它交出来的回答正文，请按验收标准审这段正文：\n${input.output.trim()}`);
  }
  parts.push(`机器检查结果：\n${input.gateLogs}`);
  return parts.join("\n\n");
}
