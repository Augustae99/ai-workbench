import type { ApiProviderId, RunnerKind } from "./types";

export interface ApiProviderSpec {
  readonly id: ApiProviderId;
  readonly runner: RunnerKind;
  readonly name: string;
  readonly group: "domestic" | "overseas" | "custom";
  readonly badge: string;
  readonly placeholder: string;
  readonly baseUrl?: string;
  readonly fakeEnvVar: string;
  readonly defaultModels: ReadonlyArray<string>;
  readonly defaultReviewModel?: string;
  readonly rateCnyPerM: { readonly in: number; readonly out: number };
}

export const API_PROVIDER_SPECS: ReadonlyArray<ApiProviderSpec> = [
  {
    id: "deepseek",
    runner: "deepseek-api",
    name: "DeepSeek 官方",
    group: "domestic",
    badge: "国内直连",
    placeholder: "填入 DeepSeek Key（sk-...）",
    baseUrl: "https://api.deepseek.com",
    fakeEnvVar: "WORKBENCH_FAKE_DEEPSEEK_URL",
    defaultModels: ["deepseek-flash", "deepseek-v4-pro", "deepseek-chat", "deepseek-reasoner"],
    defaultReviewModel: "deepseek-reasoner",
    rateCnyPerM: { in: 2, out: 8 },
  },
  {
    id: "qwen",
    runner: "qwen-api",
    name: "通义千问 Qwen",
    group: "domestic",
    badge: "国内直连 · 阿里云百炼",
    placeholder: "填入百炼 DashScope Key（sk-...）",
    baseUrl: "https://dashscope.aliyuncs.com/compatible-mode/v1",
    fakeEnvVar: "WORKBENCH_FAKE_QWEN_URL",
    defaultModels: ["qwen3-coder-plus", "qwen3.6-plus", "qwen-max", "qwen-plus"],
    defaultReviewModel: "qwen-max",
    rateCnyPerM: { in: 2.5, out: 10 },
  },
  {
    id: "glm",
    runner: "glm-api",
    name: "智谱 GLM",
    group: "domestic",
    badge: "国内直连",
    placeholder: "填入智谱 BigModel Key",
    baseUrl: "https://open.bigmodel.cn/api/paas/v4",
    fakeEnvVar: "WORKBENCH_FAKE_GLM_URL",
    defaultModels: ["glm-5", "glm-4-plus", "glm-4-air"],
    defaultReviewModel: "glm-5",
    rateCnyPerM: { in: 4, out: 16 },
  },
  {
    id: "kimi",
    runner: "kimi-api",
    name: "Kimi (月之暗面)",
    group: "domestic",
    badge: "国内直连 · 超长文本",
    placeholder: "填入 Moonshot Key（sk-...）",
    baseUrl: "https://api.moonshot.cn/v1",
    fakeEnvVar: "WORKBENCH_FAKE_KIMI_URL",
    defaultModels: ["kimi-k2.5", "moonshot-v1-auto"],
    rateCnyPerM: { in: 4, out: 16 },
  },
  {
    id: "minimax",
    runner: "minimax-api",
    name: "MiniMax",
    group: "domestic",
    badge: "国内直连 · 极速",
    placeholder: "填入 MiniMax Key",
    baseUrl: "https://api.minimaxi.com/v1",
    fakeEnvVar: "WORKBENCH_FAKE_MINIMAX_URL",
    defaultModels: ["MiniMax-M2.5", "MiniMax-Text-01"],
    rateCnyPerM: { in: 2, out: 8 },
  },
  {
    id: "hunyuan",
    runner: "hunyuan-api",
    name: "腾讯混元 Hunyuan",
    group: "domestic",
    badge: "国内直连",
    placeholder: "填入混元 API Key",
    baseUrl: "https://api.hunyuan.cloud.tencent.com/v1",
    fakeEnvVar: "WORKBENCH_FAKE_HUNYUAN_URL",
    defaultModels: ["hunyuan-turbos-latest", "hunyuan-t1-latest", "hunyuan-code"],
    defaultReviewModel: "hunyuan-t1-latest",
    rateCnyPerM: { in: 3, out: 12 },
  },
  {
    id: "anthropic",
    runner: "anthropic-api",
    name: "Anthropic Claude",
    group: "overseas",
    badge: "官方直连",
    placeholder: "填入 Anthropic Key（sk-ant-...）",
    fakeEnvVar: "WORKBENCH_FAKE_ANTHROPIC_URL",
    defaultModels: ["claude-opus-5-5", "claude-sonnet-5-5", "claude-haiku-5-5", "claude-fable-5-2"],
    rateCnyPerM: { in: 22, out: 110 },
  },
  {
    id: "gemini",
    runner: "gemini-api",
    name: "Google Gemini",
    group: "overseas",
    badge: "官方直连",
    placeholder: "填入 Gemini Key（AIza...）",
    baseUrl: "https://generativelanguage.googleapis.com/v1beta/openai/",
    fakeEnvVar: "WORKBENCH_FAKE_GEMINI_URL",
    defaultModels: ["gemini-4-carbon", "gemini-4-hydrogen", "gemini-3.8-flash"],
    rateCnyPerM: { in: 2.2, out: 18 },
  },
  {
    id: "openai",
    runner: "openai-api",
    name: "OpenAI (GPT)",
    group: "overseas",
    badge: "官方直连",
    placeholder: "填入 OpenAI Key（sk-...）",
    fakeEnvVar: "WORKBENCH_FAKE_OPENAI_URL",
    defaultModels: ["gpt-6.2-astra", "gpt-6.2-sol", "gpt-6-luna"],
    rateCnyPerM: { in: 15, out: 60 },
  },
  {
    id: "grok",
    runner: "grok-api",
    name: "xAI Grok",
    group: "overseas",
    badge: "官方直连",
    placeholder: "填入 xAI Grok Key（xai-...）",
    baseUrl: "https://api.x.ai/v1",
    fakeEnvVar: "WORKBENCH_FAKE_GROK_URL",
    defaultModels: ["grok-4.7", "grok-4.6"],
    rateCnyPerM: { in: 15, out: 60 },
  },
  {
    id: "muse",
    runner: "muse-api",
    name: "Meta Muse",
    group: "overseas",
    badge: "官方直连",
    placeholder: "填入 Meta Model API Key",
    baseUrl: "https://api.meta.ai/v1",
    fakeEnvVar: "WORKBENCH_FAKE_MUSE_URL",
    defaultModels: ["muse-wonder-1.0", "muse-spark"],
    rateCnyPerM: { in: 12, out: 48 },
  },
  {
    id: "openrouter",
    runner: "openrouter-api",
    name: "OpenRouter",
    group: "overseas",
    badge: "一个 Key 接多家",
    placeholder: "填入 OpenRouter Key（sk-or-...）",
    baseUrl: "https://openrouter.ai/api/v1",
    fakeEnvVar: "WORKBENCH_FAKE_OPENROUTER_URL",
    defaultModels: ["anthropic/claude-opus-5.5", "openai/gpt-6.2-astra", "google/gemini-4-carbon", "x-ai/grok-4.7"],
    rateCnyPerM: { in: 15, out: 60 },
  },
  {
    id: "custom",
    runner: "custom-api",
    name: "自定义 / 本地模型",
    group: "custom",
    badge: "万能兼容接口 · Ollama / 私有模型",
    placeholder: "Key（本地 Ollama 可留空）",
    fakeEnvVar: "WORKBENCH_FAKE_CUSTOM_URL",
    defaultModels: ["qwen3:32b"],
    rateCnyPerM: { in: 0, out: 0 },
  },
];

export const API_PROVIDER_BY_ID: Readonly<Record<ApiProviderId, ApiProviderSpec>> = Object.fromEntries(
  API_PROVIDER_SPECS.map((s) => [s.id, s]),
) as Readonly<Record<ApiProviderId, ApiProviderSpec>>;

export const API_PROVIDER_BY_RUNNER: Readonly<Partial<Record<RunnerKind, ApiProviderSpec>>> =
  Object.fromEntries(API_PROVIDER_SPECS.map((s) => [s.runner, s]));

export function isValidApiProviderId(id: string): id is ApiProviderId {
  return id in API_PROVIDER_BY_ID;
}
