import { describe, expect, it } from "vitest";

import type { TaskSession } from "./types";
import { addSkin, albumOf, boxStatus, drawSkin, EMPTY_WARDROBE, newSkins, readWardrobe, SKINS, TASKS_PER_BOX, type Wardrobe } from "./wardrobe";

const done = (n: number): TaskSession[] =>
  Array.from({ length: n }, (_, i) => ({
    id: `s${i}`,
    title: "x",
    category: "content",
    status: "done",
    reworkRound: 0,
    steps: [],
    createdAt: i,
    updatedAt: i,
  }));

describe("装扮盲盒", () => {
  it("见面送一个，之后每收下 10 个攒一个；删掉老任务不收回", () => {
    expect(boxStatus([], EMPTY_WARDROBE).boxes).toBe(1);
    expect(boxStatus(done(7), EMPTY_WARDROBE)).toMatchObject({ boxes: 1, toNext: 3 });
    expect(boxStatus(done(10), EMPTY_WARDROBE).boxes).toBe(2);
    const one = addSkin(EMPTY_WARDROBE, SKINS[0]!, 25);
    expect(boxStatus(done(25), one).boxes).toBe(2);
    expect(boxStatus([], one).boxes).toBe(2);
    // 问答不算收下
    expect(boxStatus(done(10).map((s) => ({ ...s, category: "chat" as const })), EMPTY_WARDROBE).boxes).toBe(1);
  });

  it("每次抽都是没抽过的，抽完就不再攒", () => {
    let w: Wardrobe = EMPTY_WARDROBE;
    const rolls = [0.99, 0.5, 0.01, 0.8, 0.3];
    let i = 0;
    const rand = () => rolls[i++ % rolls.length]!;
    for (let k = 0; k < SKINS.length; k += 1) {
      const s = drawSkin(w, rand)!;
      expect(w.owned.some((o) => o.id === s.id)).toBe(false);
      w = addSkin(w, s, 0);
    }
    expect(drawSkin(w, rand)).toBeNull();
    expect(boxStatus(done(500), w)).toMatchObject({ boxes: 0, toNext: null });
  });

  it("档次按 普通 70 / 稀有 25 / 传说 5 抽", () => {
    expect(drawSkin(EMPTY_WARDROBE, () => 0.1)!.tier).toBe("normal");
    expect(drawSkin(EMPTY_WARDROBE, () => 0.8)!.tier).toBe("rare");
    expect(drawSkin(EMPTY_WARDROBE, () => 0.97)!.tier).toBe("legend");
  });

  it("抽到顺手穿上；坏数据、重复、不认识的丢掉", () => {
    const w = addSkin(EMPTY_WARDROBE, SKINS[3]!, 12, 5);
    expect(w.wearing).toBe(SKINS[3]!.id);
    expect(readWardrobe({ owned: [{ id: "kraft" }, { id: "kraft" }, { id: "mist" }], wearing: "mist" })).toEqual({ owned: [{ id: "kraft", at: 0 }] });
    expect(readWardrobe("坏了")).toEqual({ owned: [] });
  });

  it("收集册按季排；出新一季时标出新到的", () => {
    const album = albumOf(addSkin(EMPTY_WARDROBE, SKINS[0]!, 0));
    expect(album[0]!.season.id).toBe(1);
    expect(album[0]!.skins).toHaveLength(8);
    expect(album[0]!.skins.filter((x) => x.owned)).toHaveLength(1);
    expect(album[0]!.skins.at(-1)!.skin.tier).toBe("legend");
    expect(newSkins([])).toEqual([]);
    expect(newSkins(SKINS.slice(0, 6).map((s) => s.id)).map((s) => s.id)).toEqual(SKINS.slice(6).map((s) => s.id));
    expect(TASKS_PER_BOX).toBe(10);
  });

  it("每套主题深浅两种下，字对底、按钮字对主色都 ≥ 4.5:1", () => {
    const lum = (hex: string) => {
      const c = [1, 3, 5].map((i) => parseInt(hex.slice(i, i + 2), 16) / 255).map((x) => (x <= 0.03928 ? x / 12.92 : ((x + 0.055) / 1.055) ** 2.4));
      return 0.2126 * c[0]! + 0.7152 * c[1]! + 0.0722 * c[2]!;
    };
    const ratio = (a: string, b: string) => {
      const [x, y] = [lum(a), lum(b)].sort((m, n) => n - m);
      return (x! + 0.05) / (y! + 0.05);
    };
    for (const skin of SKINS) {
      for (const p of [skin.light, skin.dark]) {
        for (const bg of [p.bg, p.side, p.card]) {
          expect(ratio(p.ink, bg), `${skin.name} 字`).toBeGreaterThanOrEqual(4.5);
          expect(ratio(p.muted, bg), `${skin.name} 灰字 ${p.muted} on ${bg}`).toBeGreaterThanOrEqual(4.5);
          expect(ratio(p.accent, bg), `${skin.name} 主色字 ${p.accent} on ${bg}`).toBeGreaterThanOrEqual(4.5);
        }
        expect(ratio(p.accentInk, p.accent), `${skin.name} 按钮字`).toBeGreaterThanOrEqual(4.5);
      }
    }
  });
});
