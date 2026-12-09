import { describe, expect, it } from "vitest";

import { assign, canReadFiles, checkPrompt, cleanQuestions, guessMode, parseCheck, parseRelayPlan, pickCrew, resultText, unattendedCrew, withCodexSeat, type PlanPiece } from "./relay";
import type { AgentRole } from "./types";

const role = (p: Partial<AgentRole> & Pick<AgentRole, "id" | "layer" | "runner">): AgentRole =>
  ({ name: p.id, track: "code", model: "", writable: false, enabled: true, instructions: "", whenToUse: "", ...p }) as AgentRole;

const lead = role({ id: "总控", layer: "lead", runner: "claude-cli" });
const dsh = role({ id: "执行", layer: "execute", runner: "dsh-cli", writable: true });
const qa = role({ id: "质检", layer: "review", runner: "deepseek-api" });
const codex = role({ id: "Codex", layer: "execute", runner: "codex-cli", writable: true });
const sonnet = role({ id: "Claude开发", layer: "execute", runner: "claude-cli", writable: true });

const all = () => true;

describe("挑人", () => {
  it("三位都在：DeepSeek 干复杂的，Codex 干后端的", () => {
    const crew = pickCrew([lead, sonnet, dsh, qa, codex], all)!;
    expect(crew.lead.id).toBe("总控");
    expect(crew.deepseek.id).toBe("执行");
    expect(crew.codex?.id).toBe("Codex");
    expect(crew.spare?.id).toBe("质检");
  });

  it("Codex 没装：codex 是空的", () => {
    const crew = pickCrew([lead, dsh, qa, codex], (r) => r.runner !== "codex-cli")!;
    expect(crew.codex).toBeNull();
  });

  it("没有总控就没法开工", () => {
    expect(pickCrew([dsh], all)).toBeNull();
  });
});

describe("派活和互查", () => {
  const backend: PlanPiece = { seat: "codex", task: "加一个接口", criteria: ["能用"] };
  const front: PlanPiece = { seat: "deepseek", task: "写页面", criteria: ["好看"] };

  it("谁干的就由另一位查", () => {
    const crew = pickCrew([lead, dsh, qa, codex], all)!;
    expect(assign(backend, crew, "files")).toMatchObject({ worker: codex, checker: dsh, standIn: false });
    expect(assign(front, crew, "files")).toMatchObject({ worker: dsh, checker: codex, standIn: false });
  });

  it("Codex 没接上：后端的活 DeepSeek 代班，换质检位来查，不查自己", () => {
    const crew = pickCrew([lead, dsh, qa], all)!;
    const a = assign(backend, crew, "files");
    expect(a).toMatchObject({ worker: dsh, checker: qa, standIn: true });
    expect(assign(front, crew, "write")).toMatchObject({ worker: dsh, checker: qa, standIn: false });
  });

  it("Codex 只接了 API（改不了文件）：改文件的活代班，写东西的活照常给它", () => {
    const api = role({ id: "GPT", layer: "execute", runner: "openai-api" });
    const crew = pickCrew([lead, dsh, qa, api], all)!;
    expect(assign(backend, crew, "files").standIn).toBe(true);
    expect(assign(backend, crew, "write")).toMatchObject({ worker: api, checker: dsh, standIn: false });
  });
});

describe("读总指挥的计划", () => {
  it("拆成两块，一位一块", () => {
    const text = [
      "前端交给 DeepSeek，接口交给 Codex。",
      JSON.stringify({
        mode: "files",
        pieces: [
          { who: "deepseek", task: "做报名页面", criteria: ["有姓名和电话两栏"] },
          { who: "codex", task: "存报名数据的接口", criteria: ["能存能读", "有测试"] },
        ],
      }),
    ].join("\n");
    const plan = parseRelayPlan(text, "做一个能报名的页面");
    expect(plan.mode).toBe("files");
    expect(plan.pieces.map((p) => [p.seat, p.task])).toEqual([
      ["deepseek", "做报名页面"],
      ["codex", "存报名数据的接口"],
    ]);
    expect(plan.pieces[1]!.criteria).toEqual(["能存能读", "有测试"]);
  });

  it("直接回答的问题不派人", () => {
    const plan = parseRelayPlan('{"mode":"answer","answer":"明天下雨，带伞。"}', "明天要带伞吗？");
    expect(plan).toEqual({ mode: "answer", pieces: [], answer: "明天下雨，带伞。" });
  });

  it("说直接答却没给答案：当写东西交给 DeepSeek", () => {
    const plan = parseRelayPlan('{"mode":"answer","pieces":[]}', "介绍一下工作台");
    expect(plan.mode).toBe("write");
    expect(plan.pieces[0]!.seat).toBe("deepseek");
  });

  it("同一位给了两块就并成一块", () => {
    const plan = parseRelayPlan(
      JSON.stringify({ mode: "write", pieces: [{ who: "deepseek", task: "写标题" }, { who: "deepseek", task: "写正文" }] }),
      "写一篇小红书",
    );
    expect(plan.pieces).toHaveLength(1);
    expect(plan.pieces[0]!.task).toBe("写标题\n写正文");
  });

  it("没写 JSON 也能接着干：按这句话猜", () => {
    expect(parseRelayPlan("交给执行去写就行", "用三句大白话介绍工作台")).toMatchObject({
      mode: "write",
      pieces: [{ seat: "deepseek", task: "交给执行去写就行" }],
    });
    expect(parseRelayPlan("", "接口报错了帮我修一下").pieces[0]!.seat).toBe("codex");
  });

  it("兜底判断活的类型", () => {
    expect(guessMode("把首页按钮改成蓝色")).toBe("files");
    expect(guessMode("现在几点了？")).toBe("answer");
    expect(guessMode("什么是代码副本？")).toBe("answer");
    expect(guessMode("帮我把按钮改成蓝色好吗？")).toBe("files");
    expect(guessMode("用三句大白话介绍工作台")).toBe("write");
  });
});

describe("交给你的结果", () => {
  it("写东西的活：整段正文，去掉给 AI 看的交接几行", () => {
    const out = "工作台是你的 AI 小团队。\n\n本来要干什么：介绍\n没干完什么：无";
    expect(resultText(out, "write")).toBe("工作台是你的 AI 小团队。");
  });

  it("改文件的活：只要「交给你」后面的大白话", () => {
    expect(resultText("改了 a.ts\n交给你：首页按钮变成蓝色了，打开 App 就能看到。", "files")).toBe(
      "首页按钮变成蓝色了，打开 App 就能看到。",
    );
    expect(resultText("改了 a.ts", "files")).toBe("");
  });
});

describe("检查结论", () => {
  it("第一行 PASS 且没有不过的标准才算过", () => {
    expect(parseCheck('PASS\n很好\n{"criteria":[{"text":"a","pass":true}]}').pass).toBe(true);
    expect(parseCheck('PASS\n{"criteria":[{"text":"a","pass":false}]}').pass).toBe(false);
    expect(parseCheck("REJECT\n标题太长").pass).toBe(false);
    expect(parseCheck("看起来不错").pass).toBe(false);
  });

  it("纯接口的模型想调用工具、没给结论：认出来，不当成没过", () => {
    const toolish = '<｜｜DSML｜｜ calls>\n<｜｜DSML｜｜ invoke name="Bash">\n</｜｜DSML｜｜ invoke>';
    expect(parseCheck(toolish).noVerdict).toBe(true);
    expect(parseCheck('<invoke name="bash"></invoke>').noVerdict).toBe(true);
    expect(parseCheck("REJECT\n不要 <invoke> 这种写法").noVerdict).toBeUndefined();
    expect(parseCheck("I'll start by reading the actual project files.").noVerdict).toBe(true);
    // 先说一句再写结论的也认
    expect(parseCheck('我逐条看了。\nPASS\n{"criteria":[{"text":"a","pass":true}]}').pass).toBe(true);
  });

  it("纯接口检查时告诉它看不到文件、别调用工具", () => {
    const piece = { seat: "deepseek" as const, task: "写周报", criteria: ["每件事都能找到出处"] };
    expect(canReadFiles("deepseek-api")).toBe(false);
    expect(canReadFiles("dsh-cli")).toBe(true);
    const p = checkPrompt({ prompt: "写个周报", piece, workerName: "DeepSeek", evidence: "正文", canReadFiles: false });
    expect(p).toContain("你看不到电脑上的文件");
    expect(checkPrompt({ prompt: "写个周报", piece, workerName: "DeepSeek", evidence: "正文", canReadFiles: true })).not.toContain("看不到电脑上的文件");
    expect(checkPrompt({ prompt: "x", piece, workerName: "D", evidence: "e", noToolsReminder: true })).toContain("不能用工具");
  });
});

describe("Codex 座位", () => {
  it("员工表里没有 Codex 就补一位：装了命令行用命令行，只有 Key 走接口", () => {
    const cli = withCodexSeat([lead, dsh], { codexCli: true, openaiKey: false });
    expect(cli.at(-1)).toMatchObject({ id: "codex", runner: "codex-cli", writable: true });
    expect(withCodexSeat([lead, dsh], { codexCli: false, openaiKey: true }).at(-1)!.runner).toBe("openai-api");
    expect(withCodexSeat([lead, dsh, codex], { codexCli: true, openaiKey: false })).toHaveLength(3);
  });
});

describe("开工前先问一句", () => {
  it("总指挥说要问：带上问题，不派人", () => {
    const plan = parseRelayPlan(
      JSON.stringify({ mode: "ask", questions: [{ q: "写给谁看？", options: ["朋友圈", "小红书"] }] }),
      "写个文案",
    );
    expect(plan.pieces).toHaveLength(0);
    expect(plan.questions).toEqual([{ q: "写给谁看？", options: ["朋友圈", "小红书"] }]);
    expect(plan.mode).toBe("write");
  });

  it("问题不合格就不问，照常派活", () => {
    expect(cleanQuestions([{ q: "只有一个选项？", options: ["好"] }, { q: "", options: ["a", "b"] }])).toEqual([]);
    expect(cleanQuestions([1, 2, 3].map((n) => ({ q: `问${n}`, options: ["a", "b", "c", "d", "e"] })))).toHaveLength(2);
    const plan = parseRelayPlan(JSON.stringify({ mode: "ask", questions: [] }), "写个文案");
    expect(plan.questions).toBeUndefined();
    expect(plan.pieces).toHaveLength(1);
  });
});

describe("定时任务的三位（没人在旁边）", () => {
  it("只用填了 Key 的接口：DeepSeek 接口拆活也干活，不用 Claude 和命令行", () => {
    const crew = unattendedCrew([lead, dsh, qa, codex, sonnet], all)!;
    expect([crew.lead.id, crew.deepseek.id, crew.codex, crew.spare]).toEqual(["质检", "质检", null, null]);
    const gpt = role({ id: "GPT", layer: "execute", runner: "openai-api" });
    expect(unattendedCrew([lead, qa, gpt], all)!.codex?.id).toBe("GPT");
  });
  it("一个接口都没有就开不了工", () => {
    expect(unattendedCrew([lead, dsh, codex, sonnet], all)).toBeNull();
    expect(unattendedCrew([lead, qa], () => false)).toBeNull();
  });
});
