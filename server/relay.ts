/**
 * 一句话变结果：固定三位的接力（第二版方案）。
 * Claude 拆活分派 → DeepSeek / Codex 各干一块 → 两人互查，不过就修（最多 maxReworkRounds 次）→ 交给你。
 *
 * 和旧流程（dispatcher.ts 的单人 + multi.ts 的多人 + 规则卡 + 按擅长派活）相比：
 * - 活是什么类型由总指挥说，不再靠关键字猜（旧流程把写字的活当成改代码，卡了 3 次）；
 * - 不再有收尾汇总、写小本子这两轮，结果就是干活的人交出来的正文，省一两分钟；
 * - 步骤种类沿用 plan / work / gate / review / bill / receipt，收下、撤销、旧任务都照常能用。
 */
import { appendFileSync, existsSync } from "node:fs";
import { join } from "node:path";

import { chatImportPrompt } from "../shared/chat-export";
import { cleanEnhanced, enhancePrompt, pickEnhancer, type EnhanceMode } from "../shared/enhance";
import { roleReady } from "../shared/ai-family";
import { boardMarkdown } from "../shared/board";
import { allWorkspaces, filesAllowedIn, MAIN_ID, workspaceFolder } from "../shared/workspaces";
import { inferSessionWorkspacePath } from "./rework";
import { readMemoryRaw, readWorkspaceList, writeMemoryRaw } from "./store";
import { addNotes, demoDigest, importPrompt, learnPrompt, memoryMarkdown, parseNotes, readNotes, type MemoryNote } from "../shared/memory";
import { canContinue, canRevise, cleanReviewNote, continuationPrompt, stuckMessage } from "../shared/continue";
import {
  assign,
  canReadFiles,
  checkPrompt,
  guessMode,
  parseCheck,
  parseRelayPlan,
  pickCrew,
  unattendedCrew,
  withCodexSeat,
  planPrompt,
  RELAY_TEXT,
  resultText,
  workPrompt,
  type PlanPiece,
  type RelayPlan,
} from "../shared/relay";
import { reviewEvidence } from "../shared/review-evidence";
import type {
  AgentRole,
  DeliveryReceipt,
  RelayInfo,
  TaskSession,
  TaskStep,
  UsageLedgerEntry,
  VerificationReport,
} from "../shared/types";
import { buildTaskBill } from "./billing";
import { resolveGateCommand } from "./gate";
import { detectCliInstalled, runRoleTurn, type RunResult } from "./runner";
import { finishRun, isAbortError, registerRun } from "./running";
import { proseOnly } from "../shared/recover";
import {
  appendLedger,
  buildPublicConfig,
  bumpRoleStat,
  ledgerEntry,
  readRawConfig,
  readRoles,
  readSessions,
  readWhiteboard,
  saveSession,
} from "./store";
import { runVerification, verificationLog } from "./verification";
import {
  cleanupSandbox,
  commitWorktreeChanges,
  createExecutionSandbox,
  inspectChanges,
  isGitRepoWithHead,
  reuseExecutionSandbox,
  type WorktreeHandle,
} from "./worktree";

const makeId = () => `${Date.now().toString(36)}-${Math.random().toString(36).slice(2, 7)}`;

export interface RelayOptions {
  /** 在已有对话里接着说：接在这条任务后面，而不是另开一条。 */
  readonly continueSessionId?: string;
  /** 再改改：等你收下的任务不收下，在上一版的副本上接着改。 */
  readonly reviseSessionId?: string;
  /** 接着改时发给干活的人的完整说明（userText 是给人看的那一条）。 */
  readonly revisePrompt?: string;
  /** 演练：第一次检查故意不过，用来看「打回去修」。 */
  readonly forceDemoFailOnce?: boolean;
  /** 新派的活放进哪个工作区（接着说、再改改的沿用原来那条的）。 */
  readonly workspaceId?: string;
  /** 到点自动开工的定时任务：没人在旁边，只用填了 Key 的接口，不问问题、不改文件。 */
  readonly routineId?: string;
  /** 发给 AI 的完整说明（定时任务在后面加「没人在旁边」）；不给就用 userText。 */
  readonly aiPrompt?: string;
  /** 新任务的名字（定时任务用它自己的名字）。 */
  readonly title?: string;
  readonly emit?: (session: TaskSession) => void;
  readonly onSessionCreated?: (session: TaskSession) => void;
}

/** 演练模式下真的在副本里写一个说明文件，收下后你的项目里能看到它（不调任何 AI）。 */
function demoWrite(workDir: string, piece: PlanPiece, attempt: number): void {
  const name = piece.seat === "codex" ? "演练-后端.md" : "演练-页面.md";
  appendFileSync(join(workDir, name), `${attempt === 0 ? `# ${piece.task}\n` : ""}\n第 ${attempt + 1} 次：${piece.criteria.join("；")}\n`);
}

/** 演练模式下总指挥的计划：按这句话猜是哪种活、前后端各要不要一块。 */
function demoPlan(prompt: string): string {
  const mode = guessMode(prompt);
  if (mode === "answer") return JSON.stringify({ mode, answer: `（演练）这是总指挥直接给的回答：${prompt.slice(0, 20)}` });
  // 太短、说不清要什么的写作：先问一句。
  if (mode === "write" && prompt.trim().length <= 8 && !prompt.includes("【接着上一轮说】")) {
    return JSON.stringify({ mode: "ask", questions: [{ q: "写给谁看？", options: ["朋友圈", "小红书", "给老板的汇报"] }, { q: "要多长？", options: ["三句话", "一段", "一整篇"] }] });
  }
  const backend = /(接口|后端|数据|脚本|测试|报错)/.test(prompt);
  const front = /(页面|界面|按钮|文案|写|介绍)/.test(prompt);
  const pieces = [
    ...(front || !backend ? [{ who: "deepseek", task: `做「${prompt.slice(0, 20)}」里看得见的部分`, criteria: ["做到了用户要的", "说得清楚"] }] : []),
    ...(backend ? [{ who: "codex", task: `做「${prompt.slice(0, 20)}」里后端的部分`, criteria: ["能跑通", "没改坏别的"] }] : []),
  ];
  return `演练：${pieces.length > 1 ? "前后端各一块" : "一块就够"}。\n${JSON.stringify({ mode, pieces })}`;
}

export async function runRelay(userText: string, options: RelayOptions = {}): Promise<TaskSession> {
  const startedAt = Date.now();
  const config = readRawConfig();
  const cli = await detectCliInstalled();
  const revising = options.reviseSessionId
    ? readSessions().find((x) => x.id === options.reviseSessionId && canRevise(x))
    : undefined;
  const previous =
    revising ??
    (options.continueSessionId
      ? readSessions().find((x) => x.id === options.continueSessionId && canContinue(x))
      : undefined);

  const publicConfig = buildPublicConfig(cli);
  const roles = withCodexSeat(readRoles(), { codexCli: cli.codex, openaiKey: publicConfig.apiKeyStatus.openai });
  const availability = config.demoMode ? null : publicConfig;
  const ready = (role: AgentRole) => !availability || roleReady(role, availability);
  const unattended = Boolean(options.routineId);
  // 没人在旁边时不用命令行（那是你的登录），只用填了 Key 的接口；演练模式不调 AI，照常挑。
  const crew = unattended && !config.demoMode ? unattendedCrew(roles, ready) : pickCrew(roles, ready);

  let prompt = options.aiPrompt ?? userText;
  if (revising) prompt = options.revisePrompt ?? continuationPrompt(revising, userText);
  else if (previous) prompt = continuationPrompt(previous, userText);

  // 放在哪个工作区、在哪个文件夹干：接着说的沿用原来那条，新活看你现在切在哪个工作区。
  const spaces = allWorkspaces(readWorkspaceList());
  const workspaceId = previous
    ? (previous.workspaceId ?? MAIN_ID)
    : spaces.some((w) => w.id === options.workspaceId)
      ? options.workspaceId!
      : MAIN_ID;
  const folder = previous
    ? (inferSessionWorkspacePath(previous) ?? config.workspacePath)
    : workspaceFolder(spaces.find((w) => w.id === workspaceId), config.workspacePath);

  const userStep: TaskStep = {
    id: makeId(),
    kind: "user",
    title: revising ? "你指出要改的地方" : previous ? "你接着说" : "你的指令",
    content: userText,
    status: "info",
    at: startedAt,
  };
  let session: TaskSession = {
    id: previous?.id ?? makeId(),
    title: previous?.title ?? (options.title?.trim().slice(0, 24) || userText.trim().slice(0, 24) || "新任务"),
    category: previous?.category ?? "content",
    status: "running",
    reworkRound: 0,
    workspacePath: folder,
    ...(workspaceId === MAIN_ID ? {} : { workspaceId }),
    ...(options.routineId ? { routineId: options.routineId } : {}),
    ...(revising?.relay ? { relay: { ...revising.relay, result: undefined } } : {}),
    ...(revising?.worktreePath ? { worktreePath: revising.worktreePath, branchName: revising.branchName } : {}),
    steps: [
      ...(previous?.steps ?? []).map((st) => (st.status === "running" ? { ...st, status: "reject" as const } : st)),
      userStep,
    ],
    createdAt: previous?.createdAt ?? startedAt,
    updatedAt: startedAt,
  };

  const save = (patch: Partial<TaskSession> = {}) => {
    session = { ...session, ...patch, updatedAt: Date.now() };
    saveSession(session);
    options.emit?.(session);
  };
  const pushStep = (step: TaskStep, patch: Partial<TaskSession> = {}) => {
    session = { ...session, ...patch, steps: [...session.steps.filter((s) => s.id !== step.id), step] };
    save();
  };
  const stop = (title: string, content: string, status: TaskSession["status"]) =>
    pushStep({ id: makeId(), kind: "alert", title, content, status: "reject", at: Date.now() }, { status });

  save();
  options.onSessionCreated?.(session);
  const signal = registerRun(session.id).signal;

  const runs: Array<{ roleId: string; result: RunResult }> = [];
  const ledger: UsageLedgerEntry[] = [];
  const record = (role: AgentRole, result: RunResult) => {
    runs.push({ roleId: role.id, result });
    ledger.push(ledgerEntry(role, result));
  };
  let sandbox: WorktreeHandle | null = null;
  // 再改改用的是上一版的副本：出错或停下时不能把它删了。
  let keepSandbox = Boolean(revising);

  try {
    if (!crew && unattended) {
      stop("没有能自己开工的 AI", "定时任务没人在旁边，只交给填了 Key 的 AI（比如 DeepSeek 接口），不用你的 Claude 登录。去设置里填一个 DeepSeek Key 就能跑。", "error");
      return session;
    }
    if (!crew) {
      stop("还没有总指挥", "设置里还没接上 Claude。接上以后再说一次就行。", "error");
      return session;
    }
    if (!existsSync(folder)) {
      stop("项目文件夹找不到了", `这个工作区的项目文件夹不存在：${folder}\n换一个文件夹，再说一次就行。`, "error");
      return session;
    }
    // 项目还没开副本保护（不是 Git 仓库）就不改文件：先写出来给你看，不直接动你的东西。
    // 「临时」里只回答和写东西，不改文件。
    // 定时任务没人在旁边：只写出来给你看，不改文件。
    const filesAllowed = !unattended && filesAllowedIn(workspaceId) && (await isGitRepoWithHead(folder));
    const board = boardMarkdown(readWhiteboard(folder));
    // 「它记得的你」：每次派活都带上，不用你每次从头讲。
    const aboutYou = memoryMarkdown(readNotes(readMemoryRaw()));
    const system = (role: AgentRole) => [role.instructions, aboutYou, board].filter(Boolean).join("\n\n");
    const turn = async (role: AgentRole, p: {
      prompt: string;
      cwd: string;
      readOnly: boolean;
      demo: () => string;
      onProgress?: (text: string, live?: string) => void;
    }) => {
      const res = await runRoleTurn({
        role: p.readOnly ? { ...role, writable: false } : role,
        system: system(role),
        prompt: p.prompt,
        cwd: p.cwd,
        timeoutSeconds: config.timeoutSeconds,
        signal,
        forceDemo: config.demoMode,
        demoResponse: p.demo,
        ...(p.onProgress ? { onProgress: p.onProgress } : {}),
      });
      record(role, res);
      return res;
    };

    // 1. 总指挥拆活（再改改时沿用上一版的分工，不重新拆）。
    let plan: RelayPlan;
    if (revising?.relay && revising.relay.mode !== "answer") {
      plan = {
        mode: revising.relay.mode,
        pieces: revising.relay.pieces.map((p) => ({ seat: p.seat, task: p.task, criteria: p.criteria })),
        answer: "",
      };
    } else {
      const planId = makeId();
      pushStep({
        id: planId,
        kind: "plan",
        roleId: crew.lead.id,
        roleName: crew.lead.name,
        title: `${crew.lead.name} ${RELAY_TEXT.planning}`,
        content: "",
        status: "running",
        at: Date.now(),
      });
      bumpRoleStat(crew.lead.id, { dispatched: 1 });
      const res = await turn(crew.lead, {
        // 只有新派的活才先问；答完接着开工、再改改时都不再问。
        prompt: planPrompt(prompt, crew, filesAllowed, !previous && !unattended),
        cwd: folder,
        readOnly: true,
        demo: () => demoPlan(prompt),
      });
      bumpRoleStat(crew.lead.id, { completed: 1, durationMs: res.durationMs, firstPass: true });
      plan = parseRelayPlan(res.text, prompt);
      // 项目还没开副本保护：不能直接改你的文件，改成先写出来给你看。
      if (plan.mode === "files" && !filesAllowed) plan = { ...plan, mode: "write" };
      // 定时任务：不问你、不直接答，一律写出来交给你看（另一位查过），放进「等你看」。
      if (unattended && (plan.mode === "answer" || (plan.questions?.length ?? 0) > 0 || plan.pieces.length === 0)) {
        plan = { mode: "write", pieces: [{ seat: "deepseek", task: userText.slice(0, 200), criteria: ["做到了这句话要的", "写得简短清楚"] }], answer: "" };
      }
      const answered = plan.mode === "answer";
      pushStep({
        id: planId,
        kind: "plan",
        roleId: crew.lead.id,
        roleName: crew.lead.name,
        title: answered ? `${crew.lead.name} 直接回答了` : `${crew.lead.name} ${RELAY_TEXT.planned(plan.pieces.length)}`,
        content: answered ? plan.answer : res.text,
        status: "pass",
        durationMs: res.durationMs,
        ...(res.model ? { model: res.model } : {}),
        at: Date.now(),
      });
    }

    if (plan.questions && plan.questions.length > 0 && !previous) {
      appendLedger(ledger);
      const bill = buildTaskBill({ runs, startedAt, reworkCount: 0, firstPassSuccess: true, caughtIssuesCount: 0, changedFileCount: 0 });
      const last = session.steps.find((s) => s.kind === "plan");
      if (last) pushStep({ ...last, title: `${crew.lead.name} 想先问你一句` });
      pushStep(
        { id: makeId(), kind: "bill", title: "这次的账单", content: "", status: "info", bill, at: Date.now() },
        {
          status: "done",
          category: "chat",
          relay: { mode: plan.mode, leadId: crew.lead.id, leadName: crew.lead.name, pieces: [], questions: plan.questions },
        },
      );
      return session;
    }

    if (plan.mode === "answer") {
      appendLedger(ledger);
      const bill = buildTaskBill({ runs, startedAt, reworkCount: 0, firstPassSuccess: true, caughtIssuesCount: 0, changedFileCount: 0 });
      pushStep(
        { id: makeId(), kind: "bill", title: "这次的账单", content: "", status: "info", bill, at: Date.now() },
        {
          status: "done",
          category: "chat",
          relay: { mode: "answer", leadId: crew.lead.id, leadName: crew.lead.name, pieces: [], result: plan.answer },
        },
      );
      return session;
    }

    // 2. 派给谁、谁来查。改文件时先做后端（Codex），页面再接着在同一份副本里做，免得两人同时改打架。
    const order = plan.pieces
      .map((piece, index) => ({ piece, index }))
      .sort((a, b) => (plan.mode === "files" ? Number(b.piece.seat === "codex") - Number(a.piece.seat === "codex") : 0));
    const crewFor = plan.pieces.map((piece) => assign(piece, crew, plan.mode));
    const relay: RelayInfo = {
      mode: plan.mode,
      leadId: crew.lead.id,
      leadName: crew.lead.name,
      pieces: plan.pieces.map((piece, i) => ({
        seat: piece.seat,
        task: piece.task,
        criteria: piece.criteria,
        workerId: crewFor[i]!.worker.id,
        workerName: crewFor[i]!.worker.name,
        checkerId: crewFor[i]!.checker.id,
        checkerName: crewFor[i]!.checker.name,
        ...(crewFor[i]!.standIn ? { standIn: true } : {}),
      })),
    };
    save({ relay, category: plan.mode === "files" ? "code" : "content" });

    if (plan.mode === "files") {
      sandbox =
        (revising ? await reuseExecutionSandbox(folder, revising.worktreePath, revising.branchName) : null) ??
        (await createExecutionSandbox(folder, revising ? `${session.id}-r${Date.now().toString(36)}` : session.id));
      if (sandbox.isGitWorktree) save({ worktreePath: sandbox.workDir, branchName: sandbox.branchName });
    }
    const workDir = sandbox?.workDir ?? folder;
    const gateCommand = resolveGateCommand(folder, config.gateCommand).command;

    // 3. 干活 → (自动检查) → 互查；没过的那块打回去修。
    const outputs: string[] = plan.pieces.map(() => "");
    const feedback: string[] = plan.pieces.map(() => (revising ? userText : ""));
    let pending = order.map((o) => o.index);
    let changes = { changedFiles: [] as string[], diffSummary: "无改动", fullDiff: "" };
    let verification: VerificationReport = { checks: [], passed: true, checkedAt: Date.now() };
    let gateLogs = "";
    let reworkCount = 0;
    let caught = 0;
    let lastFeedback = "";
    let reviewedCommit: string | undefined;
    let passed = false;

    const otherTask = (i: number) => plan.pieces.find((_, j) => j !== i)?.task;

    const doPiece = async (i: number, attempt: number) => {
      const { worker } = crewFor[i]!;
      const piece: PlanPiece = plan.pieces[i]!;
      const label = attempt === 0 ? (revising ? "按你说的改" : "第 1 次做") : `检查没过，自己修第 ${attempt} 次`;
      const id = makeId();
      const base = { id, kind: "work" as const, roleId: worker.id, roleName: worker.name, piece: i };
      pushStep({ ...base, title: `${worker.name} 正在干活（${label}）`, content: "", status: "running", at: Date.now() }, { reworkRound: attempt });
      bumpRoleStat(worker.id, { dispatched: 1, ...(attempt > 0 ? { reworked: 1 } : {}) });
      const res = await turn(worker, {
        prompt: workPrompt({ prompt, mode: plan.mode, piece, feedback: feedback[i]!, otherTask: otherTask(i) }),
        cwd: workDir,
        readOnly: plan.mode !== "files",
        demo: () =>
          plan.mode === "files"
            ? (demoWrite(workDir, piece, attempt), `改好了。\n交给你：${piece.task.slice(0, 30)}已经做好，收下后打开 App 就能看到。`)
            : `（演练正文）${piece.task}\n\n这是交给你的完整内容。`,
        onProgress: (text, live) => {
          const cur = session.steps.find((s) => s.id === id);
          if (cur?.status === "running") pushStep({ ...cur, content: text, ...(live ? { live } : {}) });
        },
      });
      outputs[i] = res.text;
      pushStep({
        ...base,
        title: `${worker.name} 完成输出（${label}）`,
        content: res.text,
        status: "pass",
        durationMs: res.durationMs,
        ...(res.model ? { model: res.model } : {}),
        at: Date.now(),
      });
    };

    const checkPiece = async (i: number, attempt: number) => {
      const { worker, checker } = crewFor[i]!;
      const piece = plan.pieces[i]!;
      const id = makeId();
      const base = { id, kind: "review" as const, roleId: checker.id, roleName: checker.name, piece: i };
      pushStep({ ...base, title: `${checker.name} 正在检查${worker.name}做的`, content: "", status: "running", at: Date.now() });
      bumpRoleStat(checker.id, { dispatched: 1 });
      const evidence =
        plan.mode === "files"
          ? reviewEvidence({
              contentOnly: false,
              output: outputs[i]!,
              changedFiles: changes.changedFiles,
              diffSummary: changes.diffSummary,
              ...(changes.fullDiff ? { fullDiff: changes.fullDiff } : {}),
              gateLogs,
            })
          : `交出来的正文：\n${outputs[i]}`;
      const fail = Boolean(options.forceDemoFailOnce && attempt === 0);
      const ask = (noToolsReminder: boolean) =>
        turn(checker, {
          prompt: checkPrompt({ prompt, piece, workerName: worker.name, evidence, canReadFiles: canReadFiles(checker.runner), noToolsReminder }),
          cwd: workDir,
          readOnly: true,
          demo: () =>
            fail
              ? `REJECT\n- 演练：开头那句还不够直白，改得再口语一点。\n${JSON.stringify({ criteria: piece.criteria.map((text) => ({ text, pass: false })) })}`
              : `PASS\n- 演练：逐条对过了。\n${JSON.stringify({ criteria: piece.criteria.map((text) => ({ text, pass: true })) })}`,
        });
      let res = await ask(false);
      let verdict = parseCheck(res.text);
      // 它想调用工具、没给结论：提醒一句再问一次，不把这当成「没过」打回去。
      if (verdict.noVerdict) {
        res = await ask(true);
        verdict = parseCheck(res.text);
      }
      if (verdict.noVerdict) verdict = { pass: false, note: "检查的同事这次没给出结论，再查一遍。" };
      bumpRoleStat(checker.id, { completed: 1, durationMs: res.durationMs, firstPass: verdict.pass });
      pushStep({
        ...base,
        title: verdict.pass ? `${checker.name} 检查：通过 ✓` : `${checker.name} 检查：没过，退回去改 ✕`,
        content: verdict.note,
        status: verdict.pass ? "pass" : "reject",
        durationMs: res.durationMs,
        ...(res.model ? { model: res.model } : {}),
        at: Date.now(),
      });
      if (verdict.pass) bumpRoleStat(worker.id, { completed: 1, firstPass: attempt === 0 });
      return verdict;
    };

    for (let attempt = 0; attempt <= config.maxReworkRounds; attempt++) {
      if (plan.mode === "files") {
        for (const i of pending) await doPiece(i, attempt);
      } else {
        await Promise.all(pending.map((i) => doPiece(i, attempt)));
      }

      if (plan.mode === "files" && sandbox) {
        const gateId = makeId();
        pushStep({ id: gateId, kind: "gate", title: "自动检查", content: "", status: "running", at: Date.now() });
        changes = await inspectChanges(sandbox);
        verification = config.demoMode
          ? { checks: [{ id: "gate", label: "自动检查", status: "pass", detail: "演练：通过" }], passed: true, checkedAt: Date.now() }
          : await runVerification({
              workDir: sandbox.workDir,
              changedFiles: changes.changedFiles,
              fullDiff: changes.fullDiff ?? "",
              // 只改了文档、图片：不用为它把整个项目的测试跑一遍。
              gateCommand: proseOnly(changes.changedFiles) ? "" : gateCommand,
              timeoutMs: config.timeoutSeconds * 1000,
            });
        gateLogs = verificationLog(verification);
        pushStep({
          id: gateId,
          kind: "gate",
          title: verification.passed ? "自动检查：通过 ✓" : "自动检查：没通过 ✕",
          content: gateLogs,
          status: verification.passed ? "pass" : "reject",
          at: Date.now(),
        });
        if (!verification.passed) {
          caught += 1;
          lastFeedback = `机器检查未通过：\n${gateLogs}`;
          for (const i of pending) feedback[i] = lastFeedback;
          if (attempt < config.maxReworkRounds) reworkCount += 1;
          continue;
        }
        if (sandbox.isGitWorktree) {
          const committed = await commitWorktreeChanges(sandbox.workDir, "AI工作台: 交付待收下");
          if (committed) {
            reviewedCommit = committed;
            save({ reviewedCommit });
          }
        }
      }

      const verdicts = await Promise.all(pending.map(async (i) => ({ i, v: await checkPiece(i, attempt) })));
      const failed = verdicts.filter((x) => !x.v.pass);
      for (const { i, v } of failed) {
        feedback[i] = cleanReviewNote(v.note);
        lastFeedback = v.note;
      }
      caught += failed.length;
      pending = failed.map((x) => x.i);
      if (pending.length === 0) {
        passed = true;
        break;
      }
      if (attempt < config.maxReworkRounds) reworkCount += 1;
    }

    appendLedger(ledger);
    const bill = buildTaskBill({
      runs,
      startedAt,
      reworkCount,
      firstPassSuccess: passed && reworkCount === 0,
      caughtIssuesCount: caught,
      changedFileCount: changes.changedFiles.length,
    });

    if (!passed) {
      keepSandbox = true;
      pushStep({ id: makeId(), kind: "bill", title: "这次的账单", content: "", status: "info", bill, at: Date.now() });
      stop(`改了 ${config.maxReworkRounds} 次还是没过检查，停下来等你说怎么改`, stuckMessage(lastFeedback), "paused");
      return session;
    }

    const result = order
      .map(({ index }) => resultText(outputs[index]!, plan.mode))
      .filter(Boolean)
      .join("\n\n");
    const hasFiles = plan.mode === "files" && changes.changedFiles.length > 0;
    keepSandbox = hasFiles;
    pushStep(
      { id: makeId(), kind: "bill", title: "这次的账单", content: "", status: "pass", bill, at: Date.now() },
      {
        // 写东西的活和改文件的活一样，都等你点「收下」：收下那一下才算过关。
        status: "waiting_approval",
        touchedFiles: changes.changedFiles,
        ...(plan.mode === "files" && !hasFiles ? { worktreePath: undefined, branchName: undefined } : {}),
        relay: { ...relay, result },
      },
    );
    const receipt: DeliveryReceipt = {
      checks: verification.checks,
      changedFiles: changes.changedFiles,
      diffSummary: changes.diffSummary,
      reviewerName: Array.from(new Set(crewFor.map((c) => c.checker.name))).join("、"),
      reviewVerdict: "PASS",
      reviewNote: "",
      acceptance: plan.pieces.flatMap((p) => p.criteria.map((text) => ({ text, passed: true, note: "" }))),
      ...(reviewedCommit ? { reviewedCommit } : {}),
      bill,
    };
    pushStep({ id: makeId(), kind: "receipt", title: "交付验收单", content: "", status: "pass", receipt, at: Date.now() });
    return session;
  } catch (error) {
    appendLedger(ledger);
    const cancelled = isAbortError(error) || signal.aborted;
    session = {
      ...session,
      steps: session.steps.map((s) => (s.status === "running" ? { ...s, status: "reject" as const } : s)),
    };
    if (cancelled) stop("停下了", "你点了停止，这次没动你的项目。", "cancelled");
    else stop("中途出错停下了", error instanceof Error ? error.message : String(error), "error");
    return session;
  } finally {
    if (sandbox?.isGitWorktree && !keepSandbox) await cleanupSandbox(folder, sandbox).catch(() => undefined);
    finishRun(session.id);
  }
}

/**
 * 提示词增强：找花钱最少的那位把一句话改写清楚。只改写、不派活，也不记成任务。
 * 演练模式不调真 AI。
 */
export async function enhanceText(input: {
  readonly text: string;
  readonly mode: EnhanceMode;
  readonly taskTitle?: string;
}): Promise<{ readonly text: string; readonly by: string; readonly costCny: number | null }> {
  const config = readRawConfig();
  if (config.demoMode) {
    return { text: `${input.text}（演练：这里会是 AI 帮你写清楚的版本，比如说明要做成什么、给谁看、多长）`, by: "演练", costCny: null };
  }
  const cli = await detectCliInstalled();
  const publicConfig = buildPublicConfig(cli);
  const roles = readRoles();
  const role = pickEnhancer(roles, (r) => roleReady(r, publicConfig));
  if (!role) throw new Error("现在没有能用的 AI，先去设置里接上一位。");
  const res = await runRoleTurn({
    role: { ...role, writable: false },
    system: "你只负责把用户的一句话改写得更清楚，不做别的事，不调用任何工具。",
    prompt: enhancePrompt(input),
    cwd: config.workspacePath || process.cwd(),
    timeoutSeconds: 90,
    quick: true,
  });
  const text = cleanEnhanced(res.text);
  if (!text) throw new Error("这次没改写出来，再点一次试试。");
  const seat = role.runner === "deepseek-api" || role.runner === "dsh-cli" ? "DeepSeek" : role.layer === "lead" ? "Claude" : role.name;
  return { text, by: seat, costCny: res.costCny ?? null };
}

/** 挑一位能用的、便宜快的 AI 来做小事（改写一句话、挑要点）。 */
async function quickHelper(): Promise<AgentRole> {
  const cli = await detectCliInstalled();
  const publicConfig = buildPublicConfig(cli);
  const role = pickEnhancer(readRoles(), (r) => roleReady(r, publicConfig));
  if (!role) throw new Error("现在没有能用的 AI，先去设置里接上一位。");
  return role;
}

/** 带进来：从你贴来的对话、资料里挑出关于你的要点。只给你过目，不存。 */
export async function digestImport(text: string, kind: "text" | "chats" = "text"): Promise<string[]> {
  const config = readRawConfig();
  if (config.demoMode) return demoDigest(text);
  const role = await quickHelper();
  const res = await runRoleTurn({
    role: { ...role, writable: false },
    system: "你只负责从用户贴来的东西里挑出关于他本人的要点，不做别的事，不调用任何工具。",
    prompt: kind === "chats" ? chatImportPrompt(text) : importPrompt(text),
    cwd: config.workspacePath || process.cwd(),
    timeoutSeconds: 120,
    quick: true,
  });
  return parseNotes(res.text, kind === "chats" ? 8 : 12);
}

/** 收下以后：从这次的活里学一两句关于你的事，记下来（结果卡上会说「记住了：…」）。出错就算了，不打扰你。 */
export async function learnFromSession(session: TaskSession): Promise<MemoryNote[]> {
  const config = readRawConfig();
  if (config.demoMode) return [];
  try {
    const asks = session.steps.filter((s) => s.kind === "user").map((s) => s.content);
    const result = session.relay?.result ?? "";
    if (asks.length === 0) return [];
    const known = readNotes(readMemoryRaw());
    const role = await quickHelper();
    const res = await runRoleTurn({
      role: { ...role, writable: false },
      system: "你只负责挑出值得长期记住的、关于用户本人的事，不做别的事，不调用任何工具。",
      prompt: learnPrompt({ asks, result, known }),
      cwd: config.workspacePath || process.cwd(),
      timeoutSeconds: 90,
      quick: true,
    });
    const picked = parseNotes(res.text, 2);
    if (picked.length === 0) return [];
    const now = Date.now();
    const { list, added } = addNotes(readNotes(readMemoryRaw()), picked, "auto", now, () => `m-${now.toString(36)}${Math.random().toString(36).slice(2, 6)}`, session.id);
    writeMemoryRaw(list);
    return added;
  } catch {
    return [];
  }
}
