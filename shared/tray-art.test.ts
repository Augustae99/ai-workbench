import { describe, expect, it } from "vitest";

import { trayBitmap, trayFrame, trayTitle } from "./tray-art";

function alphaAt(art: ReturnType<typeof trayBitmap>, x: number, y: number) {
  return art.bgra[(y * art.width + x) * 4 + 3]!;
}

describe("菜单栏图标", () => {
  it("视网膜尺寸 36×36，只用透明度（模板图）", () => {
    const art = trayBitmap(-1, 2);
    expect(art.width).toBe(36);
    expect(art.bgra.length).toBe(36 * 36 * 4);
    let colored = 0;
    let opaque = 0;
    for (let i = 0; i < art.bgra.length; i += 4) {
      colored += art.bgra[i]! + art.bgra[i + 1]! + art.bgra[i + 2]!;
      if (art.bgra[i + 3]! > 0) opaque += 1;
    }
    expect(colored).toBe(0);
    expect(opaque).toBeGreaterThan(150);
    expect(alphaAt(art, 0, 0)).toBe(0);
  });

  it("跳起来的那颗圆点更大", () => {
    const still = trayBitmap(-1, 2);
    const hop = trayBitmap(0, 2);
    const sum = (a: ReturnType<typeof trayBitmap>) => a.bgra.reduce((n, v, i) => (i % 4 === 3 ? n + v : n), 0);
    expect(sum(hop)).toBeGreaterThan(sum(still));
  });

  it("干活一直波浪，空闲偶尔动一下，等你时中间那颗闪", () => {
    expect([0, 1, 2, 3].map((t) => trayFrame("working", t))).toEqual([0, 1, 2, 0]);
    const idle = Array.from({ length: 20 }, (_, t) => trayFrame("idle", t));
    expect(idle.filter((f) => f >= 0).length).toBe(3);
    expect([0, 1].map((t) => trayFrame("waiting", t))).toEqual([1, -1]);
  });

  it("有事等你才显示数字", () => {
    expect(trayTitle(0)).toBe("");
    expect(trayTitle(2)).toBe(" 2");
    expect(trayTitle(12)).toBe(" 9+");
  });
});
