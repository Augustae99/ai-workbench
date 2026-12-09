/**
 * 提示词增强：把你说的那句话改写得更清楚、更完整，再交给三位开工。
 * 只改写，不派活；改写的结果先给你看，你点「用这句」才放进输入框。
 */
import type { AgentRole } from "./types";

export type EnhanceMode = "new" | "revise" | "continue";

export const ENHANCE_MAX_INPUT = 2000;

export function enhancePrompt(input: { readonly text: string; readonly mode: EnhanceMode; readonly taskTitle?: string }): string {
  const where =
    input.mode === "revise"
      ? `这是用户对已经做好的「${input.taskTitle ?? "这件事"}」提的修改意见。`
      : input.mode === "continue"
        ? `这是用户在「${input.taskTitle ?? "这件事"}」做完后接着说的话。`
        : "这是用户要交给 AI 团队去做的一件新事。";
  return [
    where,
    `用户原话：${input.text}`,
    "请把这句话改写得更清楚、更完整，让 AI 一看就知道要做成什么样。",
    "规矩：保持原意，用用户自己的口吻（第一人称）、大白话；可以把要做成什么、给谁看、大概多长、什么格式、要注意什么说清楚，但用户没提、又猜不准的事不要替用户编，宁可不写；不超过 150 字。",
    "只输出改写后的那段话，不要解释、不要加引号、不要加「改写后：」这种开头。",
  ].join("\n\n");
}

/** 收拾模型的回答：去掉引号、「改写后：」开头、多余空行；太长截到 400 字；没内容返回 null。 */
export function cleanEnhanced(output: string): string | null {
  let text = output.trim();
  text = text.replace(/^(改写后|改写|增强后|优化后)[的版本]*[:：]\s*/u, "");
  text = text.replace(/^["“「『]+|["”」』]+$/gu, "").trim();
  text = text.replace(/\n{3,}/g, "\n\n");
  if (!text) return null;
  return [...text].slice(0, 400).join("");
}

/**
 * 找谁来改写：花钱最少、最快的那位。先用走接口的 DeepSeek（几秒、几分钱），
 * 没有再用总指挥（Claude 命令行，用订阅额度）。
 */
export function pickEnhancer(roles: ReadonlyArray<AgentRole>, ready: (role: AgentRole) => boolean): AgentRole | null {
  const usable = roles.filter(ready);
  return (
    usable.find((r) => r.runner === "deepseek-api") ??
    usable.find((r) => r.layer === "lead") ??
    usable[0] ??
    null
  );
}
