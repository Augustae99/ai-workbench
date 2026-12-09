import { describe, expect, it } from "vitest";

import { canOpenDirectly, deliveryFor, deliveryLine, findHowTo, mainFile, previewFile, previewOf, resolveInProject, resultRoot, withoutHowTo } from "./delivery";
import type { TaskSession } from "./types";

const base: TaskSession = {
  id: "s",
  title: "语音小助手",
  category: "code",
  status: "waiting_approval",
  reworkRound: 0,
  createdAt: 1,
  updatedAt: 1,
  workspacePath: "/Users/me/项目/我的网站",
  touchedFiles: ["web/VoiceInput.tsx", "shared/voice.ts"],
  steps: [
    {
      id: "a",
      kind: "summary",
      title: "汇总",
      content: "语音小助手做好了。\n**怎么看到**：打开首页，输入框右边多了一个麦克风按钮。",
      status: "pass",
      at: 1,
    },
  ],
};

describe("做完以后东西在哪", () => {
  it("找出「怎么看到」那一行，正文里去掉", () => {
    expect(findHowTo(base.steps[0]!.content)).toBe("打开首页，输入框右边多了一个麦克风按钮。");
    expect(withoutHowTo(base.steps[0]!.content)).toBe("语音小助手做好了。");
    expect(findHowTo("没有这一行")).toBeNull();
  });

  it("等你收下时：还在副本里，收下后放进哪个文件夹", () => {
    const d = deliveryFor(base);
    expect(d).toMatchObject({ kind: "files", placed: false, folderName: "我的网站" });
    expect(deliveryLine(d)).toBe("改好了 2 个文件，现在还放在副本里；你点「收下」后会放进「我的网站」文件夹。");
  });

  it("收下后：已经放进去；改的是工作台自己要说明得重新安装", () => {
    const done = { ...base, status: "done" as const, merged: true, deliveredFiles: ["web/VoiceInput.tsx"] };
    expect(deliveryLine(deliveryFor(done))).toBe("已经放进「我的网站」文件夹，改了 1 个文件。");
    expect(deliveryLine(deliveryFor(done, { selfUpdate: true }))).toContain("重新打包安装");
  });

  it("写东西的活：成果就是文字", () => {
    const d = deliveryFor({ ...base, category: "content", status: "done" });
    expect(d.kind).toBe("text");
    expect(deliveryLine(d)).toContain("复制");
  });
});

describe("只打开项目文件夹里的东西", () => {
  it("相对路径拼到项目里；绝对路径和 .. 一律不收", () => {
    
    expect(resolveInProject("/Users/me/site/", "web/a.tsx")).toBe("/Users/me/site/web/a.tsx");
    expect(resolveInProject("/Users/me/site", null)).toBe("/Users/me/site");
    expect(resolveInProject("/Users/me/site", "../secret")).toBeNull();
    expect(resolveInProject("/Users/me/site", "web/../../x")).toBeNull();
    expect(resolveInProject("/Users/me/site", "/etc/passwd")).toBeNull();
    expect(resolveInProject("relative", "a")).toBeNull();
  });
});

describe("打开成果", () => {
  it("挑最值得看的文件：文档网页优先，测试和 README 靠后，程序文件不算", () => {
    expect(mainFile(["src/a.ts", "README.md", "docs/新手指南.md"])).toBe("docs/新手指南.md");
    expect(mainFile(["site/index.html", "docs/a.md"])).toBe("site/index.html");
    expect(mainFile(["src/a.ts", "run.sh"])).toBeNull();
    expect(canOpenDirectly("a.command")).toBe(false);
    expect(canOpenDirectly("报告.PDF")).toBe(true);
  });

  it("副本只认项目里 .workbench-worktrees 下面的那一层", () => {
    expect(resultRoot("/p", null)).toBe("/p");
    expect(resultRoot("/p/", "/p/.workbench-worktrees/abc")).toBe("/p/.workbench-worktrees/abc");
    expect(resultRoot("/p", "/etc")).toBeNull();
    expect(resultRoot("/p", "/p/.workbench-worktrees/../x")).toBeNull();
    expect(resultRoot("/p", "/p/.workbench-worktrees/a/b")).toBeNull();
    expect(resultRoot("relative", null)).toBeNull();
  });
});

describe("结果卡里直接看一眼", () => {
  it("网页优先，其次图片；程序文件不预览", () => {
    expect(previewFile(["server/api.ts", "public/logo.png", "public/index.html"])).toBe("public/index.html");
    expect(previewFile(["server/api.ts", "docs/shot.png"])).toBe("docs/shot.png");
    expect(previewFile(["server/api.ts", "tests/fixture.html"])).toBeNull();
    expect(previewOf("a.svg")).toEqual({ kind: "image", mime: "image/svg+xml" });
    expect(previewOf("a.ts")).toBeNull();
  });
});
