import { describe, expect, it } from "vitest";

import type { AgentRole, WorkbenchConfig } from "./types";
import { AUTH_FAIL_TTL_MS, AI_FAMILY_BY_ID, aiStatus, familyOf, roleReady, roleStatus, splitAiFamilies } from "./ai-family";

const noKeys = Object.fromEntries(
  ["deepseek", "qwen", "glm", "kimi", "minimax", "hunyuan", "anthropic", "gemini", "openai", "grok", "muse", "custom"].map(
    (id) => [id, false],
  ),
) as WorkbenchConfig["apiKeyStatus"];

function config(patch: Partial<WorkbenchConfig> = {}) {
  return {
    apiKeyStatus: { ...noKeys, deepseek: true },
    cliInstalled: { claude: true, gemini: true, codex: false, dsh: true },
    customEndpoint: { baseUrl: "", defaultModel: "", hasKey: false },
    demoMode: false,
    hiddenAis: [] as string[],
    aiAuthFailedAt: {} as Record<string, number>,
    ...patch,
  };
}

function role(patch: Partial<AgentRole> & Pick<AgentRole, "id" | "name" | "runner">): AgentRole {
  return {
    layer: "execute",
    track: "code",
    model: "m",
    writable: true,
    enabled: true,
    instructions: "x",
    whenToUse: "x",
    ...patch,
  };
}

describe("AI 清单", () => {
  it("把命令行和官方接口归到同一家", () => {
    expect(familyOf("codex-cli")?.id).toBe("gpt");
    expect(familyOf("openai-api")?.id).toBe("gpt");
    expect(familyOf("dsh-cli")?.id).toBe("deepseek");
    expect(familyOf("demo")).toBeNull();
  });

  it("接上的放上面，没接上的收进「更多 AI」", () => {
    const { mine, more } = splitAiFamilies(config());
    expect(mine.map((f) => f.id)).toEqual(["claude", "deepseek", "gemini"]);
    expect(more.map((f) => f.id)).toContain("gpt");
    expect(more.map((f) => f.id)).toContain("kimi");
  });

  it("关掉、没接上、登录过期分别标出来；过期标记会自己失效", () => {
    const now = 1_000_000_000;
    expect(aiStatus(AI_FAMILY_BY_ID.gemini, config({ hiddenAis: ["gemini"] }), null, now).state).toBe("off");
    expect(aiStatus(AI_FAMILY_BY_ID.gpt, config(), "codex-cli", now).label).toBe("没装命令行");
    expect(aiStatus(AI_FAMILY_BY_ID.kimi, config(), null, now).label).toBe("没接上");
    const expired = config({ aiAuthFailedAt: { gemini: now - 1000 } });
    expect(aiStatus(AI_FAMILY_BY_ID.gemini, expired, "gemini-cli", now).label).toBe("登录过期了");
    expect(aiStatus(AI_FAMILY_BY_ID.gemini, expired, "gemini-cli", now + AUTH_FAIL_TTL_MS).state).toBe("ready");
  });

  it("DSH 要命令行和 DeepSeek Key 都在", () => {
    const dsh = role({ id: "e", name: "执行", runner: "dsh-cli" });
    expect(roleReady(dsh, config())).toBe(true);
    expect(roleStatus(dsh, config({ apiKeyStatus: noKeys })).state).toBe("missing");
  });

  it("演练模式下谁都能用", () => {
    const gpt = role({ id: "g", name: "GPT", runner: "openai-api" });
    expect(roleReady(gpt, config({ demoMode: true }))).toBe(true);
  });
});
