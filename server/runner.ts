import { EMPTY_PROGRESS, activitiesFromLine, addActivities, keepTail, liveTextFromLine, progressText } from "../shared/progress";
import Anthropic from "@anthropic-ai/sdk";
import { execFile, spawn } from "node:child_process";
import { existsSync, mkdirSync, writeFileSync } from "node:fs";
import { homedir, tmpdir } from "node:os";
import { delimiter, join } from "node:path";
import { promisify } from "node:util";
import OpenAI from "openai";

import { API_PROVIDER_BY_RUNNER } from "../shared/providers";
import { apiBudget, shouldRetryWithoutThinking } from "../shared/api-budget";
import type { AgentRole, RunnerKind } from "../shared/types";
import { abortError, isAbortError } from "./running";
import { clearAiAuthFailed, markAiAuthFailed, readKeys, readRawConfig, saveQuota } from "./store";
import { parseClaudeRateLimit } from "../shared/quota";
import { withReplyLanguage } from "../shared/i18n";

const exec = promisify(execFile);
const userShell = process.env.SHELL || "/bin/zsh";

export interface RunResult {
  readonly text: string;
  readonly inputTokens: number | null;
  readonly outputTokens: number | null;
  readonly billing: "api" | "subscription" | "demo";
  readonly costCny: number;
  readonly missingTokens: boolean;
  readonly durationMs: number;
  /** 这一轮真正交给模型的名字；拿不到时为 undefined。 */
  readonly model?: string;
}

/**
 * DSH 没有 --model 参数，模型写在 profile 的 agent-default-model 插件里。
 * 用 --patch 叠一层只改模型的配置，不动用户自己的 DSH 设置。
 * 只接受看起来像模型名的字符串，防止把奇怪内容写进 YAML。
 */
export function dshModelPatch(model: string | undefined): { readonly model: string; readonly yaml: string } | null {
  const name = model?.trim() ?? "";
  if (!name || name.startsWith("default") || !/^[a-z0-9][a-z0-9.\-]{1,63}$/i.test(name)) return null;
  return {
    model: name,
    yaml: `- id: agent-default-model\n  config:\n    provider: deepseek-official\n    model: ${name}\n`,
  };
}

function dshModelPatchArgs(model: string | undefined): string[] {
  const patch = dshModelPatch(model);
  if (!patch) return [];
  const dir = join(tmpdir(), "ai-workbench-dsh");
  mkdirSync(dir, { recursive: true });
  const file = join(dir, `model-${patch.model}.yml`);
  writeFileSync(file, patch.yaml, "utf8");
  return ["--patch", file];
}

/** Reference CNY per 1M tokens (approximate public rates; shown strictly as reference estimates). */
const REFERENCE_RATES_CNY_PER_M: Readonly<Record<string, { in: number; out: number }>> = {
  claude: { in: 22, out: 110 },
  opus: { in: 36, out: 180 },
  sonnet: { in: 22, out: 110 },
  haiku: { in: 6, out: 30 },
  gpt: { in: 15, out: 60 },
  codex: { in: 15, out: 60 },
  gemini: { in: 2.2, out: 18 },
  deepseek: { in: 2, out: 8 },
  qwen: { in: 2.5, out: 10 },
  glm: { in: 4, out: 16 },
  kimi: { in: 4, out: 16 },
  moonshot: { in: 4, out: 16 },
  minimax: { in: 2, out: 8 },
  hunyuan: { in: 3, out: 12 },
  grok: { in: 15, out: 60 },
  muse: { in: 12, out: 48 },
};

function createOpenAiCompatClient(
  runner: RunnerKind,
  keyOverride?: string,
  baseUrlOverride?: string,
): { readonly client: OpenAI; readonly fallbackModels: ReadonlyArray<string>; readonly label: string } {
  const spec = API_PROVIDER_BY_RUNNER[runner];
  if (!spec || runner === "anthropic-api") {
    throw new Error(`不支持的接口类型：${runner}`);
  }
  const keys = readKeys();
  const rawCfg = readRawConfig();
  const isCustom = runner === "custom-api";
  const resolvedBaseUrl = isCustom
    ? (baseUrlOverride?.trim() || rawCfg.customBaseUrl.trim())
    : (process.env[spec.fakeEnvVar] ?? spec.baseUrl);
  if (isCustom && !resolvedBaseUrl) {
    throw new Error("请先填写自定义 / 本地模型的接口地址（例如 http://127.0.0.1:11434/v1）。");
  }
  const rawKey = keyOverride?.trim() || keys[spec.id]?.trim();
  const apiKey = rawKey || (isCustom ? "local-no-key" : "");
  if (!apiKey) {
    throw new Error(`请先填写 ${spec.name} 的 API Key。`);
  }
  const fallbackModels =
    isCustom && rawCfg.customModel.trim() ? [rawCfg.customModel.trim()] : spec.defaultModels;
  return {
    client: new OpenAI({ apiKey, ...(resolvedBaseUrl ? { baseURL: resolvedBaseUrl } : {}) }),
    fallbackModels,
    label: spec.name,
  };
}

export type CliFailureKind = "auth" | "quota" | "network" | null;

/** Turn known CLI/API failure text into a plain Chinese explanation. */
export function classifyCliFailure(text: string, stderr = ""): CliFailureKind {
  const hay = `${text}\n${stderr}`;
  if (
    /Failed to authenticate|login reached its time limit|cannot be renewed|claude auth login|CLAUDE_CODE_OAUTH_TOKEN|not logged in|OAuth token|authentication[_ ]error|Please run .*login|invalid api key|401/i.test(
      hay,
    )
  ) {
    return "auth";
  }
  if (/credit balance is too low|insufficient[_ ]quota|quota exceeded|rate limit|429|too many requests/i.test(hay)) {
    return "quota";
  }
  if (/ECONNREFUSED|ENOTFOUND|ETIMEDOUT|network error|fetch failed/i.test(hay)) {
    return "network";
  }
  return null;
}

function cliFailureMessage(roleName: string, kind: CliFailureKind): string {
  if (kind === "auth") {
    return `「${roleName}」的模型登录过期了。请在终端运行 claude auth login 重新登录，或到设置里换一个可用模型。`;
  }
  if (kind === "quota") {
    return `「${roleName}」的模型额度或频率到上限了。等一会儿再试，或到设置里换一个可用模型。`;
  }
  return `「${roleName}」连不上模型服务。检查网络后再试。`;
}

export function estimateReferenceCostCny(
  model: string,
  inputTokens: number | null,
  outputTokens: number | null,
): { readonly costCny: number; readonly missingTokens: boolean } {
  if (inputTokens === null && outputTokens === null) {
    return { costCny: 0, missingTokens: true };
  }
  const lower = model.toLowerCase();
  let rate = { in: 15, out: 60 };
  for (const [key, value] of Object.entries(REFERENCE_RATES_CNY_PER_M)) {
    if (lower.includes(key)) {
      rate = value;
      break;
    }
  }
  const inCost = ((inputTokens ?? 0) / 1_000_000) * rate.in;
  const outCost = ((outputTokens ?? 0) / 1_000_000) * rate.out;
  return { costCny: Number((inCost + outCost).toFixed(4)), missingTokens: false };
}

let cachedShellPath: string | null = null;

export async function resolveShellPath(): Promise<string> {
  if (cachedShellPath) return cachedShellPath;
  const home = homedir();
  const extras = [
    "/opt/homebrew/bin",
    "/usr/local/bin",
    join(home, ".local/bin"),
    join(home, ".npm-global/bin"),
    join(home, ".local/share/vite-plus/fallback-bin"),
  ];
  let loginPath = process.env.PATH ?? "";
  try {
    const { stdout } = await exec(userShell, ["-lic", 'printf %s "$PATH"'], { timeout: 6000 });
    if (stdout.trim()) loginPath = stdout.trim();
  } catch {
    // Fall back to existing PATH + standard macOS bin folders.
  }
  const seen = new Set<string>();
  const parts = [...loginPath.split(delimiter), ...extras, ...(process.env.PATH ?? "").split(delimiter)].filter(
    (p) => {
      if (!p || seen.has(p)) return false;
      seen.add(p);
      return true;
    },
  );
  cachedShellPath = parts.join(delimiter);
  return cachedShellPath;
}

export async function resolveCommand(cmd: string): Promise<string | null> {
  const pathStr = await resolveShellPath();
  for (const dir of pathStr.split(delimiter)) {
    const candidate = join(dir, cmd);
    if (existsSync(candidate)) return candidate;
  }
  try {
    const { stdout } = await exec(userShell, ["-lic", `command -v ${cmd}`], { timeout: 6000 });
    const found = stdout.trim().split("\n").at(-1)?.trim() ?? "";
    return found || null;
  } catch {
    return null;
  }
}

export async function detectCliInstalled(): Promise<{
  readonly claude: boolean;
  readonly gemini: boolean;
  readonly codex: boolean;
  readonly dsh: boolean;
}> {
  cachedShellPath = null;
  const [claude, gemini, codex, dsh] = await Promise.all([
    resolveCommand("claude"),
    resolveCommand("gemini"),
    resolveCommand("codex"),
    resolveCommand("dsh"),
  ]);
  return {
    claude: Boolean(claude),
    gemini: Boolean(gemini),
    codex: Boolean(codex),
    dsh: Boolean(dsh),
  };
}

export async function fetchModelsForRunner(
  runner: RunnerKind,
  keyOverride?: string,
  baseUrlOverride?: string,
): Promise<string[]> {
  const keys = readKeys();
  if (runner === "demo") return ["演练模式（零消耗）"];
  if (runner === "claude-cli") {
    return [
      "default（使用 Claude Code 默认主力）",
      "opus",
      "sonnet",
      "haiku",
    ];
  }
  if (runner === "gemini-cli") return ["default（使用 Gemini CLI 默认主力）"];
  if (runner === "codex-cli") return ["default（使用 Codex 默认主力）"];
  if (runner === "dsh-cli") return ["default（使用 DSH 默认模型）"];

  if (runner === "anthropic-api") {
    const apiKey = keyOverride?.trim() || keys.anthropic;
    if (!apiKey) throw new Error("请先填写 Anthropic 官方 API Key。");
    const client = new Anthropic({ apiKey });
    const ids: string[] = [];
    for await (const m of client.models.list()) ids.push(m.id);
    return ids.sort();
  }
  const spec = API_PROVIDER_BY_RUNNER[runner];
  if (spec) {
    const { client, fallbackModels } = createOpenAiCompatClient(runner, keyOverride, baseUrlOverride);
    try {
      const ids: string[] = [];
      for await (const m of client.models.list()) ids.push(m.id.replace(/^models\//, ""));
      const sorted = ids.sort();
      if (runner === "deepseek-api") {
        return [...new Set([...fallbackModels, ...sorted])];
      }
      return sorted.length > 0 ? sorted : [...fallbackModels];
    } catch (err) {
      // Custom/compatible endpoints might not implement GET /models cleanly; only fall back if saved models exist for custom.
      if (runner === "deepseek-api") return [...fallbackModels];
      if (runner === "custom-api" && fallbackModels.length > 0) {
        return [...fallbackModels];
      }
      throw err;
    }
  }
  return [];
}

export async function testSetupTarget(
  target: RunnerKind,
  keyOverride?: string,
  baseUrlOverride?: string,
): Promise<{ readonly ok: boolean; readonly message: string }> {
  try {
    if (
      target === "claude-cli" ||
      target === "gemini-cli" ||
      target === "codex-cli" ||
      target === "dsh-cli"
    ) {
      const cmd =
        target === "claude-cli"
          ? "claude"
          : target === "gemini-cli"
            ? "gemini"
            : target === "dsh-cli"
              ? "dsh"
              : "codex";
      const binary = await resolveCommand(cmd);
      if (!binary) {
        return {
          ok: false,
          message: `本机还没找到 ${cmd} 命令，请先按上方命令安装并登录一次。`,
        };
      }
      const shellPath = await resolveShellPath();
      const { stdout, code } = await runCliSubprocess(binary, ["--version"], process.cwd(), 10000, shellPath);
      const ver = stdout.trim().split("\n")[0] || "已就绪";
      if (code === 0) {
        return { ok: true, message: `已找到并可启动：${ver}` };
      }
      return { ok: false, message: `找到程序但启动返回异常（退出码 ${code}）。` };
    }

    const models = await fetchModelsForRunner(target, keyOverride, baseUrlOverride);
    return { ok: true, message: `验证通过！已识别 ${models.length} 个可用模型。` };
  } catch (err) {
    return { ok: false, message: err instanceof Error ? err.message : String(err) };
  }
}

function runCliSubprocess(
  binary: string,
  args: string[],
  cwd: string,
  timeoutMs: number,
  shellPath?: string,
  extraEnv?: Record<string, string>,
  signal?: AbortSignal,
  onLine?: (line: string) => void,
): Promise<{ stdout: string; stderr: string; code: number | null }> {
  return new Promise((resolve, reject) => {
    const child = spawn(binary, args, {
      cwd,
      env: {
        ...process.env,
        ...(shellPath ? { PATH: shellPath } : {}),
        ...extraEnv,
      },
      stdio: ["ignore", "pipe", "pipe"],
      detached: true,
    });
    let stdout = "";
    let stderr = "";
    let timedOut = false;
    let cancelled = false;

    const onAbort = () => {
      cancelled = true;
      try {
        if (child.pid) process.kill(-child.pid, "SIGTERM");
      } catch {
        child.kill("SIGTERM");
      }
      setTimeout(() => {
        try {
          if (child.pid) process.kill(-child.pid, "SIGKILL");
        } catch {
          child.kill("SIGKILL");
        }
      }, 1500);
    };
    if (signal) {
      if (signal.aborted) onAbort();
      else signal.addEventListener("abort", onAbort, { once: true });
    }

    const timer = setTimeout(() => {
      timedOut = true;
      try {
        if (child.pid) process.kill(-child.pid, "SIGTERM");
      } catch {
        child.kill("SIGTERM");
      }
      setTimeout(() => {
        try {
          if (child.pid) process.kill(-child.pid, "SIGKILL");
        } catch {
          child.kill("SIGKILL");
        }
      }, 2000);
    }, timeoutMs);

    let pending = "";
    child.stdout.on("data", (d: Buffer) => {
      const chunk = d.toString("utf8");
      stdout += chunk;
      if (!onLine) return;
      pending += chunk;
      let idx: number;
      while ((idx = pending.indexOf("\n")) !== -1) {
        const line = pending.slice(0, idx);
        pending = pending.slice(idx + 1);
        try {
          onLine(line);
        } catch {
          // 进度显示出错不影响干活。
        }
      }
    });
    child.stderr.on("data", (d: Buffer) => {
      stderr += d.toString("utf8");
    });
    child.on("error", (err) => {
      clearTimeout(timer);
      signal?.removeEventListener("abort", onAbort);
      reject(err);
    });
    child.on("close", (code) => {
      clearTimeout(timer);
      signal?.removeEventListener("abort", onAbort);
      if (cancelled) {
        reject(abortError());
        return;
      }
      if (timedOut) {
        const tail = (text: string, max = 1200) => text.trim().slice(-max);
        const detail = [
          tail(stderr) ? `最近 stderr：\n${tail(stderr)}` : "",
          tail(stdout) ? `最近 stdout：\n${tail(stdout)}` : "",
        ]
          .filter(Boolean)
          .join("\n\n");
        reject(
          new Error(
            `工具运行超过 ${Math.round(timeoutMs / 1000)} 秒，已自动超时强杀。${
              detail ? `\n\n${detail}` : "（进程没有任何输出，可能是卡在登录、目录信任或网络）"
            }`,
          ),
        );
        return;
      }
      resolve({ stdout, stderr, code });
    });
  });
}

export function parseTokensFromStreamJson(stdout: string): {
  text: string;
  inputTokens: number | null;
  outputTokens: number | null;
  /** 有没有收到最后的 result（Claude Code）：收到且 is_error 不是 true，就是跑成功了。 */
  resultOk: boolean | null;
  /** 不是 JSON 的那些行（命令行自己打印的报错），判断失败原因只看这些和 result，不看中间读过的文件。 */
  plainLines: string;
} {
  let text = "";
  let inputTokens: number | null = null;
  let outputTokens: number | null = null;
  let resultOk: boolean | null = null;
  let sawJson = false;
  const plain: string[] = [];

  for (const line of stdout.split("\n")) {
    const trimmed = line.trim();
    if (!trimmed.startsWith("{")) {
      if (trimmed) plain.push(trimmed);
      continue;
    }
    try {
      const obj = JSON.parse(trimmed) as Record<string, unknown>;
      if (obj.type === "system" || obj.type === "assistant" || obj.type === "user") sawJson = true; // Claude Code stream-json
      if (obj.type === "result") {
        resultOk = obj.is_error !== true && (obj.subtype === undefined || obj.subtype === "success");
        if (typeof obj.result === "string" && !text) text = obj.result;
        if (typeof obj.response === "string" && !text) text = obj.response;
        const usage = (obj.usage ?? obj.stats) as
          | { input_tokens?: number; output_tokens?: number }
          | undefined;
        if (typeof usage?.input_tokens === "number") inputTokens = usage.input_tokens;
        if (typeof usage?.output_tokens === "number") outputTokens = usage.output_tokens;
      } else if (obj.type === "message" && obj.role === "assistant" && typeof obj.content === "string") {
        text += obj.content;
      } else if (obj.type === "item.completed") {
        const item = obj.item as { type?: string; text?: string } | undefined;
        if (item?.type === "agent_message" && typeof item.text === "string") text += item.text;
      }
    } catch {
      plain.push(trimmed);
    }
  }
  const plainLines = plain.join("\n");
  // stream-json 里夹着员工读过的文件内容；没拿到最终回答时只退回到非 JSON 行，别把整段过程当成回答。
  return { text: text || (sawJson ? plainLines : stdout.trim()), inputTokens, outputTokens, resultOk, plainLines };
}

/**
 * DSH headless `--json` is NDJSON: `session` first, `status`/`text`/`thinking`/
 * `tool_call`/`tool_result` in between, `final` last. Usage arrives on
 * `status` events with phase `step_end`.
 */
function parseDshJsonStream(stdout: string): {
  text: string;
  inputTokens: number | null;
  outputTokens: number | null;
  error: string | null;
} {
  let text = "";
  let sawFinal = false;
  let sawUsage = false;
  let inputTokens = 0;
  let outputTokens = 0;
  let error: string | null = null;

  for (const line of stdout.split("\n")) {
    const trimmed = line.trim();
    if (!trimmed.startsWith("{")) continue;
    try {
      const obj = JSON.parse(trimmed) as Record<string, unknown>;
      if (obj.type === "final") {
        sawFinal = true;
        if (typeof obj.text === "string") text = obj.text;
      } else if (obj.type === "error") {
        if (typeof obj.message === "string") error = obj.message;
      } else if (obj.type === "status" && obj.phase === "step_end") {
        const usage = obj.usage as
          | { inputTokens?: number; outputTokens?: number }
          | undefined;
        if (typeof usage?.inputTokens === "number") {
          inputTokens += usage.inputTokens;
          sawUsage = true;
        }
        if (typeof usage?.outputTokens === "number") {
          outputTokens += usage.outputTokens;
          sawUsage = true;
        }
      }
    } catch {
      // Ignore non-JSON lines.
    }
  }
  return {
    text: sawFinal ? text : "",
    inputTokens: sawUsage ? inputTokens : null,
    outputTokens: sawUsage ? outputTokens : null,
    error,
  };
}

export interface RoleTurnParams {
  readonly role: AgentRole;
  readonly prompt: string;
  readonly system: string;
  readonly cwd: string;
  readonly timeoutSeconds: number;
  readonly forceDemo?: boolean;
  readonly demoResponse?: () => string;
  readonly signal?: AbortSignal;
  /** 干活时每隔一会儿报一句「现在在干嘛」（只有命令行接法有）。 */
  readonly onProgress?: (text: string, live?: string) => void;
  /** 小活（比如改写一句话）：接口接法不先想、字数上限小，快一点也省一点。 */
  readonly quick?: boolean;
}

/** 把一行行事件攒成进度，最多 2 秒报一次。 */
function progressReporter(report: (text: string, live?: string) => void): (line: string) => void {
  let state = EMPTY_PROGRESS;
  let lastAt = 0;
  let live = "";
  return (line) => {
    const acts = activitiesFromLine(line);
    const said = liveTextFromLine(line);
    if (said) live = keepTail(said.append ? live + said.text : `${live ? `${live}\n` : ""}${said.text}`);
    if (acts.length === 0 && !said) return;
    state = addActivities(state, acts);
    const now = Date.now();
    if (now - lastAt < 1000) return;
    lastAt = now;
    const text = progressText(state);
    if (text || live) report(text, live || undefined);
  };
}

/**
 * 跑一轮，并顺手记下这家 AI 的健康：登录失败 → 标「登录过期了」，派活时先跳过；
 * 跑成功一次 → 立刻恢复。只记时间戳，不碰任何登录凭证。
 */
export async function runRoleTurn(params: RoleTurnParams): Promise<RunResult> {
  const runner: RunnerKind = params.forceDemo ? "demo" : params.role.runner;
  try {
    const result = await runRoleTurnInner(params);
    if (runner !== "demo") safely(() => clearAiAuthFailed(runner));
    return result;
  } catch (err) {
    if (runner !== "demo" && !isAbortError(err)) {
      const message = err instanceof Error ? err.message : String(err);
      if (/登录过期/.test(message) || classifyCliFailure(message) === "auth") {
        safely(() => markAiAuthFailed(runner));
      }
    }
    throw err;
  }
}

function safely(fn: () => void) {
  try {
    fn();
  } catch {
    // 健康标记写失败不影响任务本身。
  }
}

async function runRoleTurnInner(params: RoleTurnParams): Promise<RunResult> {
  const started = Date.now();
  const { role, prompt, cwd, timeoutSeconds } = params;
  const system = withReplyLanguage(params.system, readRawConfig().replyLanguage);
  const runner: RunnerKind = params.forceDemo ? "demo" : role.runner;

  if (runner === "demo") {
    await new Promise<void>((resolve, reject) => {
      const timer = setTimeout(resolve, 260);
      const onAbort = () => {
        clearTimeout(timer);
        reject(abortError());
      };
      if (params.signal) {
        if (params.signal.aborted) onAbort();
        else params.signal.addEventListener("abort", onAbort, { once: true });
      }
    });
    const text = params.demoResponse ? params.demoResponse() : "（演练模式完成）";
    const estIn = Math.max(120, Math.round((system.length + prompt.length) / 2));
    const estOut = Math.max(80, Math.round(text.length / 2));
    const { costCny } = estimateReferenceCostCny(role.model, estIn, estOut);
    return {
      text,
      inputTokens: estIn,
      outputTokens: estOut,
      billing: "demo",
      costCny,
      missingTokens: false,
      durationMs: Date.now() - started,
    };
  }

  const keys = readKeys();
  const timeoutMs = Math.max(15, timeoutSeconds) * 1000;

  if (runner === "anthropic-api") {
    if (!keys.anthropic) throw new Error(`「${role.name}」需要填 Anthropic 官方 Key（或切到 CLI / 演练模式）。`);
    const client = new Anthropic({ apiKey: keys.anthropic });
    const msg = await client.messages.create(
      {
        model: role.model,
        max_tokens: 8192,
        system,
        messages: [{ role: "user", content: prompt }],
      },
      { signal: params.signal, timeout: timeoutMs },
    );
    const text = msg.content
      .filter((b) => b.type === "text")
      .map((b) => b.text)
      .join("");
    const inputTokens = msg.usage.input_tokens ?? null;
    const outputTokens = msg.usage.output_tokens ?? null;
    const { costCny, missingTokens } = estimateReferenceCostCny(role.model, inputTokens, outputTokens);
    return {
      text,
      inputTokens,
      outputTokens,
      billing: "api",
      costCny,
      missingTokens,
      durationMs: Date.now() - started,
      model: msg.model || role.model,
    };
  }

  if (API_PROVIDER_BY_RUNNER[runner]) {
    const { client, fallbackModels } = createOpenAiCompatClient(runner);
    const model = role.model || fallbackModels[0] || "deepseek-chat";
    const ask = (attempt: 0 | 1) =>
      client.chat.completions.create(
        {
          model,
          messages: [
            { role: "system", content: system },
            { role: "user", content: prompt },
          ],
          ...apiBudget(runner, attempt, params.quick),
        } as Parameters<typeof client.chat.completions.create>[0] & { stream?: false },
        // 以前没传超时：接口卡住时会一直等。现在和 CLI 一样按设置里的超时强停，SDK 自带重试 2 次。
        { signal: params.signal, timeout: timeoutMs, maxRetries: 2 },
      );
    let completion = await ask(0);
    let text = completion.choices[0]?.message?.content ?? "";
    // DeepSeek 先想太久、想满了上限一个字没答：关掉思考再答一次。
    if (shouldRetryWithoutThinking(runner, text, completion.choices[0]?.finish_reason)) {
      completion = await ask(1);
      text = completion.choices[0]?.message?.content ?? "";
    }
    if (!text.trim()) {
      const reason = completion.choices[0]?.finish_reason;
      throw new Error(
        reason === "length"
          ? `${role.name}想得太久，没来得及回答。点「再试一次」通常就好。`
          : `${role.name}这次没有回答（模型 ${model}${reason ? `，结束原因：${reason}` : ""}）。可以重试，或换一个模型。`,
      );
    }
    const inputTokens = completion.usage?.prompt_tokens ?? null;
    const outputTokens = completion.usage?.completion_tokens ?? null;
    const { costCny, missingTokens } = estimateReferenceCostCny(model, inputTokens, outputTokens);
    return {
      text,
      inputTokens,
      outputTokens,
      billing: "api",
      costCny,
      missingTokens,
      durationMs: Date.now() - started,
      model: completion.model || model,
    };
  }

  // Official CLI runners (only when user runs official CLI binary directly)
  const cmdName =
    runner === "claude-cli"
      ? "claude"
      : runner === "gemini-cli"
        ? "gemini"
        : runner === "dsh-cli"
          ? "dsh"
          : "codex";
  const [binary, shellPath] = await Promise.all([resolveCommand(cmdName), resolveShellPath()]);
  if (!binary) {
    throw new Error(`本机没找到官方命令行 ${cmdName}。请先安装并登录，或改用 API / 演练模式。`);
  }

  const combined = `${system}\n\n${prompt}`;
  let args: string[];
  if (runner === "claude-cli") {
    args = [
      "-p",
      "--output-format",
      "stream-json",
      "--verbose",
      "--no-session-persistence",
      ...(role.writable
        ? ["--permission-mode", "acceptEdits"]
        : ["--permission-mode", "dontAsk", "--allowedTools", "Read,Glob,Grep"]),
      ...(role.model && !role.model.startsWith("default") ? ["--model", role.model] : []),
      ...(role.effort && role.effort !== "auto" ? ["--effort", role.effort] : []),
      "--append-system-prompt",
      system,
      prompt,
    ];
  } else if (runner === "gemini-cli") {
    args = [
      "-p",
      combined,
      "--output-format",
      "json",
      "--approval-mode",
      role.writable ? "auto_edit" : "plan",
      ...(role.model && !role.model.startsWith("default") ? ["-m", role.model] : []),
    ];
  } else if (runner === "dsh-cli") {
    args = [
      "headless",
      ...dshModelPatchArgs(role.model),
      "--permission-mode",
      role.writable ? "workspace-write" : "read-only",
      "--approval-policy",
      "never",
      "--json",
      combined,
    ];
  } else {
    args = [
      "exec",
      "--json",
      "--sandbox",
      role.writable ? "workspace-write" : "read-only",
      ...(role.model && !role.model.startsWith("default") ? ["-m", role.model] : []),
      combined,
    ];
  }

  const dshKey = runner === "dsh-cli" ? keys.deepseek?.trim() : undefined;
  if (runner === "dsh-cli" && !dshKey) {
    throw new Error(
      "DSH 执行需要 DeepSeek Key：请到「设置 → 接口与环境」填入 DeepSeek 官方 Key。",
    );
  }

  let sub: { stdout: string; stderr: string; code: number | null };
  try {
    sub = await runCliSubprocess(
      binary,
      args,
      cwd,
      timeoutMs,
      shellPath,
      dshKey ? { DEEPSEEK_API_KEY: dshKey } : undefined,
      params.signal,
      params.onProgress ? progressReporter(params.onProgress) : undefined,
    );
  } catch (err) {
    if (isAbortError(err)) throw err;
    const message = err instanceof Error ? err.message : String(err);
    throw new Error(`「${role.name}」调用 ${cmdName} 失败：${message}`);
  }
  const { stdout, stderr, code } = sub;

  if (runner === "dsh-cli") {
    const parsed = parseDshJsonStream(stdout);
    if (code !== 0 || !parsed.text) {
      throw new Error(
        parsed.error ||
          stderr.trim() ||
          `dsh 运行失败（退出码 ${code}）。检查 DeepSeek Key、网络和 DSH headless profile。`,
      );
    }
    const { costCny, missingTokens } = estimateReferenceCostCny(
      dshModelPatch(role.model)?.model ?? "deepseek",
      parsed.inputTokens,
      parsed.outputTokens,
    );
    return {
      text: parsed.text,
      inputTokens: parsed.inputTokens,
      outputTokens: parsed.outputTokens,
      billing: "api",
      costCny,
      missingTokens,
      durationMs: Date.now() - started,
      model: dshModelPatch(role.model)?.model ?? "deepseek-flash（DSH 默认）",
    };
  }

  if (code !== 0 && !stdout.trim()) {
    throw new Error(stderr.trim() || `${cmdName} 运行失败（退出码 ${code}）`);
  }
  const parsed = parseTokensFromStreamJson(stdout);
  if (runner === "claude-cli") {
    // 官方命令行自己带回的额度信息（5 小时 / 本周用了多少），顺手记下来给「用量」看。
    const quota = parseClaudeRateLimit(stdout, Date.now());
    if (quota) {
      try {
        saveQuota(quota);
      } catch {
        // 记不下来不影响干活。
      }
    }
  }
  // 跑成功了就不再从回答里找「登录过期」之类的字眼：回答里提到 OAuth、401 很正常（比如员工读了 CLAUDE.md）。
  const failure =
    parsed.resultOk === true && code === 0 ? null : classifyCliFailure(parsed.text, `${parsed.plainLines}\n${stderr}`);
  if (failure) throw new Error(cliFailureMessage(role.name, failure));
  if (runner === "claude-cli" && parsed.resultOk === false) {
    throw new Error(`「${role.name}」这次没跑完：${parsed.text.slice(0, 300) || "Claude Code 没给出结果"}`);
  }
  if (runner === "claude-cli" && parsed.resultOk === null && !parsed.text.trim()) {
    throw new Error(`「${role.name}」中途停了，Claude Code 没给出最后的回答（退出码 ${code}）。再试一次。`);
  }
  if (code !== 0) {
    throw new Error(stderr.trim() || `${cmdName} 运行失败（退出码 ${code}）`);
  }
  const { costCny, missingTokens } = estimateReferenceCostCny(
    role.model || cmdName,
    parsed.inputTokens,
    parsed.outputTokens,
  );
  return {
    text: parsed.text,
    inputTokens: parsed.inputTokens,
    outputTokens: parsed.outputTokens,
    billing: "subscription",
    costCny,
    missingTokens,
    durationMs: Date.now() - started,
    model: role.model && !role.model.startsWith("default") ? role.model : undefined,
  };
}
