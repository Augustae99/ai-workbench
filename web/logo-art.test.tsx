import { renderToStaticMarkup } from "react-dom/server";
import { describe, expect, it } from "vitest";

import { AI_FAMILIES } from "../shared/ai-family";
import { providerForRunner, PROVIDER_LABEL, type ProviderKey } from "../shared/usage";
import { LogoArt, hasLogoArt } from "./LogoArt";

const PROVIDERS = Object.keys(PROVIDER_LABEL) as ProviderKey[];

describe("各家 AI 的二创 logo", () => {
  it("每家真 AI 都有自己的 logo；自定义和演示没有", () => {
    for (const p of PROVIDERS) {
      expect(hasLogoArt(p), p).toBe(p !== "custom" && p !== "demo");
    }
  });

  it("「你的 AI」清单里的每家都能画出 logo", () => {
    for (const family of AI_FAMILIES) {
      if (family.id === "custom") continue;
      const provider = providerForRunner(family.runners[0]!);
      expect(hasLogoArt(provider), family.id).toBe(true);
    }
  });

  it("画出来是一张手写的 SVG：不引用外部图片，带状态，会动", () => {
    for (const p of PROVIDERS) {
      if (!hasLogoArt(p)) continue;
      const html = renderToStaticMarkup(<LogoArt kind={p} px={40} state="working" />);
      expect(html.startsWith("<svg"), p).toBe(true);
      expect(html, p).toContain('data-state="working"');
      expect(html, p).toContain(`data-kind="${p}"`);
      expect(html, p).not.toMatch(/<image|href=|src=/);
      expect(html, p).toMatch(/class="l-/);
    }
  });

  it("不传状态时默认是空闲", () => {
    expect(renderToStaticMarkup(<LogoArt kind="kimi" px={28} />)).toContain('data-state="idle"');
  });

});
