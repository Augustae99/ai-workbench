import { describe, expect, it } from "vitest";
import { cleanEnhanced, enhancePrompt, pickEnhancer } from "./enhance";
import type { AgentRole } from "./types";

const role = (p: Partial<AgentRole>) => ({ id: "x", name: "x", layer: "execute", runner: "demo", model: "m", writable: false, ...p }) as AgentRole;

describe("提示词增强", () => {
  it("提示词带上原话和场合，不许替用户编", () => {
    const p = enhancePrompt({ text: "写个周报", mode: "new" });
    expect(p).toContain("用户原话：写个周报");
    expect(p).toContain("不要替用户编");
    expect(enhancePrompt({ text: "短一点", mode: "revise", taskTitle: "写个周报" })).toContain("对已经做好的「写个周报」提的修改意见");
  });

  it("收拾回答：去引号和开头，空的算没改写出来", () => {
    expect(cleanEnhanced("改写后：「帮我写一份这周的周报」")).toBe("帮我写一份这周的周报");
    expect(cleanEnhanced('"写周报"')).toBe("写周报");
    expect(cleanEnhanced("   ")).toBeNull();
    expect(cleanEnhanced("字".repeat(500))).toHaveLength(400);
  });

  it("先找走接口的 DeepSeek，没有就找总指挥", () => {
    const lead = role({ id: "lead", layer: "lead", runner: "claude-cli" });
    const qa = role({ id: "qa", layer: "review", runner: "deepseek-api" });
    expect(pickEnhancer([lead, qa], () => true)?.id).toBe("qa");
    expect(pickEnhancer([lead, qa], (r) => r.id !== "qa")?.id).toBe("lead");
    expect(pickEnhancer([lead], () => false)).toBeNull();
  });
});
