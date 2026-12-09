import { describe, expect, it } from "vitest";

import type { TaskSession } from "./types";
import {
  allWorkspaces,
  cleanWorkspaceName,
  filesAllowedIn,
  nextColor,
  scratchExpired,
  sessionsIn,
  waitingByWorkspace,
  workspaceFolder,
  workspaceOf,
} from "./workspaces";

const DAY = 24 * 60 * 60 * 1000;
function task(id: string, patch: Partial<TaskSession> = {}): TaskSession {
  return { id, title: id, category: "content", status: "done", reworkRound: 0, steps: [], createdAt: 0, updatedAt: 0, ...patch };
}

describe("工作区", () => {
  it("自带「工作」排第一、「临时」排最后；坏数据丢掉", () => {
    const list = allWorkspaces([
      { id: "ws-a", name: "读书会", color: "amber", folder: "/x" },
      { id: "ws-a", name: "重复", color: "green" },
      { id: "scratch", name: "冒充临时" },
      { id: "ws-b", name: "", color: "pink" },
      { id: "ws-c", name: "生活", color: "nope" },
      null,
    ]);
    expect(list.map((w) => [w.id, w.name, w.color])).toEqual([
      ["main", "工作", "blue"],
      ["ws-a", "读书会", "amber"],
      ["ws-c", "生活", "blue"],
      ["scratch", "临时", "teal"],
    ]);
    expect(allWorkspaces([{ id: "main", name: "上班", color: "green", folder: null }])[0]).toMatchObject({ name: "上班", color: "green" });
  });

  it("名字最多 12 个字；颜色挑没用过的", () => {
    expect(cleanWorkspaceName("  读  书会 ")).toBe("读 书会");
    expect(cleanWorkspaceName("一二三四五六七八九十一二三")).toHaveLength(12);
    expect(cleanWorkspaceName(" ")).toBeNull();
    expect(nextColor(allWorkspaces([{ id: "ws-a", name: "a", color: "amber" }]))).toBe("green");
  });

  it("任务归哪：没写的、工作区没了的都算「工作」", () => {
    const list = allWorkspaces([{ id: "ws-a", name: "a", color: "amber" }]);
    expect(workspaceOf(task("1"), list)).toBe("main");
    expect(workspaceOf(task("2", { workspaceId: "ws-a" }), list)).toBe("ws-a");
    expect(workspaceOf(task("3", { workspaceId: "ws-gone" }), list)).toBe("main");
    expect(workspaceFolder(list[1], "/default")).toBe("/default");
    expect(workspaceFolder({ ...list[1]!, folder: "/club" }, "/default")).toBe("/club");
    expect([filesAllowedIn("main"), filesAllowedIn("scratch")]).toEqual([true, false]);
  });

  it("「临时」里放了 7 天、已经停下的，当成归档；等你收下、置顶、在干的不动", () => {
    const now = 30 * DAY;
    const old = { workspaceId: "scratch", updatedAt: now - 8 * DAY };
    expect(scratchExpired(task("a", old), now)).toBe(true);
    expect(scratchExpired(task("b", { ...old, status: "waiting_approval" }), now)).toBe(false);
    expect(scratchExpired(task("c", { ...old, pinned: true }), now)).toBe(false);
    expect(scratchExpired(task("d", { ...old, workspaceId: undefined }), now)).toBe(false);
    expect(scratchExpired(task("e", { workspaceId: "scratch", updatedAt: now - DAY }), now)).toBe(false);

    const list = allWorkspaces([]);
    const shown = sessionsIn([task("a", old), task("x"), task("y", { workspaceId: "scratch", updatedAt: now })], "scratch", list, now);
    expect(shown.map((s) => [s.id, Boolean(s.archived)])).toEqual([
      ["a", true],
      ["y", false],
    ]);
  });

  it("每个工作区有几条等你收下（归档的不算）", () => {
    const list = allWorkspaces([{ id: "ws-a", name: "a", color: "amber" }]);
    expect(
      waitingByWorkspace(
        [
          task("1", { status: "waiting_approval" }),
          task("2", { status: "waiting_approval", workspaceId: "ws-a" }),
          task("3", { status: "waiting_approval", workspaceId: "ws-a", archived: true }),
          task("4", { workspaceId: "ws-a" }),
        ],
        list,
      ),
    ).toEqual({ main: 1, "ws-a": 1 });
  });
});
