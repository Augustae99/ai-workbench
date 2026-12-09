import { execFile } from "node:child_process";
import { existsSync, readFileSync, writeFileSync } from "node:fs";
import { homedir } from "node:os";
import { join } from "node:path";
import { promisify } from "node:util";

import { isSecretFile, mergeIgnore, safetyReport, type SafetyItem } from "../shared/safety";
import { readRawConfig, readRoles } from "./store";
import { initGitWorkspace, isGitRepoWithHead } from "./worktree";

const exec = promisify(execFile);

/** 会被放进副本（Git 里记着）的、名字像放密码的文件。 */
async function trackedSecrets(folder: string): Promise<string[]> {
  try {
    const { stdout } = await exec("git", ["ls-files", "-z"], { cwd: folder, timeout: 8000, maxBuffer: 16 * 1024 * 1024 });
    return stdout.split("\0").filter((f) => f && isSecretFile(f));
  } catch {
    return [];
  }
}

export async function gatherSafety(): Promise<SafetyItem[]> {
  const folder = readRawConfig().workspacePath;
  const exists = Boolean(folder) && existsSync(folder);
  const isGit = exists && (await isGitRepoWithHead(folder));
  return safetyReport({
    folder,
    home: homedir(),
    folderExists: exists,
    protectedByCopy: isGit,
    exposedSecrets: isGit ? await trackedSecrets(folder) : [],
    writers: readRoles()
      .filter((r) => r.enabled && r.writable)
      .map((r) => r.name),
  });
}

function writeIgnore(folder: string) {
  const file = join(folder, ".gitignore");
  const before = existsSync(file) ? readFileSync(file, "utf8") : "";
  const after = mergeIgnore(before);
  if (after !== before) writeFileSync(file, after);
}

/** 开启副本保护：先把私密文件写进 .gitignore，再建 Git 并提交现有文件。 */
export async function protectWorkspace(folder: string) {
  if (folder && existsSync(folder) && !(await isGitRepoWithHead(folder))) writeIgnore(folder);
  return initGitWorkspace(folder);
}

/** 把已经放进副本的私密文件挡出去：文件本身不删，只是不再进副本。 */
export async function hideSecrets(folder: string): Promise<{ ok: boolean; message: string }> {
  if (!(await isGitRepoWithHead(folder))) return { ok: false, message: "先开启副本保护。" };
  const files = await trackedSecrets(folder);
  if (files.length === 0) return { ok: true, message: "没有需要挡的文件。" };
  // 只提交这次的两样改动：如果你自己已经暂存了别的东西，先不动，免得混进同一次提交。
  const { stdout: staged } = await exec("git", ["diff", "--cached", "--name-only"], { cwd: folder, timeout: 8000 });
  if (staged.trim()) return { ok: false, message: "你的项目里有准备提交但还没提交的改动，先处理完再点一次。" };
  try {
    writeIgnore(folder);
    await exec("git", ["rm", "--cached", "--quiet", "--", ...files], { cwd: folder, timeout: 10000 });
    await exec("git", ["add", "--", ".gitignore"], { cwd: folder, timeout: 8000 });
    await exec("git", ["commit", "--quiet", "-m", "AI 工作台：私密文件不放进副本"], {
      cwd: folder,
      timeout: 15000,
    });
    return { ok: true, message: `已经把 ${files.length} 个文件挡在副本外面，文件本身还在。` };
  } catch (error) {
    return { ok: false, message: `没弄好：${error instanceof Error ? error.message.slice(0, 160) : String(error)}` };
  }
}
