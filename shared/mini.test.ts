import { describe, expect, it } from "vitest";

import { MINI_SIZE, miniPlacement, miniView } from "./mini";
import type { TaskSession } from "./types";

const task = (p: Partial<TaskSession>): TaskSession => ({
  id: "s",
  title: "活",
  category: "content",
  status: "done",
  reworkRound: 0,
  steps: [],
  createdAt: 0,
  updatedAt: 100,
  ...p,
});
const writeRelay = { mode: "write" as const, leadId: "lead", leadName: "总控", result: "正文", pieces: [] };
const gifts = { opened: new Set<string>(), since: 0, enabled: true };

describe("桌面小面板", () => {
  it("没事时就是输入框", () => {
    expect(miniView([task({})], [], 200, gifts)).toEqual({ kind: "idle" });
  });

  it("先说礼盒，再说卡住的，再说在干的", () => {
    const running = task({ id: "r", status: "running", title: "在干的" });
    const waiting = task({ id: "w", status: "waiting_approval", title: "写好的", relay: writeRelay, updatedAt: 150 });
    const paused = task({ id: "p", status: "paused", title: "卡住的", updatedAt: 120 });
    expect(miniView([running, waiting, paused], [], 200, gifts)).toMatchObject({ kind: "gift", id: "w", more: 1 });
    expect(miniView([running, waiting, paused], [], 200, { ...gifts, opened: new Set(["w"]) })).toMatchObject({ kind: "stuck", id: "p" });
    expect(miniView([running], [], 200, gifts)).toMatchObject({ kind: "working", id: "r", text: "准备开工", more: 0 });
  });

  it("关了礼盒就不弹；归档的、一天前卡住的不提", () => {
    const waiting = task({ id: "w", status: "waiting_approval", relay: writeRelay });
    expect(miniView([waiting], [], 200, { ...gifts, enabled: false })).toEqual({ kind: "idle" });
    expect(miniView([task({ status: "paused", archived: true })], [], 200, gifts)).toEqual({ kind: "idle" });
    expect(miniView([task({ status: "paused", updatedAt: 0 })], [], 2 * 24 * 60 * 60 * 1000, gifts)).toEqual({ kind: "idle" });
  });
});

describe("小面板放哪", () => {
  const screen = { x: 0, y: 25, width: 1440, height: 850 };
  it("第一次放在主屏幕底部正中", () => {
    expect(miniPlacement({}, [screen], screen)).toEqual({ x: (1440 - MINI_SIZE.width) / 2, y: 25 + 850 - MINI_SIZE.height - 12 });
  });
  it("记得上次拖到的地方，超出边的拉回来", () => {
    expect(miniPlacement({ x: 100, y: 200 }, [screen], screen)).toEqual({ x: 100, y: 200 });
    expect(miniPlacement({ x: 1200, y: 200 }, [screen], screen)).toEqual({ x: 1440 - MINI_SIZE.width, y: 200 });
  });
  it("拔掉的显示器上的位置不用，回到主屏幕", () => {
    expect(miniPlacement({ x: 2000, y: 200 }, [screen], screen).x).toBe((1440 - MINI_SIZE.width) / 2);
  });
});
