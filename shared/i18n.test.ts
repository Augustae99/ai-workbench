import { describe, expect, it } from "vitest";

import { EN_PAIRS } from "./i18n-en";
import { hasEnglish, resolveLanguage, toEnglish, withReplyLanguage } from "./i18n";

describe("界面语言", () => {
  it("整句、带数字的句子、前后空白都能换", () => {
    expect(toEnglish("设置")).toBe("Settings");
    expect(toEnglish("  新任务 ")).toBe("  New task ");
    expect(toEnglish("搜到 3 条")).toBe("3 found");
    expect(toEnglish("第 4 关 · 过关")).toBe("Level 4 · cleared");
    expect(toEnglish("Hello")).toBe("Hello");
  });

  it("中间夹着的中文也再查一次表", () => {
    expect(toEnglish("在「工作」文件夹里干活")).toBe("Works in the “Work” folder");
    expect(toEnglish("已经 3 分 5 秒")).toBe("3m 5s so far");
  });

  it("用户自己的话（引号里、冒号后）原样搬，别的查不到就不换", () => {
    expect(toEnglish("删掉「读书会」？")).toBe("Delete “读书会”?");
    expect(toEnglish("正在做：写周报")).toBe("Working on: 写周报");
    // 「{0} 个」里的 {0} 不是用户的话，查不到就整句不换，免得半中半英。
    expect(toEnglish("随便什么 3 个")).toBe("随便什么 3 个");
  });

  it("钱和大数要算一下", () => {
    expect(toEnglish("6 分钱")).toBe("¥0.06");
    expect(toEnglish("1.5 万")).toBe("15k");
  });

  it("没收录的保持中文", () => {
    expect(toEnglish("一句没收录的话")).toBe("一句没收录的话");
    expect(hasEnglish("一句没收录的话")).toBe(false);
  });

  it("跟随系统：中文系统用中文，别的用英文", () => {
    expect(resolveLanguage("system", "zh-Hans-CN")).toBe("zh");
    expect(resolveLanguage("system", "en-US")).toBe("en");
    expect(resolveLanguage("system", "ja-JP")).toBe("en");
    expect(resolveLanguage("zh", "en-US")).toBe("zh");
    expect(resolveLanguage(undefined, undefined)).toBe("en");
  });

  it("英文界面时提醒 AI 用英文写，中文不加", () => {
    expect(withReplyLanguage("sys", "zh")).toBe("sys");
    expect(withReplyLanguage("sys", "en")).toContain("English");
  });

  it("对照表里的模板占位符两边对得上", () => {
    for (const [zh, en] of EN_PAIRS) {
      const a = [...zh.matchAll(/\{#?(\d)\}/g)].map((m) => m[1]).sort();
      const b = [...en.matchAll(/\{(\d)\}/g)].map((m) => m[1]).sort();
      expect(b, zh).toEqual(a);
      expect(/[㐀-鿿]/.test(en), en).toBe(false);
    }
  });
});
