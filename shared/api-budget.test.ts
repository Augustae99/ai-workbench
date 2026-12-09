import { describe, expect, it } from "vitest";
import { apiBudget, shouldRetryWithoutThinking } from "./api-budget";

describe("接口字数上限", () => {
  it("DeepSeek 先给宽上限，想满了再关掉思考重答", () => {
    expect(apiBudget("deepseek-api", 0)).toEqual({ max_tokens: 32768 });
    expect(apiBudget("deepseek-api", 1)).toEqual({ max_tokens: 16384, thinking: { type: "disabled" } });
    expect(apiBudget("kimi-api" as never, 0)).toEqual({ max_tokens: 8192 });
    // 改写一句话这种小活：不先想、上限小
    expect(apiBudget("deepseek-api", 0, true)).toEqual({ max_tokens: 1024, thinking: { type: "disabled" } });
  });

  it("只有 DeepSeek 没答出字且是到顶停的才重答", () => {
    expect(shouldRetryWithoutThinking("deepseek-api", "", "length")).toBe(true);
    expect(shouldRetryWithoutThinking("deepseek-api", "PASS", "length")).toBe(false);
    expect(shouldRetryWithoutThinking("deepseek-api", "", "stop")).toBe(false);
    expect(shouldRetryWithoutThinking("kimi-api" as never, "", "length")).toBe(false);
  });
});
