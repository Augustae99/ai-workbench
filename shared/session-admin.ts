/**
 * 任务的小整理：改名、归档、删除。规则都在这里，界面和服务器共用。
 */
import type { TaskSession } from "./types";

/** 改名：去掉首尾空白、把连续空白并成一个，最长 40 个字；空的不行。 */
export function cleanTitle(input: unknown): string | null {
  if (typeof input !== "string") return null;
  const text = input.replace(/\s+/g, " ").trim();
  if (!text) return null;
  return [...text].slice(0, 40).join("");
}

/** 在干的活不能归档、不能删（先停下）。 */
export function canTidy(session: Pick<TaskSession, "status">): boolean {
  return session.status !== "running";
}

/** 删除前那句提醒：等你收下的会连没收下的改动一起扔掉。 */
export function deleteWarning(session: Pick<TaskSession, "status" | "worktreePath">): string {
  if (session.status === "waiting_approval" && session.worktreePath) return "还没收下的改动也会一起扔掉，删了找不回来。";
  return "删了找不回来。";
}
