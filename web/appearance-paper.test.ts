import { describe, expect, it } from "vitest";

import { APPEARANCE_PRESETS, DEFAULT_APPEARANCE } from "./appearance";

function lum(hex: string) {
  const v = [1, 3, 5].map((i) => parseInt(hex.slice(i, i + 2), 16) / 255).map((c) => (c <= 0.03928 ? c / 12.92 : ((c + 0.055) / 1.055) ** 2.4));
  return 0.2126 * v[0]! + 0.7152 * v[1]! + 0.0722 * v[2]!;
}
function ratio(a: string, b: string) {
  const [x, y] = [lum(a), lum(b)].sort((p, q) => q - p);
  return (x! + 0.05) / (y! + 0.05);
}

describe("纸面黑白（学 Ian 的审美）", () => {
  it("是默认样子，排在第一个", () => {
    expect(DEFAULT_APPEARANCE.preset).toBe("paper");
    expect(APPEARANCE_PRESETS[0]!.id).toBe("paper");
  });

  it("只用黑白灰，主色在深浅两种底上都清楚", () => {
    for (const mode of ["light", "dark"] as const) {
      const p = APPEARANCE_PRESETS[0]![mode];
      expect(ratio(p.accent, p.background)).toBeGreaterThanOrEqual(4.5);
      expect(ratio(p.foreground, p.background)).toBeGreaterThanOrEqual(4.5);
    }
  });
});
