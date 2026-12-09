import { describe, expect, it } from "vitest";

import {
  EXTERNAL_MARK,
  boardMarkdown,
  boardSummary,
  cleanDecisions,
  externalHandoff,
  pickKeyFiles,
  recordApproved,
  recordExternal,
} from "./board";
import type { TaskSession, Whiteboard } from "./types";

const base: Whiteboard = {
  rules: ["不删测试"],
  decisions: ["MVP 先用 3 角色闭环，代码任务统一在独立复印件（worktree）里改", "用 TypeScript"],
  files: [],
  updatedAt: 0,
  projectPath: "/p",
};

function session(id: string, title: string, remaining = "补文档", next = "跑一遍评测"): TaskSession {
  return {
    id,
    title,
    category: "code",
    status: "done",
    reworkRound: 0,
    createdAt: 0,
    updatedAt: 0,
    steps: [
      {
        id: "h",
        kind: "handoff",
        title: "交接单",
        content: "",
        status: "info",
        at: 0,
        handoff: {
          changedFiles: ["web/App.tsx"],
          diffSummary: "",
          gatePassed: true,
          gateLogs: "",
          goal: `**${title}**`,
          decisions: "沿用现有组件",
          remaining,
          nextStep: next,
        },
      },
    ],
  };
}

describe("pickKeyFiles", () => {
  it("去掉安装包、图片、锁文件和构建产物，说明文件排前面", () => {
    const files = pickKeyFiles([
      "release/AI-0.1.dmg",
      "build/icon.png",
      "package-lock.json",
      "benchmark/results/a.json",
      "web/App.tsx",
      "README.md",
      "package.json",
    ]);
    expect(files).toEqual(["README.md", "package.json", "web/App.tsx"]);
  });
});

describe("recordApproved", () => {
  it("批准后记一条做完 + 下一步，新的在前、同一单不重复、最多 8 条", () => {
    let board = base;
    for (let i = 0; i < 10; i += 1) board = recordApproved(board, session(`s${i}`, `任务${i}`), 1000 + i);
    board = recordApproved(board, session("s9", "任务9", "无", "请质检官盲审\n上线"), 2000);
    expect(board.done).toHaveLength(8);
    expect(board.done?.[0]).toMatchObject({ sessionId: "s9", goal: "任务9", files: ["web/App.tsx"] });
    expect(board.done?.filter((d) => d.sessionId === "s9")).toHaveLength(1);
    expect(board.open).toEqual(["上线"]);
  });
});

describe("boardMarkdown", () => {
  it("给 AI 的版本有规矩、没做完、最近做完，不发过时的默认决定", () => {
    const board = recordApproved(base, session("a", "加登录"), Date.UTC(2026, 11, 6));
    const md = boardMarkdown(board);
    expect(md).toContain("## 规矩（必须遵守）\n- 不删测试");
    expect(md).toContain("## 还没做完 / 下一步\n- 补文档\n- 跑一遍评测");
    expect(md).toContain("### 加登录");
    expect(md).toContain("- 用 TypeScript");
    expect(md).not.toContain("MVP 先用 3 角色");
  });

  it("超出字数时自动压缩，永远不超过上限", () => {
    let board: Whiteboard = {
      ...base,
      projectNotes: { file: "README.md", text: "说明".repeat(900) },
      files: Array.from({ length: 200 }, (_, i) => `src/file-${i}.ts`),
    };
    for (let i = 0; i < 8; i += 1) board = recordApproved(board, session(`s${i}`, `任务${i}`.repeat(8)), i);
    const md = boardMarkdown(board, 1200);
    expect(md.length).toBeLessThanOrEqual(1200);
    expect(md).toContain("## 规矩（必须遵守）");
  });
});

describe("boardSummary", () => {
  it("给人看的版本只有几句话", () => {
    const board = recordApproved(
      { ...base, projectNotes: { file: "README.md", text: "# AI 工作台\n\n本地多 Agent 调度台，桌面和网页同一套代码。" } },
      session("a", "加登录"),
      0,
    );
    const summary = boardSummary(board, 5 * 60000);
    expect(summary.about).toBe("AI 工作台");
    expect(summary.lastDone).toBe("5 分钟前：加登录");
    expect(summary.next).toBe("补文档");
    expect(summary.watch).toBe("不删测试");
  });

  it("项目说明太短时，做过活就用文件夹名，不说「还没有项目说明」", () => {
    const board = recordApproved(
      { ...base, projectPath: "/Users/me/demo-app", projectNotes: { file: "README.md", text: "# demo" } },
      session("a", "加登录"),
      0,
    );
    expect(boardSummary(board, 0).about).toBe("项目「demo-app」");
    expect(boardSummary({ ...base, projectNotes: undefined }, 0).about).toContain("还没有项目说明");
  });

  it("清理过时默认决定", () => {
    expect(cleanDecisions(base.decisions)).toEqual(["用 TypeScript"]);
  });
});

describe("带去别的 AI 接着做（比如 Muse）", () => {
  it("复制出去的内容带白板、这次的活和交接格式", () => {
    const text = externalHandoff({ ...base, rules: ["不要删测试"] }, "想 5 个小红书标题");
    expect(text).toContain("不要删测试");
    expect(text).toContain("想 5 个小红书标题");
    expect(text).toContain(EXTERNAL_MARK);
    expect(text).toContain("还剩什么");
  });

  it("贴回来的回答按「交接」记到白板：做了什么、关键决定、还剩什么", () => {
    const reply = `标题如下……\n${EXTERNAL_MARK}\n做了什么：写了 5 个标题\n关键决定：口语化，不用感叹号\n还剩什么：挑一个；配封面图`;
    const board = recordExternal(base, { ai: "Muse", task: "想 5 个小红书标题", reply }, 1000);
    const entry = board.done?.[0];
    expect(entry?.title).toBe("在 Muse 里：想 5 个小红书标题");
    expect(entry?.goal).toBe("写了 5 个标题");
    expect(entry?.decisions).toBe("口语化，不用感叹号");
    expect(board.open).toEqual(["挑一个", "配封面图"]);
    expect(boardMarkdown(board)).toContain("在 Muse 里");
  });

  it("挤成一行的交接也能分开", () => {
    const board = recordExternal(base, { ai: "Muse", task: "", reply: `${EXTERNAL_MARK} 做了什么：写了标题 关键决定：口语化 还剩什么：挑一个` }, 3000);
    expect(board.done?.[0]?.goal).toBe("写了标题");
    expect(board.done?.[0]?.decisions).toBe("口语化");
    expect(board.open).toEqual(["挑一个"]);
  });

  it("没写交接也能记：用回答开头当摘要，「无」不当成决定，原来的待办保留", () => {
    const start = { ...base, open: ["原来的待办"] };
    const board = recordExternal(start, { ai: "", task: "", reply: "# 结论\n这个方案可行。\n关键决定：无" }, 2000);
    expect(board.done?.[0]?.title).toContain("在 别的 AI 里");
    expect(board.done?.[0]?.decisions).toBe("");
    expect(board.open).toEqual(["原来的待办"]);
  });
});
