import { execFile, spawn } from "node:child_process";
import { existsSync, mkdirSync, readdirSync, readFileSync, rmSync, statSync } from "node:fs";
import { join } from "node:path";
import { promisify } from "node:util";

const execFileAsync = promisify(execFile);
/** git 默认把中文文件名写成 "\346\274…" 这种转义码；关掉它，文件名原样交给人看。 */
const exec = ((file: string, args: ReadonlyArray<string>, options?: object) =>
  execFileAsync(file, file === "git" ? ["-c", "core.quotepath=false", ...args] : [...args], {
    encoding: "utf8",
    ...options,
  })) as unknown as typeof execFileAsync;

export interface WorktreeHandle {
  readonly workDir: string;
  readonly isGitWorktree: boolean;
  readonly branchName?: string;
  readonly baseHead?: string;
  readonly beforeSnapshot: ReadonlyMap<string, string>;
}

const SKIP = new Set(["node_modules", ".git", "dist", ".workbench-data", ".workbench-worktrees"]);

function snapshotDirectory(root: string): Map<string, string> {
  const map = new Map<string, string>();
  const walk = (dir: string, prefix: string, depth: number) => {
    if (depth > 3 || map.size > 400) return;
    let entries;
    try {
      entries = readdirSync(dir, { withFileTypes: true });
    } catch {
      return;
    }
    for (const entry of entries) {
      if (SKIP.has(entry.name)) continue;
      const full = join(dir, entry.name);
      const rel = prefix ? `${prefix}/${entry.name}` : entry.name;
      if (entry.isDirectory()) {
        walk(full, rel, depth + 1);
      } else {
        try {
          const st = statSync(full);
          map.set(rel, `${st.size}:${Math.floor(st.mtimeMs)}`);
        } catch {
          // Ignore transient files.
        }
      }
    }
  };
  walk(root, "", 0);
  return map;
}

export async function isGitRepoWithHead(dir: string): Promise<boolean> {
  try {
    await exec("git", ["rev-parse", "--verify", "HEAD"], { cwd: dir, timeout: 5000 });
    return true;
  } catch {
    return false;
  }
}

export async function createExecutionSandbox(
  workspacePath: string,
  sessionId: string,
): Promise<WorktreeHandle> {
  if (await isGitRepoWithHead(workspacePath)) {
    const worktreesRoot = join(workspacePath, ".workbench-worktrees");
    mkdirSync(worktreesRoot, { recursive: true });
    const workDir = join(worktreesRoot, sessionId);
    const branchName = `wb-${sessionId}`;
    if (existsSync(workDir)) {
      rmSync(workDir, { recursive: true, force: true });
    }
    try {
      const { stdout: baseHeadOut } = await exec("git", ["rev-parse", "HEAD"], {
        cwd: workspacePath,
        timeout: 5000,
      });
      await exec("git", ["worktree", "add", "-b", branchName, workDir, "HEAD"], {
        cwd: workspacePath,
        timeout: 10000,
      });
      return {
        workDir,
        isGitWorktree: true,
        branchName,
        baseHead: baseHeadOut.trim(),
        beforeSnapshot: new Map(),
      };
    } catch {
      // Fall back to direct workspace with snapshot if git worktree creation fails.
    }
  }
  return {
    workDir: workspacePath,
    isGitWorktree: false,
    beforeSnapshot: snapshotDirectory(workspacePath),
  };
}

/**
 * 接着改：沿用上一版的副本（同一个文件夹、同一条分支），在它上面继续改。
 * 副本不在了或分支对不上就返回 null，由调用方另开一份新的。
 */
export async function reuseExecutionSandbox(
  workspacePath: string,
  worktreePath: string | undefined,
  branchName: string | undefined,
): Promise<WorktreeHandle | null> {
  if (!worktreePath || !branchName || !existsSync(worktreePath)) return null;
  try {
    const { stdout: headOut } = await exec("git", ["rev-parse", "--abbrev-ref", "HEAD"], {
      cwd: worktreePath,
      timeout: 5000,
    });
    if (headOut.trim() !== branchName) return null;
    const { stdout: baseOut } = await exec("git", ["merge-base", "HEAD", branchName], {
      cwd: workspacePath,
      timeout: 5000,
    });
    return {
      workDir: worktreePath,
      isGitWorktree: true,
      branchName,
      baseHead: baseOut.trim(),
      beforeSnapshot: new Map(),
    };
  } catch {
    return null;
  }
}

export async function inspectChanges(handle: WorktreeHandle): Promise<{
  readonly changedFiles: string[];
  readonly diffSummary: string;
  readonly fullDiff: string;
}> {
  if (handle.isGitWorktree) {
    try {
      const { stdout: statusOut } = await exec("git", ["status", "--porcelain"], {
        cwd: handle.workDir,
        timeout: 8000,
      });
      const changedFiles = statusOut
        .split("\n")
        .filter((line) => line.trim().length > 0)
        .map((line) => line.slice(3).trim());

      const { stdout: statOut } = await exec("git", ["diff", "--stat", "HEAD"], {
        cwd: handle.workDir,
        timeout: 8000,
      });
      const { stdout: diffOut } = await exec("git", ["diff", "HEAD"], {
        cwd: handle.workDir,
        timeout: 8000,
        maxBuffer: 2 * 1024 * 1024,
      });
      const { stdout: workNamesOut } = await exec("git", ["diff", "--name-only", "HEAD"], {
        cwd: handle.workDir,
        timeout: 8000,
      });
      let baseNames: string[] = [];
      let baseStat = "";
      let baseDiff = "";
      if (handle.baseHead) {
        const [names, stat, diff] = await Promise.all([
          exec("git", ["diff", "--name-only", handle.baseHead, "HEAD"], {
            cwd: handle.workDir,
            timeout: 8000,
          }),
          exec("git", ["diff", "--stat", handle.baseHead, "HEAD"], {
            cwd: handle.workDir,
            timeout: 8000,
          }),
          exec("git", ["diff", handle.baseHead, "HEAD"], {
            cwd: handle.workDir,
            timeout: 8000,
            maxBuffer: 2 * 1024 * 1024,
          }),
        ]);
        baseNames = names.stdout.split("\n").map((line) => line.trim()).filter(Boolean);
        baseStat = stat.stdout.trim();
        baseDiff = diff.stdout.trim();
      }
      const untracked = statusOut
        .split("\n")
        .filter((line) => line.startsWith("?? "))
        .map((line) => line.slice(3).trim());
      for (const file of [...workNamesOut.split("\n").map((line) => line.trim()).filter(Boolean), ...baseNames, ...untracked]) {
        if (!changedFiles.includes(file)) changedFiles.push(file);
      }
      const untrackedSnippets = untracked.slice(0, 5).map((rel) => {
        try {
          const text = readFileSync(join(handle.workDir, rel), "utf8").slice(0, 1200);
          return `+++ 新增文件 ${rel}\n${text}`;
        } catch {
          return `+++ 新增文件 ${rel}`;
        }
      });

      const fullDiff = [baseDiff, diffOut.trim(), ...untrackedSnippets]
        .filter(Boolean)
        .join("\n\n")
        .slice(0, 12000);
      const diffSummary =
        [baseStat, statOut.trim()].filter(Boolean).join("；") ||
        (changedFiles.length > 0 ? `共改动 ${changedFiles.length} 个文件` : "工作区无文件改动");

      return { changedFiles, diffSummary, fullDiff };
    } catch {
      return { changedFiles: [], diffSummary: "无法读取 git diff", fullDiff: "" };
    }
  }

  const after = snapshotDirectory(handle.workDir);
  const changed: string[] = [];
  for (const [file, stamp] of after.entries()) {
    if (handle.beforeSnapshot.get(file) !== stamp) changed.push(file);
  }
  for (const file of handle.beforeSnapshot.keys()) {
    if (!after.has(file)) changed.push(`${file}（已删除）`);
  }
  const snippets = changed.slice(0, 5).map((rel) => {
    const clean = rel.replace(/（已删除）$/, "");
    try {
      return `--- ${clean}\n${readFileSync(join(handle.workDir, clean), "utf8").slice(0, 1200)}`;
    } catch {
      return `--- ${rel}`;
    }
  });
  return {
    changedFiles: changed,
    diffSummary: changed.length > 0 ? `改动文件：${changed.join("、")}` : "无文件改动",
    fullDiff: snippets.join("\n\n"),
  };
}

export async function cleanupSandbox(workspacePath: string, handle: WorktreeHandle) {
  if (!handle.isGitWorktree) return;
  try {
    await exec("git", ["worktree", "remove", "--force", handle.workDir], {
      cwd: workspacePath,
      timeout: 8000,
    });
    if (handle.branchName) {
      await exec("git", ["branch", "-D", handle.branchName], { cwd: workspacePath, timeout: 5000 });
    }
  } catch {
    // Keep silent on cleanup failure.
  }
}

export async function mergeSandboxToWorkspace(params: {
  readonly workspacePath: string;
  readonly worktreePath?: string;
  readonly branchName?: string;
  readonly commitTitle: string;
}): Promise<{
  readonly ok: boolean;
  readonly mergedFiles: string[];
  readonly message: string;
  /** 没合进去的原因：你的项目里有没提交的改动撞上了 / 两边改了同一处。 */
  readonly reason?: "local-changes" | "conflict";
  /** 给懂的人看的原始信息（文件清单、git 报错），界面上默认收起。 */
  readonly detail?: string;
  readonly preMergeHead?: string;
  readonly mergeCommit?: string;
}> {
  const { workspacePath, worktreePath, branchName, commitTitle } = params;
  if (!worktreePath || !branchName || !existsSync(worktreePath)) {
    return {
      ok: true,
      mergedFiles: [],
      message: "这次没有要放进项目的改动，已直接收工。",
    };
  }
  if (!(await isGitRepoWithHead(workspacePath))) {
    return {
      ok: true,
      mergedFiles: [],
      message: "当前目录未启用 Git 隔离分支，改动已在工作目录内生效。",
    };
  }

  const gitIdentity = ["-c", "user.name=AI Workbench", "-c", "user.email=workbench@local"];
  try {
    const { stdout: wtStatus } = await exec("git", ["status", "--porcelain"], {
      cwd: worktreePath,
      timeout: 8000,
    });
    const dirtyFiles = wtStatus
      .split("\n")
      .filter((l) => l.trim().length > 0)
      .map((l) => l.slice(3).trim());

    if (dirtyFiles.length > 0) {
      await exec("git", ["add", "-A"], { cwd: worktreePath, timeout: 10000 });
      await exec("git", [...gitIdentity, "commit", "-m", `AI工作台: ${commitTitle.slice(0, 60)}`], {
        cwd: worktreePath,
        timeout: 10000,
      });
    }

    const { stdout: diffNames } = await exec("git", ["diff", "--name-only", `HEAD..${branchName}`], {
      cwd: workspacePath,
      timeout: 8000,
    });
    const mergedFiles = diffNames
      .split("\n")
      .map((s) => s.trim())
      .filter(Boolean);

    if (mergedFiles.length === 0) {
      await cleanupSandbox(workspacePath, {
        workDir: worktreePath,
        isGitWorktree: true,
        branchName,
        beforeSnapshot: new Map(),
      });
      return {
        ok: true,
        mergedFiles: [],
        message: "副本里没有新改动，已收工。",
      };
    }

    // 合并前先看看：你的项目里有没有还没提交的改动，正好和这次要放进来的文件撞上。撞了就先停下说清楚，不去动 git。
    const { stdout: mainStatus } = await exec("git", ["status", "--porcelain"], { cwd: workspacePath, timeout: 8000 });
    const clash = localClashes(mainStatus, mergedFiles);
    if (clash.length > 0) {
      return {
        ok: false,
        reason: "local-changes",
        mergedFiles: [],
        message: `你的项目里有 ${clash.length} 个文件改了还没保存进 Git，正好也是这次要放进去的。为了不把你的改动冲掉，先停下了，项目没动。把那些改动提交或先存起来，再点一次「收下」。`,
        detail: clash.join("\n"),
      };
    }

    const { stdout: preHeadOut } = await exec("git", ["rev-parse", "HEAD"], {
      cwd: workspacePath,
      timeout: 5000,
    });
    const preMergeHead = preHeadOut.trim();
    await exec("git", [...gitIdentity, "merge", "--no-ff", "--no-edit", branchName], {
      cwd: workspacePath,
      timeout: 15000,
    });
    const { stdout: mergeHeadOut } = await exec("git", ["rev-parse", "HEAD"], {
      cwd: workspacePath,
      timeout: 5000,
    });
    const mergeCommit = mergeHeadOut.trim();
    await cleanupSandbox(workspacePath, {
      workDir: worktreePath,
      isGitWorktree: true,
      branchName,
      beforeSnapshot: new Map(),
    });
    return {
      ok: true,
      mergedFiles,
      message: `已经把改好的 ${mergedFiles.length} 个文件放进你的项目。`,
      preMergeHead,
      mergeCommit,
    };
  } catch (err) {
    try {
      await exec("git", ["merge", "--abort"], { cwd: workspacePath, timeout: 5000 });
    } catch {
      // No merge in progress.
    }
    const detail = err instanceof Error ? err.message : String(err);
    const local = /local changes to the following files would be overwritten/i.test(detail);
    return {
      ok: false,
      reason: local ? "local-changes" : "conflict",
      mergedFiles: [],
      message: local
        ? "你的项目里有些文件改了还没保存进 Git，和这次要放进去的改动撞了。先停下了，项目没动。把那些改动提交或先存起来，再点一次「收下」。"
        : "这次的改动和项目里最新的内容对不上（同一处被两边都改了），没法自动放进去。已经退回，项目没动。可以让它按现在的项目重新做一次。",
      detail: detail.slice(0, 2000),
    };
  }
}

export async function rollbackMergeToWorkspace(params: {
  readonly workspacePath: string;
  readonly mergeCommit: string;
}): Promise<{ readonly ok: boolean; readonly message: string; readonly revertCommit?: string }> {
  const { workspacePath, mergeCommit } = params;
  if (!(await isGitRepoWithHead(workspacePath))) {
    return { ok: false, message: "当前工作目录不是 Git 仓库，无法撤销收工。" };
  }
  if (!/^[0-9a-f]{7,40}$/i.test(mergeCommit.trim())) {
    return { ok: false, message: "收工记录里的提交号无效，无法撤销。" };
  }
  const gitIdentity = ["-c", "user.name=AI Workbench", "-c", "user.email=workbench@local"];
  try {
    const { stdout: statusOut } = await exec("git", ["status", "--porcelain"], {
      cwd: workspacePath,
      timeout: 8000,
    });
    if (statusOut.trim()) {
      return {
        ok: false,
        message: "主目录还有未提交的改动。请先提交或 stash，再撤销这次收工，避免把别的改动一起带回。",
      };
    }
    await exec("git", [...gitIdentity, "revert", "-m", "1", "--no-edit", mergeCommit.trim()], {
      cwd: workspacePath,
      timeout: 15000,
    });
    const { stdout: headOut } = await exec("git", ["rev-parse", "HEAD"], {
      cwd: workspacePath,
      timeout: 5000,
    });
    const revertCommit = headOut.trim();
    return {
      ok: true,
      message: `已撤销这次收工，生成回滚提交 ${revertCommit.slice(0, 7)}。`,
      revertCommit,
    };
  } catch (err) {
    try {
      await exec("git", ["revert", "--abort"], { cwd: workspacePath, timeout: 5000 });
    } catch {
      // No revert in progress.
    }
    const detail = err instanceof Error ? err.message : String(err);
    return {
      ok: false,
      message: `撤销失败，未改动主项目。详情：${detail.slice(0, 220)}`,
    };
  }
}

async function runSingleGateCommand(
  cwd: string,
  command: string,
  timeoutMs = 60_000,
): Promise<{ readonly passed: boolean; readonly logs: string; readonly skipped?: boolean }> {
  const trimmed = command.trim();
  if (!trimmed) {
    return { passed: true, logs: "未配置自动检查命令，跳过机械门禁。", skipped: true };
  }
  if (trimmed === "npm test" && !existsSync(join(cwd, "package.json"))) {
    return { passed: true, logs: "当前项目目录无 package.json，自动跳过默认 npm test 检查。", skipped: true };
  }
  return new Promise((resolve) => {
    const child = spawn(process.env.SHELL || "/bin/zsh", ["-lc", trimmed], {
      cwd,
      stdio: ["ignore", "pipe", "pipe"],
      detached: true,
    });
    let output = "";
    let timedOut = false;
    const timer = setTimeout(() => {
      timedOut = true;
      try {
        if (child.pid) process.kill(-child.pid, "SIGKILL");
      } catch {
        child.kill("SIGKILL");
      }
    }, timeoutMs);

    child.stdout.on("data", (d: Buffer) => {
      output += d.toString("utf8");
    });
    child.stderr.on("data", (d: Buffer) => {
      output += d.toString("utf8");
    });
    child.on("close", (code) => {
      clearTimeout(timer);
      const clipped = output.trim().slice(-3000);
      if (timedOut) {
        resolve({ passed: false, logs: `检查超时强杀（>${timeoutMs / 1000}秒）：\n${clipped}` });
        return;
      }
      resolve({
        passed: code === 0,
        logs: clipped || (code === 0 ? "检查命令退出码 0（通过）" : `退出码 ${code}`),
      });
    });
  });
}

/**
 * Gate commands are newline-separated. Each line runs in order; the first
 * failure stops the chain. This lets a project define e.g.
 *   npm test
 *   npm run build
 *   curl -f http://127.0.0.1:3000/health
 * without adding another config field.
 */
export async function runGateCommand(
  cwd: string,
  command: string,
  timeoutMs = 60_000,
): Promise<{ readonly passed: boolean; readonly logs: string; readonly skipped?: boolean }> {
  const commands = command
    .split(/\r?\n/)
    .map((line) => line.trim())
    .filter((line) => line.length > 0 && !line.startsWith("#"));

  if (commands.length === 0) {
    return { passed: true, logs: "未配置自动检查命令，跳过机械门禁。", skipped: true };
  }

  if (commands.length === 1) {
    return runSingleGateCommand(cwd, commands[0]!, timeoutMs);
  }

  const sections: string[] = [];
  const results: Array<{ passed: boolean; skipped?: boolean }> = [];
  for (const single of commands) {
    const result = await runSingleGateCommand(cwd, single, timeoutMs);
    results.push(result);
    sections.push(`$ ${single}\n${result.logs}`);
    if (!result.passed) break;
  }
  return {
    passed: results.every((result) => result.passed),
    logs: sections.join("\n\n"),
    skipped: results.length > 0 && results.every((result) => result.skipped),
  };
}

/** Inspect the committed diff from a base commit to the worktree's HEAD. */
export async function inspectChangesSince(
  workDir: string,
  baseHead: string,
): Promise<{ readonly changedFiles: string[]; readonly diffSummary: string; readonly fullDiff: string }> {
  try {
    const [names, stat, diff, status] = await Promise.all([
      exec("git", ["diff", "--name-only", baseHead, "HEAD"], { cwd: workDir, timeout: 8000 }),
      exec("git", ["diff", "--stat", baseHead, "HEAD"], { cwd: workDir, timeout: 8000 }),
      exec("git", ["diff", baseHead, "HEAD"], {
        cwd: workDir,
        timeout: 8000,
        maxBuffer: 2 * 1024 * 1024,
      }),
      exec("git", ["status", "--porcelain"], { cwd: workDir, timeout: 8000 }),
    ]);
    const changedFiles = names.stdout
      .split("\n")
      .map((line) => line.trim())
      .filter(Boolean);
    const untracked = status.stdout
      .split("\n")
      .filter((line) => line.startsWith("?? "))
      .map((line) => line.slice(3).trim());
    for (const file of untracked) {
      if (!changedFiles.includes(file)) changedFiles.push(file);
    }
    const snippets = untracked.slice(0, 5).map((rel) => {
      try {
        return `+++ 新增文件 ${rel}\n${readFileSync(join(workDir, rel), "utf8").slice(0, 1200)}`;
      } catch {
        return `+++ 新增文件 ${rel}`;
      }
    });
    const fullDiff = [diff.stdout.trim(), ...snippets].filter(Boolean).join("\n\n").slice(0, 12000);
    const diffSummary =
      stat.stdout.trim() ||
      (changedFiles.length > 0 ? `共改动 ${changedFiles.length} 个文件` : "工作区无文件改动");
    return { changedFiles, diffSummary, fullDiff };
  } catch {
    return { changedFiles: [], diffSummary: "无法读取合并后的 git diff", fullDiff: "" };
  }
}

/** Commit any remaining executor edits so the reviewed commit is the real candidate. */
export async function commitWorktreeChanges(
  workDir: string,
  message: string,
): Promise<string | null> {
  try {
    const { stdout: status } = await exec("git", ["status", "--porcelain"], {
      cwd: workDir,
      timeout: 8000,
    });
    if (status.trim()) {
      await exec("git", ["add", "-A"], { cwd: workDir, timeout: 8000 });
      await exec(
        "git",
        [
          "-c",
          "user.name=AI Workbench",
          "-c",
          "user.email=workbench@local",
          "commit",
          "-m",
          message,
        ],
        { cwd: workDir, timeout: 8000 },
      );
    }
    const { stdout: head } = await exec("git", ["rev-parse", "HEAD"], {
      cwd: workDir,
      timeout: 5000,
    });
    return head.trim() || null;
  } catch {
    return null;
  }
}

export async function worktreeHead(workDir: string): Promise<string | null> {
  try {
    const { stdout } = await exec("git", ["rev-parse", "HEAD"], {
      cwd: workDir,
      timeout: 5000,
    });
    return stdout.trim() || null;
  } catch {
    return null;
  }
}

/**
 * The approval gate: reviewed commit must still be HEAD, and the worktree must
 * be clean. Any later edit invalidates the blind review and machine gate.
 */
export async function reviewedWorktreeMatches(
  workDir: string,
  reviewedCommit: string,
): Promise<{ readonly ok: boolean; readonly message: string; readonly currentHead?: string }> {
  try {
    const { stdout: status } = await exec("git", ["status", "--porcelain"], {
      cwd: workDir,
      timeout: 8000,
    });
    if (status.trim()) {
      return {
        ok: false,
        message: "审查之后工作区又出现了未提交改动，审查已过期。请重新跑门禁和盲审。",
      };
    }
    const currentHead = await worktreeHead(workDir);
    if (!currentHead) {
      return { ok: false, message: "读不到待合并版本，无法确认审查的是不是同一版。" };
    }
    if (currentHead !== reviewedCommit) {
      return {
        ok: false,
        currentHead,
        message: `审查后代码又变了（审查版本 ${reviewedCommit.slice(0, 7)}，当前 ${currentHead.slice(0, 7)}）。旧 PASS 已过期，请重新验收。`,
      };
    }
    return { ok: true, message: "审查版本与待合并版本一致。", currentHead };
  } catch {
    return { ok: false, message: "无法核对待合并版本，已保护性阻止合并。" };
  }
}

/** Initialize/commit a workspace so code tasks can use isolated worktrees. */
export async function initGitWorkspace(
  workspacePath: string,
): Promise<{ readonly ok: boolean; readonly already: boolean; readonly message: string }> {
  if (!existsSync(workspacePath)) {
    return { ok: false, already: false, message: "当前项目目录不存在。" };
  }
  if (await isGitRepoWithHead(workspacePath)) {
    return { ok: true, already: true, message: "这个目录已经是 Git 仓库，可以直接开工。" };
  }
  try {
    if (!existsSync(join(workspacePath, ".git"))) {
      await exec("git", ["init"], { cwd: workspacePath, timeout: 10000 });
    }
    await exec("git", ["config", "user.name", "AI Workbench"], {
      cwd: workspacePath,
      timeout: 5000,
    });
    await exec("git", ["config", "user.email", "workbench@local"], {
      cwd: workspacePath,
      timeout: 5000,
    });
    await exec("git", ["add", "-A"], { cwd: workspacePath, timeout: 15000 });
    try {
      await exec("git", ["commit", "-m", "初始化 AI 工作台项目"], {
        cwd: workspacePath,
        timeout: 15000,
      });
    } catch {
      await exec("git", ["commit", "--allow-empty", "-m", "初始化 AI 工作台项目"], {
        cwd: workspacePath,
        timeout: 15000,
      });
    }
    return { ok: true, already: false, message: "已建好 Git 仓库并提交当前文件，现在可以开工了。" };
  } catch (error) {
    return {
      ok: false,
      already: false,
      message: `初始化 Git 失败：${error instanceof Error ? error.message.slice(0, 200) : String(error)}`,
    };
  }
}

/** git status --porcelain 里，哪些没提交的文件正好在这次要合并的清单里。 */
export function localClashes(porcelain: string, incoming: ReadonlyArray<string>): string[] {
  const want = new Set(incoming);
  const out: string[] = [];
  for (const line of porcelain.split("\n")) {
    if (line.trim().length === 0) continue;
    const path = line.slice(3).trim();
    const names = path.includes(" -> ") ? path.split(" -> ") : [path];
    for (const n of names) {
      const clean = n.replace(/^"|"$/g, "");
      if (want.has(clean) && !out.includes(clean)) out.push(clean);
    }
  }
  return out;
}
