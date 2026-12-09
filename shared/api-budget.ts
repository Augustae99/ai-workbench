/**
 * 走 OpenAI 兼容接口时给多少字数上限、要不要关掉「先想再答」。
 *
 * DeepSeek V4 Flash 默认会先想一大段，想的字也算在 max_tokens 里。检查别人的活时它可能想满 8192 就停了，
 * 一个字都没答（结束原因 length）。所以 DeepSeek 给宽一点的上限；真想满了，再关掉思考重答一次。
 */
import type { RunnerKind } from "./types";

export interface ApiBudget {
  readonly max_tokens: number;
  /** DeepSeek 的开关：{ type: "disabled" } 就不先想，直接答。 */
  readonly thinking?: { readonly type: "disabled" };
}

export function apiBudget(runner: RunnerKind, attempt: 0 | 1, quick = false): ApiBudget {
  if (runner !== "deepseek-api") return { max_tokens: quick ? 1024 : 8192 };
  if (quick) return { max_tokens: 1024, thinking: { type: "disabled" } };
  return attempt === 0 ? { max_tokens: 32768 } : { max_tokens: 16384, thinking: { type: "disabled" } };
}

/** 没答出字、而且是因为字数到顶停的：值得关掉思考再试一次。 */
export function shouldRetryWithoutThinking(runner: RunnerKind, text: string, finishReason: string | null | undefined): boolean {
  return runner === "deepseek-api" && !text.trim() && finishReason === "length";
}
