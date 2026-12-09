import { API_PROVIDER_SPECS } from "../shared/providers";
import type { AgentRole, ApiProviderId, RunnerKind, WorkbenchConfig } from "../shared/types";

export type SetupPreset = "auto" | "cli-only" | "deepseek" | "demo";

interface CandidateRunner {
  readonly runner: RunnerKind;
  readonly model: string;
  readonly reasonerModel?: string;
  readonly brand: ApiProviderId | "claude" | "gemini" | "openai";
  readonly label: string;
}

function collectAvailableCandidates(
  cliInstalled: WorkbenchConfig["cliInstalled"],
  apiKeyStatus: WorkbenchConfig["apiKeyStatus"],
  customEndpoint: WorkbenchConfig["customEndpoint"] | undefined,
  cliOnly: boolean,
): CandidateRunner[] {
  const list: CandidateRunner[] = [];
  if (cliInstalled.claude) {
    list.push({
      runner: "claude-cli",
      model: "default（使用 Claude Code 默认主力）",
      brand: "claude",
      label: "Claude Code CLI",
    });
  }
  if (cliInstalled.gemini) {
    list.push({
      runner: "gemini-cli",
      model: "default（使用 Gemini CLI 默认主力）",
      brand: "gemini",
      label: "Gemini CLI",
    });
  }
  if (cliInstalled.codex) {
    list.push({
      runner: "codex-cli",
      model: "default（使用 Codex 默认主力）",
      brand: "openai",
      label: "Codex CLI",
    });
  }
  if (cliInstalled.dsh) {
    list.push({
      runner: "dsh-cli",
      model: "default（使用 DSH 默认模型）",
      brand: "deepseek",
      label: "DSH（DeepSeek Harness）",
    });
  }
  if (cliOnly) return list;

  for (const spec of API_PROVIDER_SPECS) {
    if (spec.id === "custom") {
      if (customEndpoint?.baseUrl.trim()) {
        list.push({
          runner: "custom-api",
          model: customEndpoint.defaultModel.trim() || spec.defaultModels[0] || "default",
          brand: "custom",
          label: spec.name,
        });
      }
      continue;
    }
    if (!apiKeyStatus[spec.id]) continue;
    const brandMap: Record<string, CandidateRunner["brand"]> = {
      anthropic: "claude",
      gemini: "gemini",
      openai: "openai",
    };
    list.push({
      runner: spec.runner,
      model: spec.defaultModels[0] ?? "default",
      reasonerModel: spec.defaultReviewModel,
      brand: brandMap[spec.id] ?? spec.id,
      label: spec.name,
    });
  }
  return list;
}

export function buildAutoSetupPlan(params: {
  readonly preset: SetupPreset;
  readonly roles: ReadonlyArray<AgentRole>;
  readonly cliInstalled: WorkbenchConfig["cliInstalled"];
  readonly apiKeyStatus: WorkbenchConfig["apiKeyStatus"];
  readonly customEndpoint?: WorkbenchConfig["customEndpoint"];
}):
  | { readonly ok: true; readonly roles: AgentRole[]; readonly demoMode: boolean; readonly summary: string[] }
  | { readonly ok: false; readonly message: string } {
  const { preset, roles } = params;

  if (preset === "demo") {
    const next = roles.map((r) =>
      r.isCore ? { ...r, runner: "demo" as const, model: "演练模式（可在设置切换为真实模型）" } : r,
    );
    return {
      ok: true,
      roles: next,
      demoMode: true,
      summary: ["已保留演练模式，你可以先零消耗随便点开试试派活和验收流程。"],
    };
  }

  if (preset === "deepseek") {
    if (!params.apiKeyStatus.deepseek) {
      return { ok: false, message: "请先填入你的 DeepSeek 官方 API Key（sk-...）。" };
    }
    const next = roles.map((r) => {
      if (!r.isCore) return r;
      if (r.layer === "review") {
        return { ...r, runner: "deepseek-api" as const, model: "deepseek-reasoner" };
      }
      return { ...r, runner: "deepseek-api" as const, model: "deepseek-chat" };
    });
    return {
      ok: true,
      roles: next,
      demoMode: false,
      summary: [
        "@总控（边牧）→ DeepSeek API（deepseek-chat）",
        "@执行（柴犬）→ DeepSeek API（deepseek-chat）",
        "@质检官（西高地）→ DeepSeek 推理版（deepseek-reasoner）",
      ],
    };
  }

  const candidates = collectAvailableCandidates(
    params.cliInstalled,
    params.apiKeyStatus,
    params.customEndpoint,
    preset === "cli-only",
  );

  if (candidates.length === 0) {
    return {
      ok: false,
      message:
        preset === "cli-only"
          ? "本机暂未检测到 Claude / Gemini / Codex CLI。请先在终端安装登录一次，或填入任意官方 API Key。"
          : "还没有检测到可用的本机 CLI 或已填的 API Key。请至少安装一个 CLI，或先填一个模型 Key / 自定义地址。",
    };
  }

  const lead =
    candidates.find((c) => c.runner === "claude-cli") ??
    candidates.find((c) => c.runner === "glm-api") ??
    candidates.find((c) => c.runner === "dsh-cli") ??
    candidates.find((c) => c.runner === "gemini-cli") ??
    candidates.find((c) => c.runner === "deepseek-api") ??
    candidates[0]!;

  const executor =
    candidates.find((c) => c.runner === "dsh-cli") ??
    candidates.find((c) => c.runner === "gemini-cli") ??
    candidates.find((c) => c.runner === "qwen-api") ??
    candidates.find((c) => c.runner === "claude-cli") ??
    candidates.find((c) => c.runner === "codex-cli") ??
    candidates.find((c) => c.runner === "deepseek-api") ??
    candidates[0]!;

  const crossBrandCandidates = candidates.filter((c) => c.brand !== executor.brand);
  const reviewer =
    crossBrandCandidates.find((c) => c.runner === "deepseek-api") ??
    crossBrandCandidates.find((c) => c.runner === "glm-api") ??
    crossBrandCandidates.find((c) => c.runner === "claude-cli") ??
    crossBrandCandidates.find((c) => c.runner === "codex-cli") ??
    crossBrandCandidates[0] ??
    executor;

  const pickModel = (roleLayer: AgentRole["layer"], chosen: CandidateRunner) =>
    roleLayer === "review" && chosen.reasonerModel ? chosen.reasonerModel : chosen.model;

  const assignedMap = {
    lead,
    execute: executor,
    review: reviewer,
  } as const;

  const next = roles.map((r) => {
    if (!r.isCore) return r;
    const chosen = assignedMap[r.layer];
    return {
      ...r,
      runner: chosen.runner,
      model: pickModel(r.layer, chosen),
    };
  });

  const summary = [
    `@总控（边牧）→ ${lead.label}（${lead.model}）`,
    `@执行（柴犬）→ ${executor.label}（${executor.model}）`,
    `@质检官（西高地）→ ${reviewer.label}（${pickModel("review", reviewer)}）${
      reviewer.brand !== executor.brand ? "（已自动错开模型品牌实现跨模型盲审）" : ""
    }`,
  ];

  return { ok: true, roles: next, demoMode: false, summary };
}
