import { describe, expect, it } from "vitest";

import { clearedLine, questLine, questProgress, weekStart } from "./quest";

const s = (status: "done" | "waiting_approval", at: number, category: "code" | "chat" = "code") => ({ status, category, updatedAt: at });

describe("轻量闯关", () => {
  const now = new Date(2026, 11, 9, 15, 0).getTime(); // 周三
  it("每收下一个算一关，闲聊和没收下的不算；这周单独数", () => {
    const p = questProgress([s("done", now), s("done", now - 10 * 864e5), s("waiting_approval", now), s("done", now, "chat")], now);
    expect(p).toMatchObject({ cleared: 2, thisWeek: 1, title: null, toNext: 3, nextTitle: "上手了" });
    expect(questLine(p)).toBe("已过 2 关 · 这周 1 关");
    expect(clearedLine(p)).toBe("通过第 2 关");
  });
  it("落在里程碑上给称号；一关没过时侧边栏不显示", () => {
    const p = questProgress([s("done", now)], now);
    expect(clearedLine(p)).toBe("通过第 1 关 · 解锁「新手村毕业」");
    expect(questLine(questProgress([], now))).toBeNull();
  });
  it("这周从周一 0 点算", () => {
    expect(new Date(weekStart(now)).getDay()).toBe(1);
    expect(new Date(weekStart(now)).getDate()).toBe(7);
  });
});

describe("这条是第几关", () => {
  it("按收下的先后数；没收下的不算", async () => {
    const { levelOf } = await import("./quest");
    const list = [
      { id: "a", status: "done" as const, category: "code" as const, updatedAt: 10 },
      { id: "b", status: "done" as const, category: "code" as const, updatedAt: 30 },
      { id: "c", status: "waiting_approval" as const, category: "code" as const, updatedAt: 20 },
    ];
    expect(levelOf(list, "a")?.cleared).toBe(1);
    expect(levelOf(list, "a")?.title).toBe("新手村毕业");
    expect(levelOf(list, "b")?.cleared).toBe(2);
    expect(levelOf(list, "c")).toBeNull();
  });
});

describe("经验条", () => {
  it("从上一个称号走向下一个", async () => {
    const { rankBar } = await import("./quest");
    expect(rankBar(0)).toMatchObject({ rank: "新人", nextRank: "新手村毕业", progress: 0, toNext: 1 });
    expect(rankBar(7)).toMatchObject({ rank: "上手了", nextRank: "熟练工", toNext: 3 });
    expect(rankBar(7).progress).toBeCloseTo(0.4);
    expect(rankBar(120)).toMatchObject({ rank: "传奇队长", nextRank: null, progress: 1 });
  });
});
