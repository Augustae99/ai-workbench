import type { TaskSession } from "../shared/types";

/** Legacy sessions may not have workspacePath; infer it from their worktree path. */
export function inferSessionWorkspacePath(session: TaskSession): string | undefined {
  const explicit = session.workspacePath?.trim();
  if (explicit) return explicit;
  const worktree = session.worktreePath;
  if (!worktree) return undefined;
  const marker = "/.workbench-worktrees/";
  const index = worktree.indexOf(marker);
  return index > 0 ? worktree.slice(0, index) : undefined;
}

/** Build a follow-up prompt from the original request + the reviewer's rejection. */
export function buildReworkPrompt(session: TaskSession): string | null {
  const userStep = session.steps.find((step) => step.kind === "user");
  const receipt = [...session.steps].reverse().find((step) => step.kind === "receipt")?.receipt;
  if (!userStep || !receipt || receipt.reviewVerdict !== "REJECT") return null;
  const original = userStep.content.trim();
  const feedback = receipt.reviewNote.trim();
  if (!original || !feedback) return null;
  return [
    original,
    "",
    "---",
    "上一轮被质检官打回，请只按下面意见返修，不要扩大范围：",
    feedback.slice(0, 3000),
    "",
    "完成后补齐测试和说明，门禁必须通过。",
  ].join("\n");
}
