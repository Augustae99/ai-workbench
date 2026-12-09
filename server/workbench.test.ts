import { execFileSync } from "node:child_process";
import { existsSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterEach, describe, expect, it } from "vitest";

import { API_PROVIDER_BY_ID, API_PROVIDER_SPECS } from "../shared/providers";
import type { AgentRole, ApiProviderId, TaskSession } from "../shared/types";
import { parseAcceptanceCriteria, parseAcceptanceResults } from "./acceptance";
import { createWorkbenchServer } from "./index";
import { currentPairCode, stopLan } from "./lan";
import { buildCompressionInput } from "./context";
import { buildReworkPrompt, inferSessionWorkspacePath } from "./rework";
import { resolveGateCommand } from "./gate";
import { dispatchUserTask } from "./dispatcher";
import { classifyCliFailure, dshModelPatch, fetchModelsForRunner, parseTokensFromStreamJson } from "./runner";
import { DEFAULT_ROLES, normalizeEffort, validateNewRoleInput, withDshLead } from "./roles";
import { buildAutoSetupPlan } from "./setup";
import { clearSessions, pruneNotebooks, readKeys, readNotebooks, readRawConfig, readRoles, readSessions, readStats, readWhiteboard, saveSession, writeKey, writeRawConfig, writeRoles, writeWhiteboard } from "./store";
import { decryptText, encryptText, getMasterKey, isEncryptedKeys, resetMasterKeyCache } from "./keysafe";
import {
  cleanupSandbox,
  commitWorktreeChanges,
  initGitWorkspace,
  createExecutionSandbox,
  reuseExecutionSandbox,
  inspectChanges,
  mergeSandboxToWorkspace,
  reviewedWorktreeMatches,
  rollbackMergeToWorkspace,
  runGateCommand,
} from "./worktree";
import { inspectDeliverable } from "./verification";
import { cancelAllRuns, cancelRun, finishRun, isRunActive, registerRun } from "./running";

const tempDirs: string[] = [];

function useTempDataDir() {
  const dir = mkdtempSync(join(tmpdir(), "wb-test-"));
  tempDirs.push(dir);
  process.env.WORKBENCH_DATA_DIR = dir;
  return dir;
}

afterEach(() => {
  delete process.env.WORKBENCH_DATA_DIR;
  while (tempDirs.length > 0) {
    rmSync(tempDirs.pop()!, { recursive: true, force: true });
  }
});

function gitHead(repo: string): string {
  return execFileSync("git", ["rev-parse", "HEAD"], { cwd: repo }).toString().trim();
}

/**
 * 搭一个真实 Git 主项目 + 带未合并改动的代码复印件 + 真实 HTTP 服务。
 * 如果「批准收工」少了保护，请求会真的合并进主项目，测试就能从 HEAD/文件变化抓到。
 */
async function makeApproveFixture(
  repoPrefix: string,
  sessionId: string,
  status: TaskSession["status"],
  extra: Partial<TaskSession> = {},
) {
  useTempDataDir();
  const repo = mkdtempSync(join(tmpdir(), repoPrefix));
  tempDirs.push(repo);
  execFileSync("git", ["init"], { cwd: repo });
  execFileSync("git", ["config", "user.name", "Test"], { cwd: repo });
  execFileSync("git", ["config", "user.email", "test@local"], { cwd: repo });
  writeFileSync(join(repo, "hello.txt"), "v1\n");
  execFileSync("git", ["add", "-A"], { cwd: repo });
  execFileSync("git", ["commit", "-m", "init"], { cwd: repo });

  const sandbox = await createExecutionSandbox(repo, sessionId);
  writeFileSync(join(sandbox.workDir, "hello.txt"), "v2 should not merge\n");
  writeFileSync(join(sandbox.workDir, "new-file.txt"), "new\n");

  writeRawConfig({ workspacePath: repo, demoMode: false });
  saveSession({
    id: sessionId,
    title: "返修回归：批准收工保护",
    category: "code",
    status,
    worktreePath: sandbox.workDir,
    branchName: sandbox.branchName,
    reworkRound: 0,
    steps: [],
    createdAt: 1,
    updatedAt: 1,
    ...extra,
  });
  const headBefore = gitHead(repo);

  const server = createWorkbenchServer();
  await new Promise<void>((resolve) => server.listen(0, "127.0.0.1", resolve));
  const address = server.address();
  if (!address || typeof address === "string") throw new Error("测试服务没有拿到端口");
  return {
    repo,
    headBefore,
    baseUrl: `http://127.0.0.1:${address.port}`,
    close: () =>
      new Promise<void>((resolve) => {
        server.closeAllConnections();
        server.close(() => resolve());
      }),
  };
}

async function approveOverHttp(baseUrl: string, sessionId: string): Promise<Response> {
  return fetch(`${baseUrl}/api/sessions/${sessionId}/approve`, {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: "{}",
  });
}

describe("roles", () => {
  it("validates new roles with >5 / overlap warnings", () => {
    const dup = validateNewRoleInput(
      {
        name: "总控",
        track: "content",
        writable: false,
        instructions: "写",
        whenToUse: "随时",
      },
      DEFAULT_ROLES,
    );
    expect(dup.ok).toBe(false);

    const many = [
      ...DEFAULT_ROLES,
      { ...DEFAULT_ROLES[1]!, id: "r4", name: "文案官", whenToUse: "写推广文案" },
      { ...DEFAULT_ROLES[1]!, id: "r5", name: "测试官", whenToUse: "跑接口检查" },
    ];
    const okWithWarnings = validateNewRoleInput(
      {
        name: "小红书官",
        track: "content",
        writable: false,
        instructions: "写小红书",
        whenToUse: "需要写推广文案时",
      },
      many,
    );
    expect(okWithWarnings.ok).toBe(true);
    if (okWithWarnings.ok) {
      expect(okWithWarnings.warning).toContain("超过 5 位");
      expect(okWithWarnings.warning).toContain("文案官");
    }
  });
});

describe("role effort", () => {
  it("accepts only the Claude Code effort levels", () => {
    expect(normalizeEffort("high")).toBe("high");
    expect(normalizeEffort("xhigh")).toBe("xhigh");
    expect(normalizeEffort("auto")).toBe("auto");
    expect(normalizeEffort("turbo")).toBeUndefined();
    expect(normalizeEffort(undefined)).toBeUndefined();
  });
});

describe("notebook hygiene", () => {
  it("caps notebooks at 15 entries per role and drops entries older than 30 days", () => {
    const now = Date.now();
    const entries = Array.from({ length: 20 }, (_, i) => ({
      id: `n-${i}`,
      roleId: "executor",
      text: `经验 ${i}`,
      hits: 1,
      createdAt: now - i * 1000,
      lastUsedAt: now - i * 1000,
    }));
    entries.push({
      id: "old",
      roleId: "executor",
      text: "过期经验",
      hits: 1,
      createdAt: now - 40 * 24 * 60 * 60 * 1000,
      lastUsedAt: now - 40 * 24 * 60 * 60 * 1000,
    });
    const pruned = pruneNotebooks(entries, now);
    expect(pruned).toHaveLength(15);
    expect(pruned.some((e) => e.id === "old")).toBe(false);
  });
});

describe("session records", () => {
  it("clears all saved session records", () => {
    useTempDataDir();
    const session = {
      id: "s-clear",
      title: "测试任务",
      category: "chat" as const,
      status: "done" as const,
      reworkRound: 0,
      steps: [],
      createdAt: 1,
      updatedAt: 1,
    };
    saveSession(session);
    expect(readSessions()).toHaveLength(1);
    clearSessions();
    expect(readSessions()).toHaveLength(0);
  });
});

describe("model choices", () => {
  it("offers DeepSeek flash and pro alongside the official models", () => {
    const models = API_PROVIDER_BY_ID.deepseek.defaultModels;
    expect(models).toContain("deepseek-flash");
    expect(models).toContain("deepseek-v4-pro");
    expect(models).toContain("deepseek-chat");
    expect(models).toContain("deepseek-reasoner");
  });
});

describe("rework prompt", () => {
  it("builds a scoped follow-up from the original request and rejection", () => {
    const session = {
      id: "s",
      title: "t",
      category: "code",
      status: "paused",
      reworkRound: 0,
      createdAt: 1,
      updatedAt: 2,
      steps: [
        { id: "u", kind: "user", title: "你的指令", content: "@执行 修边界", status: "info", at: 1 },
        {
          id: "r",
          kind: "receipt",
          title: "验收单",
          content: "",
          status: "info",
          at: 2,
          receipt: {
            checks: [],
            changedFiles: [],
            diffSummary: "",
            reviewerName: "质检官",
            reviewVerdict: "REJECT",
            reviewNote: "第 1 条：没有处理空值。",
            bill: {},
          },
        },
      ],
    } as unknown as TaskSession;
    const prompt = buildReworkPrompt(session);
    expect(prompt).toContain("@执行 修边界");
    expect(prompt).toContain("没有处理空值");
    const passed = {
      ...session,
      steps: session.steps.map((step) =>
        step.kind === "receipt" && step.receipt
          ? { ...step, receipt: { ...step.receipt, reviewVerdict: "PASS" as const } }
          : step,
      ),
    } as TaskSession;
    expect(buildReworkPrompt(passed)).toBeNull();
  });
});

describe("DSH lead fallback", () => {
  it("moves the lead to DSH without touching the other roles", () => {
    const roles: AgentRole[] = [
      { ...DEFAULT_ROLES[0]!, runner: "claude-cli", model: "sonnet" },
      { ...DEFAULT_ROLES[1]!, runner: "dsh-cli", model: "deepseek-chat" },
      { ...DEFAULT_ROLES[2]!, runner: "deepseek-api", model: "deepseek-flash" },
    ];
    const updated = withDshLead(roles);
    const lead = updated.find((role) => role.layer === "lead");
    expect(lead?.runner).toBe("dsh-cli");
    expect(lead?.model).toBe("deepseek-chat");
    expect(updated.filter((role) => role.runner === "claude-cli")).toHaveLength(0);
    expect(updated.find((role) => role.layer === "review")?.runner).toBe("deepseek-api");
  });
});

describe("DSH lead fallback route", () => {
  it("switches the lead over HTTP without touching the executor or reviewer", async () => {
    useTempDataDir();
    const roles: AgentRole[] = [
      { ...DEFAULT_ROLES[0]!, runner: "claude-cli", model: "sonnet" },
      { ...DEFAULT_ROLES[1]!, runner: "dsh-cli", model: "deepseek-chat" },
      { ...DEFAULT_ROLES[2]!, runner: "deepseek-api", model: "deepseek-flash" },
    ];
    writeRoles(roles);
    const server = createWorkbenchServer();
    await new Promise<void>((resolve) => server.listen(0, "127.0.0.1", resolve));
    const address = server.address();
    if (!address || typeof address === "string") throw new Error("测试服务没有拿到端口");
    try {
      const res = await fetch(`http://127.0.0.1:${address.port}/api/fallback/dsh`, {
        method: "POST",
      });
      expect(res.status).toBe(200);
      const updated = readRoles();
      expect(updated.find((role) => role.id === "lead")?.runner).toBe("dsh-cli");
      expect(updated.find((role) => role.id === "executor")?.runner).toBe("dsh-cli");
      expect(updated.find((role) => role.id === "reviewer")?.runner).toBe("deepseek-api");
    } finally {
      server.closeAllConnections();
      await new Promise<void>((resolve) => server.close(() => resolve()));
    }
  });
});

describe("model connection failures", () => {
  it("recognizes auth/quota/network errors instead of treating them as content", () => {
    expect(
      classifyCliFailure(
        "Failed to authenticate: this login reached its time limit and cannot be renewed. Run `claude auth login` to sign in again",
      ),
    ).toBe("auth");
    expect(classifyCliFailure("Credit balance is too low")).toBe("quota");
    expect(classifyCliFailure("request failed", "ECONNREFUSED 127.0.0.1")).toBe("network");
    expect(classifyCliFailure("PASS\n- 改动正常")).toBeNull();
  });
});

describe("DSH model patch", () => {
  it("tells DSH which DeepSeek model to use through a profile patch", () => {
    const patch = dshModelPatch("deepseek-v4-pro");
    expect(patch?.model).toBe("deepseek-v4-pro");
    expect(patch?.yaml).toContain("id: agent-default-model");
    expect(patch?.yaml).toContain("model: deepseek-v4-pro");
    expect(patch?.yaml).toContain("provider: deepseek-official");
  });

  it("leaves DSH on its own default when no real model is chosen", () => {
    expect(dshModelPatch(undefined)).toBeNull();
    expect(dshModelPatch("")).toBeNull();
    expect(dshModelPatch("default（使用 DSH 默认模型）")).toBeNull();
  });

  it("refuses names that could inject YAML", () => {
    expect(dshModelPatch("flash\n- id: evil")).toBeNull();
    expect(dshModelPatch("a b")).toBeNull();
  });
});

describe("gate auto-detection", () => {
  it("uses Python tests when the default npm gate doesn't belong to the project", () => {
    const dir = mkdtempSync(join(tmpdir(), "wb-gate-"));
    tempDirs.push(dir);
    writeFileSync(join(dir, "pyproject.toml"), "[project]\nname = 'x'\n");
    execFileSync("mkdir", ["-p", join(dir, "tests")]);
    expect(resolveGateCommand(dir, "npm test").command).toBe(
      "python3 -m unittest discover -s tests -v",
    );
    writeFileSync(join(dir, "package.json"), "{}\n");
    expect(resolveGateCommand(dir, "npm test").command).toBe("npm test");
    expect(resolveGateCommand(dir, "npm run check").command).toBe("npm run check");
  });

  it("does not run npm test in an empty non-Node directory", () => {
    const dir = mkdtempSync(join(tmpdir(), "wb-gate-empty-"));
    tempDirs.push(dir);
    expect(resolveGateCommand(dir, "npm test").command).toBe("");
  });
});

describe("acceptance contract and version binding", () => {
  it("parses criteria/results and never pretends unparsed results passed", () => {
    const criteria = parseAcceptanceCriteria(
      '计划文字\n{"criteria":["登录页显示格式错误","门禁通过"]}',
      "修登录页",
      false,
      "npm test",
    );
    expect(criteria).toEqual(["登录页显示格式错误", "门禁通过"]);
    const fallback = parseAcceptanceCriteria("没有 JSON", "修登录页", true, "");
    expect(fallback.length).toBeGreaterThanOrEqual(2);
    const results = parseAcceptanceResults(
      'PASS\n{"criteria":[{"text":"登录页显示格式错误","pass":true,"note":"已核对"},{"text":"门禁通过","pass":false}]}',
      criteria,
    );
    expect(results[0]!.passed).toBe(true);
    expect(results[1]!.passed).toBe(false);
    const unknown = parseAcceptanceResults("PASS", criteria);
    expect(unknown.every((item) => item.passed === null)).toBe(true);

    const filtered = parseAcceptanceCriteria(
      '{"criteria":["npm test 全部通过","提供 worktree 绝对路径，并证明主工作区 git status --porcelain 为空"]}',
      "修边界",
      false,
      "npm test",
    );
    expect(filtered.length).toBeGreaterThanOrEqual(2);
    expect(filtered.some((item) => /worktree|git\s*status|主工作区/i.test(item))).toBe(false);

    const contentFiltered = parseAcceptanceCriteria(
      '{"criteria":["README.md 中存在安装小节","正文按顺序出现 npm install 和 npm test"]}',
      "写 README 正文",
      true,
      "",
    );
    expect(contentFiltered.some((item) => item.includes("README.md 中存在"))).toBe(false);
    expect(contentFiltered.length).toBeGreaterThanOrEqual(2);
  });

  it("invalidates review when the worktree changes after the reviewed commit", async () => {
    const repo = mkdtempSync(join(tmpdir(), "wb-git-reviewed-"));
    tempDirs.push(repo);
    execFileSync("git", ["init"], { cwd: repo });
    execFileSync("git", ["config", "user.name", "Test"], { cwd: repo });
    execFileSync("git", ["config", "user.email", "test@local"], { cwd: repo });
    writeFileSync(join(repo, "hello.txt"), "v1\n");
    execFileSync("git", ["add", "-A"], { cwd: repo });
    execFileSync("git", ["commit", "-m", "init"], { cwd: repo });

    const sandbox = await createExecutionSandbox(repo, "t-reviewed");
    writeFileSync(join(sandbox.workDir, "hello.txt"), "reviewed\n");
    const reviewed = await commitWorktreeChanges(sandbox.workDir, "reviewed");
    expect(reviewed).toBeTruthy();
    const fresh = await reviewedWorktreeMatches(sandbox.workDir, reviewed!);
    expect(fresh.ok).toBe(true);

    writeFileSync(join(sandbox.workDir, "hello.txt"), "changed after review\n");
    const dirty = await reviewedWorktreeMatches(sandbox.workDir, reviewed!);
    expect(dirty.ok).toBe(false);

    await commitWorktreeChanges(sandbox.workDir, "changed after review");
    const stale = await reviewedWorktreeMatches(sandbox.workDir, reviewed!);
    expect(stale.ok).toBe(false);
    await cleanupSandbox(repo, sandbox);
  });
});

describe("context compression", () => {
  it("keeps the facts needed to continue a task", () => {
    const session = {
      id: "s-context",
      title: "修复结算页",
      category: "code" as const,
      status: "waiting_approval" as const,
      reworkRound: 0,
      createdAt: 1,
      updatedAt: 2,
      steps: [
        {
          id: "u",
          kind: "user" as const,
          title: "你的指令",
          content: "把结算页的边界报错修好",
          status: "info" as const,
          at: 1,
        },
        {
          id: "h",
          kind: "handoff" as const,
          title: "交接单",
          content: "",
          status: "info" as const,
          at: 2,
          handoff: {
            changedFiles: ["src/cart.js"],
            diffSummary: "src/cart.js | 2 +-",
            gatePassed: true,
            gateLogs: "ok",
            goal: "修边界",
            decisions: "补空数组判断",
            remaining: "无",
            nextStep: "质检",
          },
        },
      ],
    };
    const text = buildCompressionInput(session);
    expect(text).toContain("修复结算页");
    expect(text).toContain("src/cart.js");
    expect(text).toContain("补空数组判断");
    expect(text).toContain("把结算页的边界报错修好");
  });
});

describe("Claude model choices", () => {
  it("offers the CLI model aliases users expect", async () => {
    const models = await fetchModelsForRunner("claude-cli");
    expect(models).toContain("opus");
    expect(models).toContain("sonnet");
    expect(models).toContain("haiku");
  });
});

describe("key encryption", () => {
  it("encrypts and authenticates key payloads", () => {
    const key = Buffer.alloc(32, 7);
    const envelope = encryptText("sk-test-secret", key);
    expect(isEncryptedKeys(envelope)).toBe(true);
    expect(decryptText(envelope, key)).toBe("sk-test-secret");
    expect(decryptText(envelope, Buffer.alloc(32, 8))).toBeNull();
    const tampered = { ...envelope, data: Buffer.from("garbage").toString("base64") };
    expect(decryptText(tampered, key)).toBeNull();
  });

  it.skipIf(process.platform !== "darwin")(
    "migrates the legacy keys file into an encrypted envelope",
    () => {
      const service = `AI Workbench Test ${Date.now()}-${Math.random().toString(36).slice(2)}`;
      process.env.WORKBENCH_KEYCHAIN_SERVICE = service;
      process.env.WORKBENCH_DATA_DIR = useTempDataDir();
      resetMasterKeyCache();
      try {
        if (!getMasterKey()) return; // Keychain locked/unavailable: migration intentionally falls back.
        writeFileSync(
          join(process.env.WORKBENCH_DATA_DIR!, "keys.json"),
          JSON.stringify({ deepseek: "sk-test-legacy-secret" }),
          { mode: 0o600 },
        );
        expect(readKeys().deepseek).toBe("sk-test-legacy-secret");
        const raw = readFileSync(join(process.env.WORKBENCH_DATA_DIR!, "keys.json"), "utf8");
        expect(raw).not.toContain("sk-test-legacy-secret");
        expect(isEncryptedKeys(JSON.parse(raw))).toBe(true);
        writeKey("deepseek", "sk-test-new-secret");
        const rewritten = readFileSync(join(process.env.WORKBENCH_DATA_DIR!, "keys.json"), "utf8");
        expect(rewritten).not.toContain("sk-test-new-secret");
        expect(readKeys().deepseek).toBe("sk-test-new-secret");
      } finally {
        delete process.env.WORKBENCH_KEYCHAIN_SERVICE;
        resetMasterKeyCache();
        try {
          execFileSync(
            "/usr/bin/security",
            ["delete-generic-password", "-s", service, "-a", "master-key"],
            { stdio: "ignore", timeout: 4000 },
          );
        } catch {
          // Item may not exist if Keychain was unavailable.
        }
      }
    },
  );
});

describe("run registry", () => {
  it("aborts all in-flight sessions", () => {
    const first = registerRun("all-a");
    const second = registerRun("all-b");
    expect(cancelAllRuns()).toBe(2);
    expect(first.signal.aborted).toBe(true);
    expect(second.signal.aborted).toBe(true);
    finishRun("all-a");
    finishRun("all-b");
  });


  it("registers, aborts, and cleans up in-flight sessions", () => {
    const controller = registerRun("test-session");
    expect(isRunActive("test-session")).toBe(true);
    expect(cancelRun("test-session")).toBe(true);
    expect(controller.signal.aborted).toBe(true);
    finishRun("test-session");
    expect(isRunActive("test-session")).toBe(false);
    expect(cancelRun("test-session")).toBe(false);
  });
});

describe("multi-command gate", () => {
  it("runs newline-separated gate commands in order and stops on the first failure", async () => {
    const dir = mkdtempSync(join(tmpdir(), "wb-gate-"));
    tempDirs.push(dir);
    const pass = await runGateCommand(dir, "true\ntrue", 10_000);
    expect(pass.passed).toBe(true);
    expect(pass.logs).toContain("$ true");
    const fail = await runGateCommand(dir, "true\nfalse\ntrue", 10_000);
    expect(fail.passed).toBe(false);
    expect(fail.logs).toContain("$ false");
  });
});

describe("delivery verification", () => {
  it("blocks sensitive paths, deleted/weakened tests, and secrets before review", () => {
    const clean = inspectDeliverable({
      changedFiles: ["src/hello.ts"],
      fullDiff: "+export const hello = 'world';",
    });
    expect(clean.every((check) => check.status !== "fail")).toBe(true);

    const sensitive = inspectDeliverable({
      changedFiles: [".env"],
      fullDiff: "+API_KEY=secret",
    });
    expect(sensitive.find((check) => check.id === "boundary")?.status).toBe("fail");

    const deletedTest = inspectDeliverable({
      changedFiles: ["test/phone.test.ts（已删除）"],
      fullDiff: "",
    });
    expect(deletedTest.find((check) => check.id === "test-integrity")?.status).toBe("fail");

    const weakenedTest = inspectDeliverable({
      changedFiles: ["test/phone.test.ts"],
      fullDiff: ['-test("phone", () => { expect(checkPhone("1")).toBe(true); });'].join("\n"),
    });
    expect(weakenedTest.find((check) => check.id === "test-integrity")?.status).toBe("fail");

    const secret = inspectDeliverable({
      changedFiles: ["src/config.ts"],
      fullDiff: '+export const key = "sk-123456789012345678901234";',
    });
    expect(secret.find((check) => check.id === "secrets")?.status).toBe("fail");
  });
});

describe("workspace preflight", () => {
  it("项目文件夹找不到时马上停下，说清楚去哪改", async () => {
    useTempDataDir();
    const workspace = mkdtempSync(join(tmpdir(), "wb-empty-"));
    tempDirs.push(workspace);
    writeRawConfig({ workspacePath: join(workspace, "missing-dir"), demoMode: true });
    const missing = await dispatchUserTask("加一个边界检查");
    expect(missing.status).toBe("error");
    expect(missing.steps.some((s) => s.title.includes("项目文件夹找不到了"))).toBe(true);
  });
});


describe("per-project whiteboard", () => {
  it("每个项目一块；老的全局白板迁到当前项目；文件清单尊重 .gitignore", () => {
    const dataDir = useTempDataDir();
    const a = mkdtempSync(join(tmpdir(), "wb-board-a-"));
    const b = mkdtempSync(join(tmpdir(), "wb-board-b-"));
    tempDirs.push(a, b);
    execFileSync("git", ["init", "-q"], { cwd: a });
    writeFileSync(join(a, ".gitignore"), "release/\n");
    writeFileSync(join(a, "README.md"), "# 项目 A\n\n做一个小工具。\n");
    execFileSync("mkdir", ["-p", join(a, "release")]);
    writeFileSync(join(a, "release", "big.dmg"), "x");
    execFileSync("git", ["add", "-A"], { cwd: a });
    writeFileSync(join(dataDir, "whiteboard.json"), JSON.stringify({ rules: ["老规矩"], decisions: [], files: [], updatedAt: 1 }));

    const boardA = readWhiteboard(a);
    expect(boardA.rules).toEqual(["老规矩"]);
    expect(boardA.files).toContain("README.md");
    expect(boardA.files.some((f) => f.includes("big.dmg"))).toBe(false);
    expect(boardA.projectNotes?.file).toBe("README.md");

    writeWhiteboard({ ...boardA, rules: ["A 的规矩"] }, a);
    writeWhiteboard({ ...readWhiteboard(b), rules: ["B 的规矩"] }, b);
    expect(readWhiteboard(a).rules).toEqual(["A 的规矩"]);
    expect(readWhiteboard(b).rules).toEqual(["B 的规矩"]);
    const saved = JSON.parse(readFileSync(join(dataDir, "whiteboard.json"), "utf8"));
    expect(saved.boards[a].files).toBeUndefined();
  });
});

describe("non-git safety", () => {
  it("initializes a Git workspace and is idempotent", async () => {
    const dir = mkdtempSync(join(tmpdir(), "wb-init-git-"));
    tempDirs.push(dir);
    writeFileSync(join(dir, "a.txt"), "a\n");
    const first = await initGitWorkspace(dir);
    expect(first.ok).toBe(true);
    expect(first.already).toBe(false);
    const second = await initGitWorkspace(dir);
    expect(second.ok).toBe(true);
    expect(second.already).toBe(true);
  });

  it("项目还不是 Git 仓库时不改文件：改成写出来给你看，项目一点不动", async () => {
    useTempDataDir();
    const workspace = mkdtempSync(join(tmpdir(), "wb-nongit-"));
    tempDirs.push(workspace);
    writeFileSync(join(workspace, "a.txt"), "原样\n");
    writeRawConfig({ workspacePath: workspace, demoMode: true, gateCommand: "" });
    const session = await dispatchUserTask("修一下结算页边界报错");
    expect(session.relay?.mode).toBe("write");
    expect(session.worktreePath).toBeUndefined();
    expect(session.status).toBe("waiting_approval");
    expect(readFileSync(join(workspace, "a.txt"), "utf8")).toBe("原样\n");
  });

});

describe("一句话变结果：固定三位的接力", () => {
  it("一两句话能答的问题：总指挥直接答，不派人、不检查", async () => {
    useTempDataDir();
    const workspace = mkdtempSync(join(tmpdir(), "wb-ws-"));
    tempDirs.push(workspace);
    writeRawConfig({ workspacePath: workspace, demoMode: true, gateCommand: "" });
    const casual = await dispatchUserTask("什么是代码副本？");
    expect(casual.category).toBe("chat");
    expect(casual.status).toBe("done");
    expect(casual.relay?.mode).toBe("answer");
    expect(casual.relay?.result).toContain("回答");
    expect(casual.steps.some((s) => s.kind === "work" || s.kind === "review")).toBe(false);
  });

  it("写东西的活：DeepSeek 写、Codex 查，交出全文等你收下", async () => {
    useTempDataDir();
    const workspace = mkdtempSync(join(tmpdir(), "wb-ws-"));
    tempDirs.push(workspace);
    writeRawConfig({ workspacePath: workspace, demoMode: true, gateCommand: "" });
    const s = await dispatchUserTask("写一段介绍工作台的文案");
    expect(s.relay?.mode).toBe("write");
    expect(s.relay?.pieces).toHaveLength(1);
    expect(s.relay?.pieces[0]).toMatchObject({ seat: "deepseek", workerName: "执行", checkerName: "Codex" });
    expect(s.relay?.result).toContain("交给你的完整内容");
    expect(s.status).toBe("waiting_approval");
    const review = s.steps.find((x) => x.kind === "review");
    expect(review?.roleName).toBe("Codex");
    expect(s.steps.some((x) => x.kind === "summary")).toBe(false);
  });

  it("前后端都要动：拆两块，各在副本里做，互查没过就打回去修，修好了等你收下", async () => {
    useTempDataDir();
    const repo = mkdtempSync(join(tmpdir(), "wb-relay-"));
    tempDirs.push(repo);
    execFileSync("git", ["init", "-q"], { cwd: repo });
    execFileSync("git", ["config", "user.name", "Test"], { cwd: repo });
    execFileSync("git", ["config", "user.email", "test@local"], { cwd: repo });
    writeFileSync(join(repo, "README.md"), "# demo\n");
    execFileSync("git", ["add", "-A"], { cwd: repo });
    execFileSync("git", ["commit", "-qm", "init"], { cwd: repo });
    writeRawConfig({ workspacePath: repo, demoMode: true, gateCommand: "" });

    const s = await dispatchUserTask("做一个报名页面和存数据的接口", { forceDemoFailOnce: true });
    expect(s.relay?.mode).toBe("files");
    expect(s.relay?.pieces.map((p) => [p.seat, p.workerName, p.checkerName])).toEqual([
      ["deepseek", "执行", "Codex"],
      ["codex", "Codex", "执行"],
    ]);
    expect(s.status).toBe("waiting_approval");
    expect(s.reworkRound).toBe(1);
    const works = s.steps.filter((x) => x.kind === "work");
    // 改文件时先做后端：第一个动手的是 Codex。
    expect(works[0]?.roleName).toBe("Codex");
    expect(works).toHaveLength(4);
    expect(s.steps.filter((x) => x.kind === "review" && x.status === "reject")).toHaveLength(2);
    const bill = s.steps.find((x) => x.kind === "bill")?.bill;
    expect(bill?.reworkCount).toBe(1);
    expect(bill?.firstPassSuccess).toBe(false);
    expect(s.relay?.result).toContain("已经做好");
    expect(readStats().executor?.reworked).toBe(1);
    // 演练也真的在副本里写了文件；你的项目在收下前一点没动。
    expect([...(s.touchedFiles ?? [])].sort()).toEqual(["演练-后端.md", "演练-页面.md"]);
    expect(existsSync(join(repo, "演练-后端.md"))).toBe(false);
  });

  it("话说得含糊：先问一句，答了就在同一条里接着开工，不再问", async () => {
    useTempDataDir();
    const workspace = mkdtempSync(join(tmpdir(), "wb-ws-"));
    tempDirs.push(workspace);
    writeRawConfig({ workspacePath: workspace, demoMode: true, gateCommand: "" });
    const asked = await dispatchUserTask("写个文案");
    expect(asked.status).toBe("done");
    expect(asked.relay?.questions?.[0]?.q).toBe("写给谁看？");
    expect(asked.steps.some((s) => s.kind === "work")).toBe(false);
    const go = await dispatchUserTask("写给谁看？ → 小红书", { continueSessionId: asked.id });
    expect(go.id).toBe(asked.id);
    expect(go.relay?.questions).toBeUndefined();
    expect(go.status).toBe("waiting_approval");
    expect(go.steps.some((s) => s.kind === "work")).toBe(true);
  });

  it("再改改：沿用上一版的分工，不重新拆活", async () => {
    useTempDataDir();
    const workspace = mkdtempSync(join(tmpdir(), "wb-ws-"));
    tempDirs.push(workspace);
    writeRawConfig({ workspacePath: workspace, demoMode: true, gateCommand: "" });
    const first = await dispatchUserTask("写一段介绍工作台的文案");
    const again = await dispatchUserTask("1. 再短一点", { reviseSessionId: first.id, revisePrompt: "【在上一版的基础上接着改】再短一点" });
    expect(again.id).toBe(first.id);
    expect(again.steps.filter((x) => x.kind === "plan")).toHaveLength(1);
    expect(again.steps.filter((x) => x.kind === "work")).toHaveLength(2);
    expect(again.status).toBe("waiting_approval");
  });
});


function makeKeyStatus(
  overrides: Partial<Record<ApiProviderId, boolean>> = {},
): Record<ApiProviderId, boolean> {
  const base = Object.fromEntries(API_PROVIDER_SPECS.map((s) => [s.id, false])) as Record<
    ApiProviderId,
    boolean
  >;
  return { ...base, ...overrides };
}

describe("one-click auto setup and DeepSeek presets", () => {
  it("auto-configures Claude + Gemini CLI with cross-model review and supports DeepSeek API preset", () => {
    const cliPlan = buildAutoSetupPlan({
      preset: "auto",
      roles: DEFAULT_ROLES,
      cliInstalled: { claude: true, gemini: true, codex: false, dsh: false },
      apiKeyStatus: makeKeyStatus(),
    });
    expect(cliPlan.ok).toBe(true);
    if (cliPlan.ok) {
      expect(cliPlan.demoMode).toBe(false);
      expect(cliPlan.roles.find((r) => r.id === "lead")?.runner).toBe("claude-cli");
      expect(cliPlan.roles.find((r) => r.id === "executor")?.runner).toBe("gemini-cli");
      expect(cliPlan.roles.find((r) => r.id === "reviewer")?.runner).toBe("claude-cli");
    }

    const dshPlan = buildAutoSetupPlan({
      preset: "auto",
      roles: DEFAULT_ROLES,
      cliInstalled: { claude: true, gemini: false, codex: false, dsh: true },
      apiKeyStatus: makeKeyStatus(),
    });
    expect(dshPlan.ok).toBe(true);
    if (dshPlan.ok) {
      expect(dshPlan.roles.find((r) => r.id === "lead")?.runner).toBe("claude-cli");
      expect(dshPlan.roles.find((r) => r.id === "executor")?.runner).toBe("dsh-cli");
      expect(dshPlan.roles.find((r) => r.id === "reviewer")?.runner).toBe("claude-cli");
    }

    const dsPlan = buildAutoSetupPlan({
      preset: "deepseek",
      roles: DEFAULT_ROLES,
      cliInstalled: { claude: false, gemini: false, codex: false, dsh: false },
      apiKeyStatus: makeKeyStatus({ deepseek: true }),
    });
    expect(dsPlan.ok).toBe(true);
    if (dsPlan.ok) {
      expect(dsPlan.demoMode).toBe(false);
      expect(dsPlan.roles.find((r) => r.id === "lead")?.model).toBe("deepseek-chat");
      expect(dsPlan.roles.find((r) => r.id === "executor")?.model).toBe("deepseek-chat");
      expect(dsPlan.roles.find((r) => r.id === "reviewer")?.model).toBe("deepseek-reasoner");
    }

    const qwenGlmPlan = buildAutoSetupPlan({
      preset: "auto",
      roles: DEFAULT_ROLES,
      cliInstalled: { claude: false, gemini: false, codex: false, dsh: false },
      apiKeyStatus: makeKeyStatus({ qwen: true, glm: true }),
    });
    expect(qwenGlmPlan.ok).toBe(true);
    if (qwenGlmPlan.ok) {
      expect(qwenGlmPlan.roles.find((r) => r.id === "lead")?.runner).toBe("glm-api");
      expect(qwenGlmPlan.roles.find((r) => r.id === "executor")?.runner).toBe("qwen-api");
      expect(qwenGlmPlan.roles.find((r) => r.id === "reviewer")?.runner).toBe("glm-api");
    }

    const customPlan = buildAutoSetupPlan({
      preset: "auto",
      roles: DEFAULT_ROLES,
      cliInstalled: { claude: false, gemini: false, codex: false, dsh: false },
      apiKeyStatus: makeKeyStatus(),
      customEndpoint: { baseUrl: "http://127.0.0.1:11434/v1", defaultModel: "qwen3:32b", hasKey: false },
    });
    expect(customPlan.ok).toBe(true);
    if (customPlan.ok) {
      expect(customPlan.roles.find((r) => r.id === "executor")?.runner).toBe("custom-api");
      expect(customPlan.roles.find((r) => r.id === "executor")?.model).toBe("qwen3:32b");
    }

    const emptyAuto = buildAutoSetupPlan({
      preset: "auto",
      roles: DEFAULT_ROLES,
      cliInstalled: { claude: false, gemini: false, codex: false, dsh: false },
      apiKeyStatus: makeKeyStatus(),
    });
    expect(emptyAuto.ok).toBe(false);
  });

  it("persists dark/light theme, contrast, font, fontSize, density, and custom colors cleanly", () => {
    useTempDataDir();
    writeRawConfig({
      appearance: {
        theme: "light",
        density: "detailed",
        contrast: 75,
        font: "serif",
        fontSize: 17,
        preset: "gemini",
        light: { background: "#f8fafd", foreground: "#1f1f1f", accent: "#1a73e8" },
        dark: { background: "#131314", foreground: "#e3e3e3", accent: "#8ab4f8" },
      },
    });
    const saved = readRawConfig();
    expect(saved.appearance.theme).toBe("light");
    expect(saved.appearance.density).toBe("detailed");
    expect(saved.appearance.contrast).toBe(75);
    expect(saved.appearance.font).toBe("serif");
    expect(saved.appearance.fontSize).toBe(17);
    expect(saved.appearance.preset).toBe("gemini");
    expect(saved.appearance.light.accent).toBe("#1a73e8");
  });

  it("detects changes even when the executor commits them inside the worktree", async () => {
    const repo = mkdtempSync(join(tmpdir(), "wb-git-commit-"));
    tempDirs.push(repo);
    execFileSync("git", ["init"], { cwd: repo });
    execFileSync("git", ["config", "user.name", "Test"], { cwd: repo });
    execFileSync("git", ["config", "user.email", "test@local"], { cwd: repo });
    writeFileSync(join(repo, "hello.txt"), "v1\n");
    execFileSync("git", ["add", "-A"], { cwd: repo });
    execFileSync("git", ["commit", "-m", "init"], { cwd: repo });

    const sandbox = await createExecutionSandbox(repo, "t-commit");
    writeFileSync(join(sandbox.workDir, "hello.txt"), "v2 committed\n");
    execFileSync("git", ["add", "-A"], { cwd: sandbox.workDir });
    execFileSync("git", ["commit", "-m", "executor commit"], { cwd: sandbox.workDir });

    const changes = await inspectChanges(sandbox);
    expect(changes.changedFiles).toContain("hello.txt");
    expect(changes.diffSummary).toContain("hello.txt");
    expect(changes.fullDiff).toContain("v2 committed");
    await cleanupSandbox(repo, sandbox);
  });

  it("merges git worktree edits cleanly back to main workspace on approval", async () => {
    const repo = mkdtempSync(join(tmpdir(), "wb-git-"));
    tempDirs.push(repo);
    execFileSync("git", ["init"], { cwd: repo });
    execFileSync("git", ["config", "user.name", "Test"], { cwd: repo });
    execFileSync("git", ["config", "user.email", "test@local"], { cwd: repo });
    writeFileSync(join(repo, "hello.txt"), "v1\n");
    execFileSync("git", ["add", "-A"], { cwd: repo });
    execFileSync("git", ["commit", "-m", "init"], { cwd: repo });

    const sandbox = await createExecutionSandbox(repo, "t1");
    expect(sandbox.isGitWorktree).toBe(true);
    writeFileSync(join(sandbox.workDir, "hello.txt"), "v2 from shiba\n");
    writeFileSync(join(sandbox.workDir, "new-file.txt"), "new\n");

    const changes = await inspectChanges(sandbox);
    expect(changes.changedFiles).toContain("hello.txt");
    expect(changes.changedFiles).toContain("new-file.txt");

    const merged = await mergeSandboxToWorkspace({
      workspacePath: repo,
      worktreePath: sandbox.workDir,
      branchName: sandbox.branchName,
      commitTitle: "update hello",
    });
    expect(merged.ok).toBe(true);
    expect(merged.mergedFiles).toContain("hello.txt");
    expect(merged.preMergeHead).toBeTruthy();
    expect(merged.mergeCommit).toBeTruthy();
    expect(readFileSync(join(repo, "hello.txt"), "utf8")).toBe("v2 from shiba\n");
    expect(existsSync(sandbox.workDir)).toBe(false);

    const rollback = await rollbackMergeToWorkspace({
      workspacePath: repo,
      mergeCommit: merged.mergeCommit!,
    });
    expect(rollback.ok).toBe(true);
    expect(readFileSync(join(repo, "hello.txt"), "utf8")).toBe("v1\n");
    expect(existsSync(join(repo, "new-file.txt"))).toBe(false);
  });
});

describe("approve-with-merge route guards (HTTP)", () => {
  it("你的项目里有没提交的改动撞上了：先说人话停下，项目不动，任务仍等你收下", async () => {
    const fixture = await makeApproveFixture("wb-approve-dirty-", "s-approve-dirty", "waiting_approval");
    try {
      writeFileSync(join(fixture.repo, "hello.txt"), "我自己还没提交的改动\n");
      const res = await approveOverHttp(fixture.baseUrl, "s-approve-dirty");
      expect(res.status).toBe(409);
      const body = (await res.json()) as { message: string };
      expect(body.message).toContain("还没保存进 Git");
      expect(body.message).not.toContain("git ");
      expect(readFileSync(join(fixture.repo, "hello.txt"), "utf8")).toBe("我自己还没提交的改动\n");
      expect(gitHead(fixture.repo)).toBe(fixture.headBefore);
      const after = readSessions().find((x) => x.id === "s-approve-dirty")!;
      expect(after.status).toBe("waiting_approval");
      expect(after.steps.at(-1)?.content).toContain("```log\nhello.txt");

      // 处理好（这里直接还原）后再点一次就能收下
      execFileSync("git", ["checkout", "--", "hello.txt"], { cwd: fixture.repo });
      expect((await approveOverHttp(fixture.baseUrl, "s-approve-dirty")).status).toBe(200);
    } finally {
      await fixture.close();
    }
  });

  it("结果卡预览：只给这次改过的网页和图片，网页不能跑脚本", async () => {
    const fixture = await makeApproveFixture("wb-preview-", "s-preview", "waiting_approval", {
      touchedFiles: ["page.html", "hello.txt"],
    });
    try {
      const wt = readSessions().find((x) => x.id === "s-preview")!.worktreePath!;
      writeFileSync(join(wt, "page.html"), "<h1>报名</h1>");
      writeFileSync(join(wt, "other.html"), "<h1>没改过</h1>");
      const ok = await fetch(`${fixture.baseUrl}/api/sessions/s-preview/preview?path=page.html`);
      expect(ok.status).toBe(200);
      expect(ok.headers.get("content-security-policy")).toContain("sandbox");
      expect(await ok.text()).toContain("报名");
      for (const path of ["hello.txt", "other.html", "../page.html", "/etc/hosts"]) {
        const res = await fetch(`${fixture.baseUrl}/api/sessions/s-preview/preview?path=${encodeURIComponent(path)}`);
        expect(res.status).toBe(404);
      }
    } finally {
      await fixture.close();
    }
  });

  it("任务能改名、归档、取消归档、删除；在干的不能归档也不能删", async () => {
    const fixture = await makeApproveFixture("wb-tidy-", "s-tidy", "waiting_approval");
    try {
      const post = (path: string, body: unknown) =>
        fetch(`${fixture.baseUrl}/api/sessions/s-tidy/${path}`, { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify(body) });
      const before = readSessions().find((x) => x.id === "s-tidy")!;
      expect((await post("rename", { title: "  新名字  " })).status).toBe(200);
      expect((await post("rename", { title: "   " })).status).toBe(400);
      expect((await post("archive", { archived: true })).status).toBe(200);
      let s = readSessions().find((x) => x.id === "s-tidy")!;
      expect([s.title, s.archived, s.updatedAt]).toEqual(["新名字", true, before.updatedAt]);
      expect((await post("archive", { archived: false })).status).toBe(200);
      expect(readSessions().find((x) => x.id === "s-tidy")!.archived).toBeUndefined();
      expect((await post("pin", { pinned: true })).status).toBe(200);
      expect(readSessions().find((x) => x.id === "s-tidy")!.pinned).toBe(true);
      expect((await post("pin", { pinned: false })).status).toBe(200);
      expect(readSessions().find((x) => x.id === "s-tidy")!.pinned).toBeUndefined();

      saveSession({ ...readSessions().find((x) => x.id === "s-tidy")!, status: "running" });
      expect((await post("archive", { archived: true })).status).toBe(409);
      expect((await fetch(`${fixture.baseUrl}/api/sessions/s-tidy`, { method: "DELETE" })).status).toBe(409);

      s = readSessions().find((x) => x.id === "s-tidy")!;
      saveSession({ ...s, status: "waiting_approval" });
      const wt = s.worktreePath!;
      expect((await fetch(`${fixture.baseUrl}/api/sessions/s-tidy`, { method: "DELETE" })).status).toBe(200);
      expect(readSessions().some((x) => x.id === "s-tidy")).toBe(false);
      expect(existsSync(wt)).toBe(false);
      expect(gitHead(fixture.repo)).toBe(fixture.headBefore);
    } finally {
      await fixture.close();
    }
  });

  it("提示词增强：只改写给你看，不派活、不记任务", async () => {
    const fixture = await makeApproveFixture("wb-enhance-", "s-enh", "done");
    try {
      writeRawConfig({ workspacePath: fixture.repo, demoMode: true });
      const before = readSessions().length;
      const call = (body: unknown) =>
        fetch(`${fixture.baseUrl}/api/enhance`, { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify(body) });
      const ok = await call({ text: "写个周报" });
      expect(ok.status).toBe(200);
      const data = (await ok.json()) as { text: string };
      expect(data.text).toContain("写个周报");
      expect((await call({ text: "  " })).status).toBe(400);
      expect((await call({ text: "字".repeat(3000) })).status).toBe(400);
      expect(readSessions().length).toBe(before);
    } finally {
      await fixture.close();
    }
  });

  it("副本被清理了：没改文件的活直接收下，改了文件的说清楚找不到了", async () => {
    const gone = "/definitely/not/here/wb-sandbox";
    const fixture = await makeApproveFixture("wb-approve-gone-", "s-gone-text", "waiting_approval", {
      worktreePath: gone,
      reviewedCommit: "f40e2acd26cdfe03353716e607875c2cedebdf22",
      touchedFiles: [],
    });
    try {
      expect((await approveOverHttp(fixture.baseUrl, "s-gone-text")).status).toBe(200);
      expect(readSessions().find((x) => x.id === "s-gone-text")?.status).toBe("done");
      expect(gitHead(fixture.repo)).toBe(fixture.headBefore);

      saveSession({ ...readSessions().find((x) => x.id === "s-gone-text")!, id: "s-gone-files", status: "waiting_approval", merged: false, worktreePath: gone, touchedFiles: ["a.ts"] });
      const res = await approveOverHttp(fixture.baseUrl, "s-gone-files");
      expect(res.status).toBe(409);
      const after = readSessions().find((x) => x.id === "s-gone-files")!;
      expect(after.status).toBe("paused");
      expect(after.steps.at(-1)?.title).toBe("改好的副本找不到了");
    } finally {
      await fixture.close();
    }
  });

  it("批准收工成功后写进项目白板，撤销收工时再撤掉", async () => {
    const fixture = await makeApproveFixture("wb-approve-board-", "s-approve-board", "waiting_approval", {
      title: "给登录页加校验",
      steps: [
        {
          id: "h1",
          kind: "handoff",
          title: "交接单",
          content: "",
          status: "info",
          at: 1,
          handoff: {
            changedFiles: ["hello.txt"],
            diffSummary: "",
            gatePassed: true,
            gateLogs: "",
            goal: "给登录页加校验",
            decisions: "用正则",
            remaining: "补单测",
            nextStep: "",
          },
        },
      ],
    });
    try {
      const res = await approveOverHttp(fixture.baseUrl, "s-approve-board");
      expect(res.status).toBe(200);
      const board = readWhiteboard(fixture.repo);
      expect(board.done?.[0]).toMatchObject({ sessionId: "s-approve-board", title: "给登录页加校验" });
      expect(board.open).toEqual(["补单测"]);
      const undo = await fetch(`${fixture.baseUrl}/api/sessions/s-approve-board/rollback`, { method: "POST" });
      expect(undo.status).toBe(200);
      expect(readWhiteboard(fixture.repo).done ?? []).toHaveLength(0);
    } finally {
      await fixture.close();
    }
  });

  it("asks the local Codex app-server for quota and keeps it (no login files read)", async () => {
    process.env.WORKBENCH_FAKE_CODEX_BIN = join(process.cwd(), "server/fixtures/fake-codex-app-server.mjs");
    const fixture = await makeApproveFixture("wb-quota-", "s-quota", "waiting_approval");
    try {
      const before = (await (await fetch(`${fixture.baseUrl}/api/quota`)).json()) as { quotas: unknown[] };
      expect(before.quotas).toEqual([]);
      const after = (await (await fetch(`${fixture.baseUrl}/api/quota?refresh=1`)).json()) as {
        quotas: Array<{ provider: string; resetCredits?: number; windows: Array<{ label: string; usedPct: number }> }>;
      };
      expect(after.quotas).toHaveLength(1);
      expect(after.quotas[0]).toMatchObject({ provider: "codex", resetCredits: 1 });
      expect(after.quotas[0]!.windows.map((w) => [w.label, w.usedPct])).toEqual([
        ["5 小时", 30],
        ["本周", 50],
      ]);
    } finally {
      delete process.env.WORKBENCH_FAKE_CODEX_BIN;
      await fixture.close();
    }
  }, 20_000);

  it("returns 409 for a running task and never merges into the main workspace", async () => {
    // 真在做的活（工作台开着时登记过）：重开服务时不会被当成「上次没做完」。
    registerRun("s-approve-running");
    const fixture = await makeApproveFixture("wb-approve-running-", "s-approve-running", "running");
    try {
      const res = await approveOverHttp(fixture.baseUrl, "s-approve-running");
      expect(res.status).toBe(409);
      const body = (await res.json()) as { ok: boolean; message: string };
      expect(body.ok).toBe(false);
      expect(body.message).toContain("还在运行");
      expect(gitHead(fixture.repo)).toBe(fixture.headBefore);
      expect(readFileSync(join(fixture.repo, "hello.txt"), "utf8")).toBe("v1\n");
      expect(existsSync(join(fixture.repo, "new-file.txt"))).toBe(false);
      expect(readSessions().find((s) => s.id === "s-approve-running")?.status).toBe("running");
    } finally {
      finishRun("s-approve-running");
      await fixture.close();
    }
  });

  it("returns 409 when the task is not waiting_approval and never merges", async () => {
    const fixture = await makeApproveFixture("wb-approve-paused-", "s-approve-paused", "paused", {
      merged: false,
    });
    try {
      const res = await approveOverHttp(fixture.baseUrl, "s-approve-paused");
      expect(res.status).toBe(409);
      const body = (await res.json()) as { ok: boolean; message: string };
      expect(body.ok).toBe(false);
      expect(body.message).toContain("不是「等待批准」状态");
      expect(gitHead(fixture.repo)).toBe(fixture.headBefore);
      expect(readFileSync(join(fixture.repo, "hello.txt"), "utf8")).toBe("v1\n");
      expect(existsSync(join(fixture.repo, "new-file.txt"))).toBe(false);
      const saved = readSessions().find((s) => s.id === "s-approve-paused");
      expect(saved?.status).toBe("paused");
      expect(saved?.merged).toBe(false);
    } finally {
      await fixture.close();
    }
  });

  it("returns 409 for an already-finished task and never merges again", async () => {
    const fixture = await makeApproveFixture("wb-approve-done-", "s-approve-done", "done", {
      merged: true,
      mergeInfo: {
        preMergeHead: "a".repeat(40),
        mergeCommit: "b".repeat(40),
        mergedAt: 1,
      },
    });
    try {
      const res = await approveOverHttp(fixture.baseUrl, "s-approve-done");
      expect(res.status).toBe(409);
      const body = (await res.json()) as { ok: boolean; message: string };
      expect(body.ok).toBe(false);
      expect(body.message).toContain("已经收工");
      expect(gitHead(fixture.repo)).toBe(fixture.headBefore);
      expect(readFileSync(join(fixture.repo, "hello.txt"), "utf8")).toBe("v1\n");
      expect(existsSync(join(fixture.repo, "new-file.txt"))).toBe(false);
      const saved = readSessions().find((s) => s.id === "s-approve-done");
      expect(saved?.status).toBe("done");
      expect(saved?.merged).toBe(true);
    } finally {
      await fixture.close();
    }
  });
});

describe("AI 清单：关掉 / 登录过期", () => {
  it("登录失败记成过期、跑成功一次就恢复；关掉的 AI 存进设置", async () => {
    useTempDataDir();
    writeKey("deepseek", "sk-test");
    let fail = true;
    const { createServer } = await import("node:http");
    const fake = createServer((req, res) => {
      req.resume();
      req.on("end", () => {
        res.setHeader("Content-Type", "application/json");
        if (fail) {
          res.statusCode = 401;
          res.end(JSON.stringify({ error: { message: "Authentication Fails, invalid api key" } }));
          return;
        }
        res.end(
          JSON.stringify({
            id: "x",
            object: "chat.completion",
            created: 0,
            model: "deepseek-flash",
            choices: [{ index: 0, message: { role: "assistant", content: "好的" }, finish_reason: "stop" }],
            usage: { prompt_tokens: 1, completion_tokens: 1, total_tokens: 2 },
          }),
        );
      });
    });
    await new Promise<void>((resolve) => fake.listen(0, "127.0.0.1", resolve));
    const addr = fake.address();
    if (!addr || typeof addr === "string") throw new Error("假接口没拿到端口");
    process.env.WORKBENCH_FAKE_DEEPSEEK_URL = `http://127.0.0.1:${addr.port}`;
    const { runRoleTurn } = await import("./runner");
    const { buildPublicConfig, readAiAuthFailedAt } = await import("./store");
    const role: AgentRole = { ...DEFAULT_ROLES[1]!, runner: "deepseek-api", model: "deepseek-flash" };
    const turn = () => runRoleTurn({ role, prompt: "hi", system: "s", cwd: tmpdir(), timeoutSeconds: 15 });
    try {
      await expect(turn()).rejects.toThrow();
      expect(readAiAuthFailedAt().deepseek).toBeTypeOf("number");
      fail = false;
      await turn();
      expect(readAiAuthFailedAt().deepseek).toBeUndefined();

      writeRawConfig({ hiddenAis: ["gemini", "bogus", "gemini"] as string[] });
      const cfg = buildPublicConfig({ claude: false, gemini: false, codex: false, dsh: false });
      expect(cfg.hiddenAis).toEqual(["gemini"]);
    } finally {
      delete process.env.WORKBENCH_FAKE_DEEPSEEK_URL;
      await new Promise<void>((resolve) => fake.close(() => resolve()));
    }
  });
});

describe("在手机上用（同一 Wi-Fi 扫码）", () => {
  it("默认关；打开后扫码配对，手机能看能派活，改不了设置；移除后就进不来", async () => {
    useTempDataDir();
    process.env.WORKBENCH_LAN_PORT = "0";
    const server = createWorkbenchServer();
    await new Promise<void>((resolve) => server.listen(0, "127.0.0.1", resolve));
    const addr = server.address();
    if (!addr || typeof addr === "string") throw new Error("没有端口");
    const base = `http://127.0.0.1:${addr.port}`;
    try {
      const off = (await (await fetch(`${base}/api/lan`)).json()) as { enabled: boolean; running: boolean };
      expect(off).toMatchObject({ enabled: false, running: false });

      const on = (await (
        await fetch(`${base}/api/lan`, { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ enabled: true }) })
      ).json()) as { running: boolean; port: number };
      expect(on.running).toBe(true);
      const phone = `http://127.0.0.1:${on.port}`;

      // 没配对：页面和接口都进不去
      expect((await fetch(`${phone}/api/snapshot`)).status).toBe(401);
      expect((await fetch(`${phone}/`)).status).toBe(401);
      // 码不对
      expect((await fetch(`${phone}/pair?code=nope`, { redirect: "manual" })).status).toBe(403);

      const code = currentPairCode().code;
      const paired = await fetch(`${phone}/pair?code=${code}`, {
        redirect: "manual",
        headers: { "User-Agent": "Mozilla/5.0 (iPhone; CPU iPhone OS 19_0 like Mac OS X)" },
      });
      expect(paired.status).toBe(302);
      const setCookie = paired.headers.get("set-cookie") ?? "";
      expect(setCookie).toContain("HttpOnly");
      expect(setCookie).toContain("SameSite=Strict");
      const cookie = setCookie.split(";")[0]!;
      // 同一张码只能用一次
      expect((await fetch(`${phone}/pair?code=${code}`, { redirect: "manual" })).status).toBe(403);

      const snap = await fetch(`${phone}/api/snapshot`, { headers: { Cookie: cookie } });
      expect(snap.status).toBe(200);
      const blocked = await fetch(`${phone}/api/config`, {
        method: "POST",
        headers: { Cookie: cookie, "Content-Type": "application/json" },
        body: JSON.stringify({ demoMode: false }),
      });
      expect(blocked.status).toBe(403);
      expect((await fetch(`${phone}/api/lan`, { headers: { Cookie: cookie } })).status).toBe(403);

      // 电脑上看得到这台 iPhone，凭证明文不落盘
      const info = (await (await fetch(`${base}/api/lan`)).json()) as { devices: Array<{ id: string; name: string; tokenHash?: string }> };
      expect(info.devices).toHaveLength(1);
      expect(info.devices[0]!.name).toBe("iPhone");
      expect(info.devices[0]!.tokenHash).toBeUndefined();
      const raw = readFileSync(join(process.env.WORKBENCH_DATA_DIR!, "lan.json"), "utf8");
      expect(raw).not.toContain(cookie.split("=")[1]!);

      await fetch(`${base}/api/lan/devices/${info.devices[0]!.id}`, { method: "DELETE" });
      expect((await fetch(`${phone}/api/snapshot`, { headers: { Cookie: cookie } })).status).toBe(401);

      const closed = (await (
        await fetch(`${base}/api/lan`, { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ enabled: false }) })
      ).json()) as { running: boolean };
      expect(closed.running).toBe(false);
      await expect(fetch(`${phone}/api/health`)).rejects.toThrow();
    } finally {
      delete process.env.WORKBENCH_LAN_PORT;
      await stopLan();
      await new Promise((resolve) => server.close(resolve));
    }
  });
});

describe("Claude Code stream-json：别把读过的文件当成「登录过期」", () => {
  const init = JSON.stringify({ type: "system", subtype: "init", model: "claude-sonnet-5-5" });
  const readClaudeMd = JSON.stringify({
    type: "user",
    message: { content: [{ type: "tool_result", content: "硬规矩：不抽取、不复用 OAuth token；过期就 claude auth login。返回 401 时…" }] },
  });

  it("跑成功了：回答里提到 OAuth / 401 也不算失败", () => {
    const ok = JSON.stringify({ type: "result", subtype: "success", is_error: false, result: "点评：守住了不复用 OAuth token 的规矩，401 处理也对。" });
    const parsed = parseTokensFromStreamJson([init, readClaudeMd, ok].join("\n"));
    expect(parsed.resultOk).toBe(true);
    expect(parsed.text).toContain("点评");
  });

  it("没拿到最后的回答：不把中间读过的文件当回答，也就不会误报登录过期", () => {
    const parsed = parseTokensFromStreamJson([init, readClaudeMd].join("\n"));
    expect(parsed.resultOk).toBeNull();
    expect(parsed.text).toBe("");
    expect(classifyCliFailure(parsed.text, parsed.plainLines)).toBeNull();
  });

  it("真的登录过期：命令行自己打印的报错照样认得出", () => {
    const parsed = parseTokensFromStreamJson("Invalid API key · Please run /login");
    expect(classifyCliFailure(parsed.text, parsed.plainLines)).toBe("auth");
    const errResult = JSON.stringify({ type: "result", subtype: "success", is_error: true, result: "Failed to authenticate. API Error: 401" });
    const p2 = parseTokensFromStreamJson([init, errResult].join("\n"));
    expect(p2.resultOk).toBe(false);
    expect(classifyCliFailure(p2.text, p2.plainLines)).toBe("auth");
  });
});

describe("在同一个对话里接着说", () => {
  it("接在出错的任务后面，不另开一条；还在等你收下的不能接", async () => {
    useTempDataDir();
    const workspace = mkdtempSync(join(tmpdir(), "wb-continue-"));
    tempDirs.push(workspace);
    writeRawConfig({ workspacePath: workspace, demoMode: true, gateCommand: "" });
    saveSession({
      id: "s-broken",
      title: "点评工作台",
      category: "code",
      status: "error",
      reworkRound: 0,
      createdAt: 1,
      updatedAt: 2,
      steps: [
        { id: "u", kind: "user", title: "你的指令", content: "你觉得我这个 AI 工作台做得怎么样呢？", status: "info", at: 1 },
        { id: "w", kind: "work", roleId: "executor", roleName: "执行", title: "执行 正在干活", content: "…", status: "running", at: 2 },
        { id: "e", kind: "alert", title: "任务中途出错已停止", content: "这次没跑完", status: "reject", at: 3 },
      ],
    });

    const next = await dispatchUserTask("继续干活", { continueSessionId: "s-broken" });
    expect(next.id).toBe("s-broken");
    expect(readSessions().filter((x) => x.id !== "s-broken")).toHaveLength(0);
    const users = next.steps.filter((x) => x.kind === "user");
    expect(users.map((x) => x.content)).toEqual(["你觉得我这个 AI 工作台做得怎么样呢？", "继续干活"]);
    expect(next.steps.find((x) => x.id === "w")?.status).toBe("reject");

    saveSession({ ...next, id: "s-waiting", status: "waiting_approval" });
    const fresh = await dispatchUserTask("再改一下", { continueSessionId: "s-waiting" });
    expect(fresh.id).not.toBe("s-waiting");
  });
});

describe("指着说哪里不对：在上一版的副本上接着改", () => {
  it("沿用上一版的副本和分支，任务还是同一条", async () => {
    useTempDataDir();
    const repo = mkdtempSync(join(tmpdir(), "wb-revise-"));
    tempDirs.push(repo);
    execFileSync("git", ["init"], { cwd: repo });
    execFileSync("git", ["config", "user.name", "Test"], { cwd: repo });
    execFileSync("git", ["config", "user.email", "test@local"], { cwd: repo });
    writeFileSync(join(repo, "hello.txt"), "v1\n");
    execFileSync("git", ["add", "-A"], { cwd: repo });
    execFileSync("git", ["commit", "-m", "init"], { cwd: repo });
    const base = gitHead(repo);

    const sandbox = await createExecutionSandbox(repo, "s-rev");
    writeFileSync(join(sandbox.workDir, "hello.txt"), "v2\n");
    execFileSync("git", ["commit", "-am", "first"], { cwd: sandbox.workDir });

    const reused = await reuseExecutionSandbox(repo, sandbox.workDir, sandbox.branchName);
    expect(reused?.workDir).toBe(sandbox.workDir);
    expect(reused?.baseHead).toBe(base);
    expect(await reuseExecutionSandbox(repo, sandbox.workDir, "wb-other")).toBeNull();
    expect(await reuseExecutionSandbox(repo, join(repo, "nope"), sandbox.branchName)).toBeNull();

    writeRawConfig({ workspacePath: repo, demoMode: true, gateCommand: "" });
    saveSession({
      id: "s-rev",
      title: "改问候语",
      category: "code",
      status: "waiting_approval",
      reworkRound: 0,
      workspacePath: repo,
      worktreePath: sandbox.workDir,
      branchName: sandbox.branchName,
      createdAt: 1,
      updatedAt: 2,
      steps: [
        { id: "u", kind: "user", title: "你的指令", content: "把问候语改成 v2", status: "info", at: 1 },
        { id: "m", kind: "summary", title: "做完了", content: "改好了问候语。", status: "info", at: 2 },
      ],
    });
    const next = await dispatchUserTask("1. 再加一句你好", {
      reviseSessionId: "s-rev",
      revisePrompt: "【在上一版的基础上接着改】再加一句你好",
    });
    expect(next.id).toBe("s-rev");
    expect(readSessions()).toHaveLength(1);
    expect(next.steps.some((s) => s.kind === "user" && s.title === "你指出要改的地方")).toBe(true);
    expect(next.worktreePath).toBe(sandbox.workDir);
    // 上一版的改动还在副本里
    expect(execFileSync("git", ["show", "HEAD~0:hello.txt"], { cwd: sandbox.workDir }).toString()).toContain("v2");
  });
});

describe("安全：私密文件不进副本", () => {
  it("开启副本保护时先挡住 .env；已经进了副本的能一键挡出去，文件本身还在", async () => {
    const { protectWorkspace, hideSecrets } = await import("./safety");
    const plain = mkdtempSync(join(tmpdir(), "wb-protect-"));
    tempDirs.push(plain);
    writeFileSync(join(plain, ".env"), "KEY=1\n");
    writeFileSync(join(plain, "a.md"), "hi\n");
    const res = await protectWorkspace(plain);
    expect(res.ok).toBe(true);
    const tracked = execFileSync("git", ["ls-files"], { cwd: plain }).toString();
    expect(tracked).toContain("a.md");
    expect(tracked).not.toContain(".env");

    const repo = mkdtempSync(join(tmpdir(), "wb-hide-"));
    tempDirs.push(repo);
    execFileSync("git", ["init", "-q"], { cwd: repo });
    execFileSync("git", ["config", "user.name", "T"], { cwd: repo });
    execFileSync("git", ["config", "user.email", "t@l"], { cwd: repo });
    writeFileSync(join(repo, ".env"), "KEY=1\n");
    writeFileSync(join(repo, "b.md"), "x\n");
    execFileSync("git", ["add", "-A"], { cwd: repo });
    execFileSync("git", ["commit", "-qm", "init"], { cwd: repo });
    const hid = await hideSecrets(repo);
    expect(hid.ok).toBe(true);
    expect(execFileSync("git", ["ls-files"], { cwd: repo }).toString()).not.toContain(".env");
    expect(existsSync(join(repo, ".env"))).toBe(true);
  });
});

describe("工作区", () => {
  function gitRepo(prefix: string): string {
    const repo = mkdtempSync(join(tmpdir(), prefix));
    tempDirs.push(repo);
    execFileSync("git", ["init", "-q"], { cwd: repo });
    execFileSync("git", ["config", "user.name", "Test"], { cwd: repo });
    execFileSync("git", ["config", "user.email", "test@local"], { cwd: repo });
    writeFileSync(join(repo, "README.md"), "# demo\n");
    execFileSync("git", ["add", "-A"], { cwd: repo });
    execFileSync("git", ["commit", "-qm", "init"], { cwd: repo });
    return repo;
  }

  it("建、改、挪任务、删：删掉的工作区里的任务回到「工作」", async () => {
    const fixture = await makeApproveFixture("wb-spaces-", "s-ws", "done");
    try {
      const api = (path: string, method = "GET", body?: unknown) =>
        fetch(`${fixture.baseUrl}${path}`, {
          method,
          ...(body === undefined ? {} : { headers: { "Content-Type": "application/json" }, body: JSON.stringify(body) }),
        });
      const first = (await (await api("/api/workspaces")).json()) as { workspaces: Array<{ id: string; name: string }> };
      expect(first.workspaces.map((w) => w.name)).toEqual(["工作", "临时"]);

      const made = await api("/api/workspaces", "POST", { name: "  读书会 " });
      expect(made.status).toBe(200);
      const { workspace } = (await made.json()) as { workspace: { id: string; name: string; color: string; folder: string | null } };
      expect([workspace.name, workspace.folder]).toEqual(["读书会", null]);
      // 系统文件夹、找不到的文件夹都不收（临时目录在 /var 下，也算系统的）。
      expect((await api("/api/workspaces", "POST", { name: "系统", folder: "/System/Library" })).status).toBe(400);
      expect(workspace.color).not.toBe("blue");
      expect((await api("/api/workspaces", "POST", { name: "读书会" })).status).toBe(400);
      expect((await api("/api/workspaces", "POST", { name: "  " })).status).toBe(400);
      expect((await api("/api/workspaces", "POST", { name: "坏的", folder: "/definitely/not/here" })).status).toBe(400);
      expect((await api("/api/workspaces/scratch", "POST", { name: "改掉" })).status).toBe(400);
      expect((await api("/api/workspaces/main", "POST", { name: "上班" })).status).toBe(200);

      expect((await api("/api/sessions/s-ws/move", "POST", { workspaceId: workspace.id })).status).toBe(200);
      expect(readSessions().find((x) => x.id === "s-ws")!.workspaceId).toBe(workspace.id);
      expect((await api("/api/workspaces/main", "DELETE")).status).toBe(400);
      expect((await api(`/api/workspaces/${workspace.id}`, "DELETE")).status).toBe(200);
      expect(readSessions().find((x) => x.id === "s-ws")!.workspaceId).toBeUndefined();
      const after = (await (await api("/api/workspaces")).json()) as { workspaces: Array<{ name: string }> };
      expect(after.workspaces.map((w) => w.name)).toEqual(["上班", "临时"]);
    } finally {
      await fixture.close();
    }
  });

  it("新活在工作区自己的文件夹里干；「临时」里不改文件", async () => {
    useTempDataDir();
    const main = gitRepo("wb-spaces-main-");
    const club = gitRepo("wb-spaces-club-");
    writeRawConfig({ workspacePath: main, demoMode: true, gateCommand: "" });
    writeFileSync(join(process.env.WORKBENCH_DATA_DIR!, "workspaces.json"), JSON.stringify([{ id: "ws-club", name: "读书会", color: "amber", folder: club }]));

    const s = await dispatchUserTask("做一个报名页面和存数据的接口", { workspaceId: "ws-club" });
    expect(s.workspaceId).toBe("ws-club");
    expect(s.workspacePath).toBe(club);
    expect(s.relay?.mode).toBe("files");
    expect(s.worktreePath?.startsWith(club)).toBe(true);

    const quick = await dispatchUserTask("做一个报名页面和存数据的接口", { workspaceId: "scratch" });
    expect(quick.workspaceId).toBe("scratch");
    expect(quick.relay?.mode).toBe("write");
    expect(quick.worktreePath).toBeUndefined();

    const unknown = await dispatchUserTask("写一段介绍", { workspaceId: "ws-gone" });
    expect(unknown.workspaceId).toBeUndefined();
    expect(unknown.workspacePath).toBe(main);
  });
});

describe("定时任务", () => {
  it("从做过的任务定时再做：改时间、暂停、现在做一次、删掉", async () => {
    const fixture = await makeApproveFixture("wb-routine-", "s-rt", "done", {
      steps: [{ id: "u", kind: "user", title: "你的指令", content: "写一段介绍", status: "info", at: 1 }],
    });
    try {
      writeRawConfig({ workspacePath: fixture.repo, demoMode: true, gateCommand: "" });
      const api = (path: string, method = "GET", body?: unknown) =>
        fetch(`${fixture.baseUrl}${path}`, {
          method,
          ...(body === undefined ? {} : { headers: { "Content-Type": "application/json" }, body: JSON.stringify(body) }),
        });
      expect((await api("/api/routines", "POST", { sessionId: "s-rt", schedule: { repeat: "day", time: "25:00" } })).status).toBe(400);
      expect((await api("/api/routines", "POST", { sessionId: "nope", schedule: { repeat: "day", time: "09:00" } })).status).toBe(404);
      const made = await api("/api/routines", "POST", { sessionId: "s-rt", schedule: { repeat: "weekday", time: "09:00" } });
      expect(made.status).toBe(200);
      const { routine } = (await made.json()) as { routine: { id: string; prompt: string; fromSession: string } };
      expect(routine.fromSession).toBe("s-rt");
      expect(routine.prompt.length).toBeGreaterThan(0);

      expect((await api(`/api/routines/${routine.id}`, "POST", { enabled: false })).status).toBe(200);
      const listed = (await (await api("/api/routines")).json()) as { routines: Array<{ enabled: boolean; schedule: { repeat: string } }> };
      expect([listed.routines[0]!.enabled, listed.routines[0]!.schedule.repeat]).toEqual([false, "weekday"]);

      const run = await api(`/api/routines/${routine.id}/run`, "POST");
      expect(run.status).toBe(202);
      const { sessionId } = (await run.json()) as { sessionId: string };
      for (let i = 0; i < 50 && readSessions().find((x) => x.id === sessionId)?.status === "running"; i += 1) {
        await new Promise((r) => setTimeout(r, 50));
      }
      const made2 = readSessions().find((x) => x.id === sessionId)!;
      expect(made2.routineId).toBe(routine.id);
      // 没人在旁边：不改文件、不问问题，写出来等你看。
      expect(made2.relay?.mode).toBe("write");
      expect(made2.worktreePath).toBeUndefined();
      expect(made2.status).toBe("waiting_approval");

      expect((await api(`/api/routines/${routine.id}`, "DELETE")).status).toBe(200);
      expect(((await (await api("/api/routines")).json()) as { routines: unknown[] }).routines).toEqual([]);
      expect(readSessions().some((x) => x.id === sessionId)).toBe(true);
    } finally {
      await fixture.close();
    }
  });

  it("没人在旁边时不用命令行：只有 Claude 和 DSH 就说要填 Key", async () => {
    useTempDataDir();
    const repo = mkdtempSync(join(tmpdir(), "wb-routine-cli-"));
    tempDirs.push(repo);
    writeRawConfig({ workspacePath: repo, demoMode: false, gateCommand: "" });
    writeRoles(readRoles().filter((r) => !r.runner.endsWith("-api")));
    const s = await dispatchUserTask("整理今天要做的事", { routineId: "r-x", title: "早报" });
    expect(s.title).toBe("早报");
    expect(s.status).toBe("error");
    expect(s.steps.at(-1)?.title).toBe("没有能自己开工的 AI");
  });
});

describe("它记得的你", () => {
  it("加、改、删；带进来先挑要点不存，点记下才存；隐私不记", async () => {
    const fixture = await makeApproveFixture("wb-memory-", "s-mem", "done");
    try {
      writeRawConfig({ workspacePath: fixture.repo, demoMode: true });
      const api = (path: string, method = "GET", body?: unknown) =>
        fetch(`${fixture.baseUrl}${path}`, {
          method,
          ...(body === undefined ? {} : { headers: { "Content-Type": "application/json" }, body: JSON.stringify(body) }),
        });
      type Notes = { notes: Array<{ id: string; text: string; source: string }> };
      expect(((await (await api("/api/memory")).json()) as Notes).notes).toEqual([]);

      const added = (await (await api("/api/memory", "POST", { text: "我写东西喜欢短句" })).json()) as Notes;
      expect(added.notes.map((n) => [n.text, n.source])).toEqual([["我写东西喜欢短句", "you"]]);
      expect((await api("/api/memory", "POST", { text: "我的密码是 123456" })).status).toBe(400);

      const digest = await api("/api/memory/digest", "POST", { text: "- 我在办读书会\n- 我喜欢短句\n- 电话 13800138000" });
      expect(digest.status).toBe(200);
      const picked = ((await digest.json()) as { notes: string[] }).notes;
      expect(picked).toEqual(["我在办读书会", "我喜欢短句"]);
      expect(((await (await api("/api/memory")).json()) as Notes).notes).toHaveLength(1);

      const saved = (await (await api("/api/memory", "POST", { notes: picked, source: "import" })).json()) as Notes;
      expect(saved.notes.map((n) => [n.text, n.source])).toEqual([
        ["我写东西喜欢短句", "you"],
        ["我在办读书会", "import"],
        ["我喜欢短句", "import"],
      ]);

      const id = saved.notes[1]!.id;
      expect((await api(`/api/memory/${id}`, "POST", { text: "我每周六办读书会" })).status).toBe(200);
      expect(((await (await api("/api/memory")).json()) as Notes).notes[1]).toMatchObject({ text: "我每周六办读书会", source: "you" });
      expect((await api(`/api/memory/${id}`, "DELETE")).status).toBe(200);
      expect(((await (await api("/api/memory")).json()) as Notes).notes).toHaveLength(2);
      expect((await api("/api/memory/digest", "POST", { text: " " })).status).toBe(400);
      // 聊天记录一段段送来挑（演练模式照原样挑出一条条）。
      const chats = (await (await api("/api/memory/digest", "POST", { text: "- 【它原来记得的】他在办读书会\n- 我想把周报写短", kind: "chats" })).json()) as { notes: string[] };
      expect(chats.notes.length).toBe(2);
    } finally {
      await fixture.close();
    }
  });
});

describe("先修稳：重开不卡住、别的网站碰不到、读坏了不冲掉", () => {
  const listen = async () => {
    const server = createWorkbenchServer();
    await new Promise<void>((resolve) => server.listen(0, "127.0.0.1", resolve));
    const address = server.address();
    if (!address || typeof address === "string") throw new Error("测试服务没有拿到端口");
    return { server, base: `http://127.0.0.1:${address.port}` };
  };
  const ghost: TaskSession = {
    id: "s-ghost",
    title: "做到一半关掉了",
    category: "content",
    status: "running",
    reworkRound: 0,
    steps: [{ id: "w", kind: "work", title: "干活", content: "", status: "running", at: 1 }],
    createdAt: 1,
    updatedAt: 1,
  };

  it("上次关掉时还在做的活，重开后标成「上次没做完」，能删", async () => {
    useTempDataDir();
    saveSession(ghost);
    const { server, base } = await listen();
    try {
      const s = readSessions().find((x) => x.id === "s-ghost")!;
      expect(s.status).toBe("error");
      expect(s.steps.at(-1)!.title).toBe("上次没做完");
      const del = await fetch(`${base}/api/sessions/s-ghost`, { method: "DELETE" });
      expect(del.status).toBe(200);
      expect(readSessions().some((x) => x.id === "s-ghost")).toBe(false);
    } finally {
      server.close();
    }
  });

  it("别的网站来读任务、派活一律 403；自己的页面照常", async () => {
    useTempDataDir();
    const { server, base } = await listen();
    try {
      const evil = await fetch(`${base}/api/snapshot`, { headers: { Origin: "https://evil.example" } });
      expect(evil.status).toBe(403);
      expect(evil.headers.get("access-control-allow-origin")).toBeNull();
      const post = await fetch(`${base}/api/dispatch`, {
        method: "POST",
        headers: { Origin: "https://evil.example", "Content-Type": "text/plain" },
        body: JSON.stringify({ text: "偷偷派活" }),
      });
      expect(post.status).toBe(403);
      const own = await fetch(`${base}/api/snapshot`, { headers: { Origin: base } });
      expect(own.status).toBe(200);
      const plain = await fetch(`${base}/api/snapshot`);
      expect(plain.status).toBe(200);
    } finally {
      server.close();
    }
  });

  it("任务记录读坏了：坏文件改名留着，不会被下次保存冲掉；每天留一份备份", async () => {
    const dir = useTempDataDir();
    writeFileSync(join(dir, "sessions.json"), "{坏了");
    expect(readSessions()).toEqual([]);
    const { readdirSync } = await import("node:fs");
    expect(readdirSync(dir).some((n) => n.startsWith("sessions.json.broken-"))).toBe(true);
    saveSession({ ...ghost, id: "s-ok", status: "done" });
    const { dailyBackup } = await import("./store");
    const backup = dailyBackup();
    expect(backup && existsSync(backup)).toBe(true);
  });
});

describe("装扮盲盒接口", () => {
  it("见面礼能抽一次，抽到就穿上；没盒子了说还差几个；没抽到的不能换", async () => {
    useTempDataDir();
    const server = createWorkbenchServer();
    await new Promise<void>((resolve) => server.listen(0, "127.0.0.1", resolve));
    const address = server.address();
    if (!address || typeof address === "string") throw new Error("测试服务没有拿到端口");
    const base = `http://127.0.0.1:${address.port}`;
    try {
      const first = (await (await fetch(`${base}/api/wardrobe/draw`, { method: "POST" })).json()) as { ok: boolean; skin: string; wardrobe: { wearing: string } };
      expect(first.ok).toBe(true);
      expect(first.wardrobe.wearing).toBe(first.skin);
      const again = await fetch(`${base}/api/wardrobe/draw`, { method: "POST" });
      expect(again.status).toBe(409);
      expect(((await again.json()) as { message: string }).message).toContain("再收下 10 个");
      const bad = await fetch(`${base}/api/wardrobe/wear`, { method: "POST", body: JSON.stringify({ id: first.skin === "aurora" ? "mist" : "aurora" }) });
      expect(bad.status).toBe(400);
      const off = (await (await fetch(`${base}/api/wardrobe/wear`, { method: "POST", body: JSON.stringify({ id: "" }) })).json()) as { wardrobe: { wearing?: string } };
      expect(off.wardrobe.wearing).toBeUndefined();
      const snap = (await (await fetch(`${base}/api/snapshot`)).json()) as { wardrobe: { owned: unknown[] } };
      expect(snap.wardrobe.owned).toHaveLength(1);
    } finally {
      server.close();
    }
  });
});
