/**
 * 工作区：你自己建几个（工作、读书会、生活…），每个有颜色，也可以有自己的项目文件夹。
 * 切到哪个，新派的活就放在哪里，AI 也在那个文件夹里干活。
 * 自带两格：「工作」（老任务都在这，用设置里的项目文件夹）和「临时」（随手问的，不改文件，7 天后自己归档）。
 */
import type { TaskSession } from "./types";

export const MAIN_ID = "main";
export const SCRATCH_ID = "scratch";
export const MAX_WORKSPACES = 8;
export const SCRATCH_ARCHIVE_DAYS = 7;

export const WORKSPACE_COLORS = ["blue", "amber", "green", "pink", "purple", "teal"] as const;
export type WorkspaceColor = (typeof WORKSPACE_COLORS)[number];

export interface Workspace {
  readonly id: string;
  readonly name: string;
  readonly color: WorkspaceColor;
  /** null：用设置里的项目文件夹。 */
  readonly folder: string | null;
}

export const MAIN_DEFAULT: Workspace = { id: MAIN_ID, name: "工作", color: "blue", folder: null };
export const SCRATCH: Workspace = { id: SCRATCH_ID, name: "临时", color: "teal", folder: null };

export function isWorkspaceColor(value: unknown): value is WorkspaceColor {
  return typeof value === "string" && (WORKSPACE_COLORS as ReadonlyArray<string>).includes(value);
}

/** 名字：去掉首尾空白，最多 12 个字；空的不收。 */
export function cleanWorkspaceName(raw: unknown): string | null {
  if (typeof raw !== "string") return null;
  const name = raw.replace(/\s+/g, " ").trim().slice(0, 12);
  return name || null;
}

/** 存下来的（只有「工作」和你建的）+ 自带的「临时」排最后。坏数据丢掉。 */
export function allWorkspaces(stored: ReadonlyArray<unknown>): Workspace[] {
  const seen = new Set<string>();
  const clean: Workspace[] = [];
  for (const raw of Array.isArray(stored) ? stored : []) {
    const w = raw as Partial<Workspace>;
    const name = cleanWorkspaceName(w?.name);
    if (typeof w?.id !== "string" || !name || w.id === SCRATCH_ID || seen.has(w.id)) continue;
    seen.add(w.id);
    clean.push({
      id: w.id,
      name,
      color: isWorkspaceColor(w.color) ? w.color : "blue",
      folder: typeof w.folder === "string" && w.folder.trim() ? w.folder.trim() : null,
    });
  }
  const main = clean.find((w) => w.id === MAIN_ID) ?? MAIN_DEFAULT;
  const rest = clean.filter((w) => w.id !== MAIN_ID).slice(0, MAX_WORKSPACES - 1);
  return [main, ...rest, SCRATCH];
}

/** 下一个没人用的颜色，都用过了就从头来。 */
export function nextColor(list: ReadonlyArray<Workspace>): WorkspaceColor {
  const used = new Set(list.filter((w) => w.id !== SCRATCH_ID).map((w) => w.color));
  return WORKSPACE_COLORS.find((c) => !used.has(c)) ?? WORKSPACE_COLORS[list.length % WORKSPACE_COLORS.length]!;
}

/** 任务在哪个工作区：没写的（老任务）和工作区被删掉的，都算「工作」。 */
export function workspaceOf(session: TaskSession, known?: ReadonlyArray<Workspace>): string {
  const id = session.workspaceId ?? MAIN_ID;
  if (known && !known.some((w) => w.id === id)) return MAIN_ID;
  return id;
}

/** 这个工作区干活用的文件夹。 */
export function workspaceFolder(ws: Workspace | undefined, defaultFolder: string): string {
  return ws?.folder ?? defaultFolder;
}

/** 「临时」里只回答和写东西，不改文件。 */
export function filesAllowedIn(workspaceId: string): boolean {
  return workspaceId !== SCRATCH_ID;
}

/** 「临时」里过了 7 天、已经停下的活，自己收进归档（等你收下的、置顶的、在干的不动）。 */
export function scratchExpired(session: TaskSession, now: number): boolean {
  if ((session.workspaceId ?? MAIN_ID) !== SCRATCH_ID) return false;
  if (session.pinned || session.status === "running" || session.status === "waiting_approval") return false;
  return now - session.updatedAt > SCRATCH_ARCHIVE_DAYS * 24 * 60 * 60 * 1000;
}

/** 左边列表只看这个工作区的；临时里过期的当成归档。 */
export function sessionsIn(
  sessions: ReadonlyArray<TaskSession>,
  workspaceId: string,
  known: ReadonlyArray<Workspace>,
  now: number,
): TaskSession[] {
  return sessions
    .filter((s) => workspaceOf(s, known) === workspaceId)
    .map((s) => (!s.archived && scratchExpired(s, now) ? { ...s, archived: true } : s));
}

/** 每个工作区有几条等你看的：切换条上没选中的那格亮一个小点。 */
export function waitingByWorkspace(
  sessions: ReadonlyArray<TaskSession>,
  known: ReadonlyArray<Workspace>,
): Record<string, number> {
  const out: Record<string, number> = {};
  for (const s of sessions) {
    if (s.archived || s.status !== "waiting_approval") continue;
    const id = workspaceOf(s, known);
    out[id] = (out[id] ?? 0) + 1;
  }
  return out;
}

/** 新建的工作区用的 id。 */
export function makeWorkspaceId(): string {
  return `ws-${Date.now().toString(36)}${Math.random().toString(36).slice(2, 6)}`;
}
