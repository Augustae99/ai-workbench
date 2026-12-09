/**
 * 一句话变结果：固定三位的接力（2026-12-08 第二版方案，用户已同意）。
 *
 *   Claude（总指挥）听懂这句话、拆成一两块、说清每块交给谁
 *     → DeepSeek 干复杂的活（写东西、推理、调研、页面）
 *     → Codex 干后端的活（接口、数据、脚本、测试）
 *     → 两人互查：谁干的就由另一位查，不过就打回去修（最多 2 次）
 *     → 交给你。
 *
 * Codex 没接上时，后端的活由 DeepSeek 代干（接力条上写「代班」）；
 * 这时 DeepSeek 不能查自己，换质检位来查。
 *
 * 这里只放不碰文件、不碰网络的部分：挑人、读总指挥的计划、整理交给你的结果、拼提示词。
 */
import type { AgentRole, ClarifyQuestion, RunnerKind } from "./types";

/**
 * 这次是哪种活（由总指挥判断）：
 * answer：一两句话就能答，总指挥直接回答；
 * write：要写一段东西，不改文件；
 * files：要改项目里的文件，在副本里改，等你收下。
 */
export type RelayMode = "answer" | "write" | "files";

/** 总指挥给每块活点的名：复杂的给 DeepSeek，后端的给 Codex。 */
export type Seat = "deepseek" | "codex";

export interface PlanPiece {
  readonly seat: Seat;
  /** 交给这位的那段话。 */
  readonly task: string;
  /** 检查时逐条对照的标准。 */
  readonly criteria: ReadonlyArray<string>;
}

export interface RelayPlan {
  readonly mode: RelayMode;
  readonly pieces: ReadonlyArray<PlanPiece>;
  /** mode=answer 时总指挥直接给的回答。 */
  readonly answer: string;
  /** 总指挥说要先问你：话说得含糊、不问很可能做偏的时候。 */
  readonly questions?: ReadonlyArray<ClarifyQuestion>;
}

/** 读总指挥想问的：最多 2 个问题，每个 2～4 个短选项；不合格的丢掉。 */
export function cleanQuestions(value: unknown): ClarifyQuestion[] {
  if (!Array.isArray(value)) return [];
  const out: ClarifyQuestion[] = [];
  for (const item of value) {
    if (!item || typeof item !== "object") continue;
    const obj = item as Record<string, unknown>;
    const q = typeof obj.q === "string" ? obj.q.trim() : typeof obj.question === "string" ? obj.question.trim() : "";
    const options = (Array.isArray(obj.options) ? obj.options : [])
      .filter((o): o is string => typeof o === "string")
      .map((o) => o.trim())
      .filter((o) => o.length > 0 && o.length <= 30)
      .slice(0, 4);
    if (!q || q.length > 60 || options.length < 2) continue;
    out.push({ q, options });
    if (out.length === 2) break;
  }
  return out;
}

export interface Crew {
  readonly lead: AgentRole;
  /** 干复杂活的（DeepSeek）。 */
  readonly deepseek: AgentRole;
  /** 干后端活的（Codex）；没接上是 null。 */
  readonly codex: AgentRole | null;
  /** 只有一位能干活时，替他检查的（质检位）。 */
  readonly spare: AgentRole | null;
}

/** 一块活最后交给谁干、谁查。 */
export interface Assignment {
  readonly worker: AgentRole;
  readonly checker: AgentRole;
  /** 本该 Codex 干、Codex 没接上由 DeepSeek 代班。 */
  readonly standIn: boolean;
}

const isCodexRunner = (runner: RunnerKind) => runner === "codex-cli" || runner === "openai-api";
const isDeepSeekRunner = (runner: RunnerKind) => runner === "dsh-cli" || runner === "deepseek-api";
/** 能真正改文件的接法（API 接口只能回文字）。 */
export const canEditFiles = (role: AgentRole) =>
  role.writable && (role.runner.endsWith("-cli") || role.runner === "demo");

/**
 * 挑出这次的三位。ready 判断这位现在能不能用（接上了、没过期、没关掉）。
 * DeepSeek 优先能改文件的命令行（dsh），其次 DeepSeek 接口，再其次任何能干活的员工。
 */
export function pickCrew(roles: ReadonlyArray<AgentRole>, ready: (role: AgentRole) => boolean): Crew | null {
  const on = roles.filter((r) => r.enabled !== false);
  const lead = on.find((r) => r.layer === "lead" && ready(r)) ?? on.find((r) => r.layer === "lead");
  if (!lead) return null;
  const doers = on.filter((r) => r.layer === "execute" && !isCodexRunner(r.runner));
  const deepseek =
    doers.find((r) => isDeepSeekRunner(r.runner) && canEditFiles(r) && ready(r)) ??
    doers.find((r) => isDeepSeekRunner(r.runner) && ready(r)) ??
    doers.find((r) => canEditFiles(r) && ready(r)) ??
    doers.find((r) => ready(r)) ??
    doers[0] ??
    lead;
  const codex =
    on.find((r) => r.runner === "codex-cli" && r.id !== deepseek.id && ready(r)) ??
    on.find((r) => r.runner === "openai-api" && r.id !== deepseek.id && ready(r)) ??
    null;
  const spare =
    on.find((r) => r.layer === "review" && r.id !== deepseek.id && ready(r)) ??
    on.find((r) => r.layer === "review" && r.id !== deepseek.id) ??
    null;
  return { lead, deepseek, codex, spare };
}

/**
 * 没人在旁边时（定时任务）的三位：只用填了 Key 的接口，不用命令行（命令行用的是你的登录）。
 * DeepSeek 接口拆活、干活；Codex 座位只在填了 OpenAI Key 时有；检查找另一位接口，没有就请 DeepSeek 再看一遍。
 */
export function unattendedCrew(roles: ReadonlyArray<AgentRole>, ready: (role: AgentRole) => boolean): Crew | null {
  const on = roles.filter((r) => r.enabled !== false && r.runner.endsWith("-api") && ready(r));
  const deepseek =
    on.find((r) => r.runner === "deepseek-api" && r.layer === "execute") ??
    on.find((r) => r.runner === "deepseek-api") ??
    on.find((r) => r.layer === "execute" && !isCodexRunner(r.runner)) ??
    on.find((r) => !isCodexRunner(r.runner));
  if (!deepseek) return null;
  const lead = on.find((r) => r.runner === "deepseek-api" && r.layer === "lead") ?? deepseek;
  const codex = on.find((r) => r.runner === "openai-api" && r.id !== deepseek.id) ?? null;
  const spare = on.find((r) => r.id !== deepseek.id && !isCodexRunner(r.runner)) ?? null;
  return { lead, deepseek, codex, spare };
}

/**
 * 这块活交给谁、谁来查。
 * 后端的活给 Codex；Codex 没接上（或这次要改文件、Codex 只接了 API 改不了文件）就 DeepSeek 代班。
 * 检查找另一位；只有一位能干时用质检位，再没有就请总指挥看一眼。
 */
export function assign(piece: PlanPiece, crew: Crew, mode: RelayMode): Assignment {
  const codexFits = crew.codex && (mode !== "files" || canEditFiles(crew.codex));
  const worker = piece.seat === "codex" && codexFits ? crew.codex! : crew.deepseek;
  const standIn = piece.seat === "codex" && worker.id !== crew.codex?.id;
  const other = worker.id === crew.deepseek.id ? crew.codex : crew.deepseek;
  const checker = other && other.id !== worker.id ? other : (crew.spare ?? crew.lead);
  return { worker, checker, standIn };
}

export const CODEX_ROLE_ID = "codex";

/**
 * 固定三位里的 Codex 座位：员工表里没有就补一位（不写进 roles.json，只在派活和界面上用）。
 * 装了 Codex 命令行就用命令行（能改文件）；只填了 OpenAI Key 就走接口（只能写东西，改文件的活由 DeepSeek 代班）。
 * 两样都没有也补上，接力条上显示「还没接上」。
 */
export function withCodexSeat(
  roles: ReadonlyArray<AgentRole>,
  has: { readonly codexCli: boolean; readonly openaiKey: boolean },
): AgentRole[] {
  if (roles.some((r) => r.layer === "execute" && isCodexRunner(r.runner))) return [...roles];
  const runner: RunnerKind = has.codexCli || !has.openaiKey ? "codex-cli" : "openai-api";
  return [
    ...roles,
    {
      id: CODEX_ROLE_ID,
      name: "Codex",
      layer: "execute",
      track: "code",
      runner,
      model: runner === "codex-cli" ? "default" : "gpt-6.2-sol",
      writable: true,
      enabled: true,
      instructions: "你是 Codex，负责后端的活：接口、数据、脚本、测试、修报错。改动要小而准，别碰别人负责的页面和文案。",
      whenToUse: "后端的活",
    },
  ];
}

function lastJson(text: string): Record<string, unknown> | null {
  // 从后往前找第一个能整段解析成对象的 {…}。
  for (let start = text.lastIndexOf("{"); start >= 0; start = start === 0 ? -1 : text.lastIndexOf("{", start - 1)) {
    const end = text.lastIndexOf("}");
    if (end <= start) continue;
    for (let stop = end; stop > start; stop = text.lastIndexOf("}", stop - 1)) {
      try {
        const parsed = JSON.parse(text.slice(start, stop + 1)) as unknown;
        if (parsed && typeof parsed === "object" && !Array.isArray(parsed)) {
          const obj = parsed as Record<string, unknown>;
          if ("mode" in obj || "pieces" in obj || "answer" in obj) return obj;
        }
      } catch {
        // 换一段再试。
      }
      if (stop <= 0) break;
    }
  }
  return null;
}

const BACKEND = /(接口|后端|服务端|数据库|数据表|脚本|命令行|测试|报错|bug|api|server|爬|定时|导出|导入|迁移)/i;

/** 总指挥没写清楚时的兜底：像要改东西就当改文件，像提问就直接答，其他当写东西。 */
export function guessMode(prompt: string): RelayMode {
  const p = prompt.trim();
  // 短问句先当问题：「什么是代码副本？」是问，不是要改代码。
  const asks = p.length <= 40 && /(吗|呢|什么|怎么|为什么|多少|哪|是不是|\?|？)$/.test(p);
  if (asks && !/(帮我|给我|请|把)/.test(p)) return "answer";
  if (/(修|改一下|改成|加上|补上|删掉|重构|实现|做一个|新增|bug|报错|测试|页面|按钮|界面|代码|文件|接口)/i.test(p)) return "files";
  if (asks) return "answer";
  return "write";
}

/** 兜底派人：像后端的给 Codex，其他给 DeepSeek。 */
export function guessSeat(text: string): Seat {
  return BACKEND.test(text) ? "codex" : "deepseek";
}

function cleanCriteria(value: unknown): string[] {
  return Array.isArray(value)
    ? value
        .filter((c): c is string => typeof c === "string" && c.trim().length > 0)
        .map((c) => c.trim())
        .slice(0, 4)
    : [];
}

function defaultCriteria(mode: RelayMode): string[] {
  return mode === "files" ? ["要的改动做到了", "没有改坏别的地方"] : ["交出来的东西回答了用户要的"];
}

/** 读总指挥的计划：最后一段 JSON 里的 mode / pieces / answer。最多两块，一位一块。 */
export function parseRelayPlan(text: string, prompt: string): RelayPlan {
  const json = lastJson(text) ?? {};
  const rawMode = typeof json.mode === "string" ? json.mode.trim().toLowerCase() : "";
  if (rawMode === "ask") {
    const questions = cleanQuestions(json.questions);
    if (questions.length > 0) {
      const guessed = guessMode(prompt);
      return { mode: guessed === "answer" ? "write" : guessed, pieces: [], answer: "", questions };
    }
  }
  let mode: RelayMode = rawMode === "answer" || rawMode === "write" || rawMode === "files" ? rawMode : guessMode(prompt);
  const answer = typeof json.answer === "string" ? json.answer.trim() : "";
  if (mode === "answer" && answer) return { mode, pieces: [], answer };
  // 说是直接答却没给答案：当成写一段东西，交给干活的。
  if (mode === "answer") mode = "write";

  const raw = Array.isArray(json.pieces) ? json.pieces : [];
  const pieces: PlanPiece[] = [];
  for (const item of raw) {
    if (!item || typeof item !== "object") continue;
    const obj = item as Record<string, unknown>;
    const task = typeof obj.task === "string" ? obj.task.trim() : "";
    if (!task) continue;
    const who = typeof obj.who === "string" ? obj.who.toLowerCase() : "";
    const seat: Seat = who.includes("codex") ? "codex" : who.includes("deepseek") ? "deepseek" : guessSeat(task);
    // 同一位只接一块：第二块给同一个人就并进第一块。
    const same = pieces.findIndex((p) => p.seat === seat);
    const criteria = cleanCriteria(obj.criteria);
    if (same >= 0) {
      const prev = pieces[same]!;
      pieces[same] = { seat, task: `${prev.task}\n${task}`, criteria: [...prev.criteria, ...criteria].slice(0, 4) };
      continue;
    }
    pieces.push({ seat, task, criteria: criteria.length > 0 ? criteria : defaultCriteria(mode) });
    if (pieces.length === 2) break;
  }
  if (pieces.length === 0) {
    const prose = text.replace(/\{[\s\S]*\}\s*$/, "").trim();
    const brief = typeof json.brief === "string" && json.brief.trim() ? json.brief.trim() : prose || prompt;
    const criteria = cleanCriteria(json.criteria);
    pieces.push({
      seat: guessSeat(`${prompt}\n${brief}`),
      task: brief,
      criteria: criteria.length > 0 ? criteria : defaultCriteria(mode),
    });
  }
  return { mode, pieces, answer: "" };
}

/** 干活的写在最后、给下一位 AI 看的交接几行，不给人看。 */
const HANDOFF_LINE = /^\s*(本来要干什么|中间做了哪些决定|没干完什么|下一个人先干什么)[：:]/;

/**
 * 整理交给你的结果正文。
 * write：整段正文，去掉交接几行；
 * files：只要「交给你：」后面那几句大白话；没写就返回空，由界面说「改好了 N 个文件」。
 */
export function resultText(output: string, mode: RelayMode): string {
  const lines = output.replace(/\r/g, "").split("\n");
  const marker = lines.findIndex((l) => /^\s*交给你[：:]/.test(l));
  if (mode === "files") {
    if (marker < 0) return "";
    const first = lines[marker]!.replace(/^\s*交给你[：:]\s*/, "");
    return [first, ...lines.slice(marker + 1)].filter((l) => !HANDOFF_LINE.test(l)).join("\n").trim();
  }
  return lines
    .map((l, i) => (i === marker ? l.replace(/^\s*交给你[：:]\s*/, "") : l))
    .filter((l) => !HANDOFF_LINE.test(l))
    .join("\n")
    .replace(/\n{3,}/g, "\n\n")
    .trim();
}

/** 发给总指挥的拆活要求。 */
export function planPrompt(prompt: string, crew: Crew, filesAllowed: boolean, allowAsk = false): string {
  const codexLine = crew.codex
    ? `- codex（${crew.codex.name}）：后端的活，接口、数据、脚本、命令行、测试、修报错。`
    : "- codex：后端的活，接口、数据、脚本、测试、修报错。（这次没接上，会由 DeepSeek 代班，照常分就行。）";
  return [
    `用户说：${prompt}`,
    "",
    "你是总指挥，手下两位：",
    `- deepseek（${crew.deepseek.name}）：复杂的活，写东西、多步推理、调研、页面和界面。`,
    codexLine,
    "",
    "先判断这是哪种活：",
    "- answer：一两句话就能答的问题，你直接回答，不用别人干；",
    "- write：要写一段东西（文案、总结、方案、回复），不改任何文件；",
    filesAllowed
      ? "- files：要改项目里的文件（代码、文档、页面）。"
      : "- files：要改文件。（这次项目还没开副本保护，不能改文件，请选 write 或 answer。）",
    ...(allowAsk
      ? [
          "- ask：只有关键信息缺了、不问很可能做偏时才用（比如写给谁看、要多长、做成什么样）。最多问 2 个，每个给 2～4 个短选项让用户点。大多数活不用问，能合理猜就直接干。",
        ]
      : []),
    "",
    "再拆活：大多数活一块就够，交给最合适的那位；前后端都要动时拆成两块，一位一块。",
    "每块用两三句话写清要做什么、做到什么程度、别碰什么。你不要自己写正文或代码，也不负责检查（他俩会互查）。",
    "最后另起一行只输出 JSON：",
    `{"mode":"answer|write|files${allowAsk ? "|ask" : ""}","pieces":[{"who":"deepseek|codex","task":"写给这位的话","criteria":["只看交上来的东西就能逐条判断的标准，2-3 条，不要写「去某个文件里核对」"]}],"answer":"只有 mode=answer 时写，直接给用户的回答，大白话"${allowAsk ? ',"questions":[{"q":"只有 mode=ask 时写，大白话问题","options":["选项一","选项二"]}]' : ""}}`,
    "标准只针对交出来的东西本身，不要要求截图、绝对路径或人工汇报。",
  ].join("\n");
}

/** 发给干活的要求。 */
export function workPrompt(input: {
  readonly prompt: string;
  readonly mode: RelayMode;
  readonly piece: PlanPiece;
  readonly feedback: string;
  /** 另一位同时在干的那块（让他知道别越界）。 */
  readonly otherTask?: string;
}): string {
  const { prompt, mode, piece, feedback, otherTask } = input;
  return [
    `用户说：${prompt}`,
    `总指挥交给你的：${piece.task}`,
    ...(otherTask ? [`另一位同事在做：${otherTask}。那部分不要碰。`] : []),
    `会按这几条检查：\n${piece.criteria.map((c, i) => `${i + 1}. ${c}`).join("\n")}`,
    ...(feedback ? [`上次检查没过，请逐条改好：\n${feedback}`] : []),
    mode === "files"
      ? "直接在当前目录里改文件。不要靠跑命令验证，工作台改完会自动检查。改完在回答最后写两行：一行「交给你：」，用一两句大白话说改好了什么；再一行「怎么看到：」，写一个用户自己能做的小动作去试一下（比如「打开 App 首页点报名」）。不写文件名、代码和英文技术词。"
      : "只交最终正文，不要过程说明，不要改任何文件。",
  ].join("\n\n");
}

/** 发给检查的那位：只看需求、标准和交出来的东西，独立判断。 */
export function checkPrompt(input: {
  readonly prompt: string;
  readonly piece: PlanPiece;
  readonly workerName: string;
  readonly evidence: string;
  /** 检查的这位能不能自己去翻文件、跑命令（命令行接法能，纯接口不能）。 */
  readonly canReadFiles?: boolean;
  /** 上一次它想调用工具、没给结论：这次再说一遍。 */
  readonly noToolsReminder?: boolean;
}): string {
  return [
    `用户说：${input.prompt}`,
    `这块活是「${input.workerName}」做的：${input.piece.task}`,
    `请逐条对照：\n${input.piece.criteria.map((c, i) => `${i + 1}. ${c}`).join("\n")}`,
    input.evidence,
    ...(input.canReadFiles === false
      ? [
          "你看不到电脑上的文件，也不能跑命令，只能按上面交上来的内容判断。要去文件里核对出处的那条：内容合理、看不出编造就算过，在 note 里写「没法核对原文件」。直接给结论，不要输出任何工具调用。",
        ]
      : []),
    ...(input.noToolsReminder ? ["上一次你想调用工具，但这里不能用工具。现在直接按格式给结论。"] : []),
    "你只负责检查，不要改任何文件。第一行只写 PASS 或 REJECT；没过就在下面用大白话列出要改的地方，一条一行。",
    '最后另起一行只输出 JSON：{"criteria":[{"text":"原标准","pass":true,"note":"依据"}]}',
  ].join("\n\n");
}

/** 检查结论：结论行是 PASS 且没有哪条标准写了 false 才算过。 */
export function parseCheck(text: string): { readonly pass: boolean; readonly note: string; readonly noVerdict?: boolean } {
  const trimmed = text.trim();
  // 结论行：第一行最好；有的模型先说一句话再写结论，也认。
  const verdictLine = trimmed.split("\n").find((l) => /^\s*\**\s*(PASS|REJECT)\b/i.test(l));
  const failedCriterion = /"pass"\s*:\s*false/.test(trimmed);
  const pass = Boolean(verdictLine && /PASS/i.test(verdictLine) && !/REJECT/i.test(verdictLine)) && !failedCriterion;
  // 一行结论都没有（想去翻文件、吐了工具调用、只说了句「我先看看」）：不算检查过，不能当成「没过」。
  const noVerdict = !verdictLine && !/"criteria"\s*:/.test(trimmed);
  return { pass, note: trimmed, ...(noVerdict ? { noVerdict: true } : {}) };
}

/** 能自己翻文件、跑命令的接法（命令行）；纯接口的看不到文件。 */
export function canReadFiles(runner: string): boolean {
  return !/-api$/.test(runner) && runner !== "demo";
}

/** 接力条、时间线上的大白话。 */
export const RELAY_TEXT = {
  planning: "在拆活",
  planned: (n: number) => (n > 1 ? `拆成了 ${n} 块` : "派好了"),
  working: "在动手做",
  checking: "在检查",
  fixing: (n: number) => `检查发现要改的地方，正在改（第 ${n} 次）`,
  standIn: "Codex 还没接上，这块由 DeepSeek 代班",
} as const;
