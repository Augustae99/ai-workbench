import { describe, expect, it } from "vitest";

import { capSessions, INTERRUPTED_TITLE, markInterrupted, proseOnly, sameSiteRequest } from "./recover";
import type { TaskSession } from "./types";

const base = (id: string, status: TaskSession["status"], updatedAt: number, extra: Partial<TaskSession> = {}): TaskSession => ({
  id,
  title: id,
  category: "content",
  status,
  reworkRound: 0,
  steps: [{ id: `${id}-s`, kind: "work", title: "干活", content: "", status: status === "running" ? "running" : "pass", at: updatedAt }],
  createdAt: updatedAt,
  updatedAt,
  ...extra,
});

describe("上次没做完", () => {
  it("在做的标成出错停下，在做的步骤也停，多一句大白话", () => {
    const s = markInterrupted(base("a", "running", 1), 100);
    expect(s.status).toBe("error");
    expect(s.steps[0]!.status).toBe("reject");
    expect(s.steps.at(-1)!.title).toBe(INTERRUPTED_TITLE);
    expect(s.updatedAt).toBe(100);
  });
  it("不在做的原样不动", () => {
    const s = base("b", "waiting_approval", 1);
    expect(markInterrupted(s)).toBe(s);
  });
});

describe("任务太多时挤掉谁", () => {
  it("只挤最旧的、已经结束的；置顶、等你收下、在做的都留着", () => {
    const list = [
      base("new", "done", 9),
      base("wait", "waiting_approval", 1),
      base("pin", "done", 2, { pinned: true }),
      base("run", "running", 3),
      base("old1", "done", 4),
      base("old2", "error", 5),
    ];
    const r = capSessions(list, 4);
    expect(r.dropped.map((s) => s.id)).toEqual(["old1", "old2"]);
    expect(r.keep.map((s) => s.id)).toEqual(["new", "wait", "pin", "run"]);
  });
  it("挤不动就都留着，宁可多也不丢", () => {
    const list = [base("a", "waiting_approval", 1), base("b", "running", 2)];
    expect(capSessions(list, 1).keep).toHaveLength(2);
  });
});

describe("只认工作台自己的页面", () => {
  const local = { host: "127.0.0.1:51260", localOnly: true };
  it("同源和没带 Origin 的放行", () => {
    expect(sameSiteRequest({ ...local, origin: "http://127.0.0.1:51260", fetchSite: "same-origin" })).toBe(true);
    expect(sameSiteRequest(local)).toBe(true);
  });
  it("别的网站一律不认", () => {
    expect(sameSiteRequest({ ...local, origin: "https://evil.example" })).toBe(false);
    expect(sameSiteRequest({ ...local, fetchSite: "cross-site" })).toBe(false);
    expect(sameSiteRequest({ ...local, origin: "null" })).toBe(false);
    expect(sameSiteRequest({ ...local, origin: "http://127.0.0.1:9999" })).toBe(false);
  });
  it("改 DNS 绕进来的（地址不是本机）不认", () => {
    expect(sameSiteRequest({ host: "evil.example:51260", localOnly: true })).toBe(false);
  });
  it("开发时的 Vite 页面例外；手机走局域网地址时只要同源", () => {
    expect(sameSiteRequest({ ...local, origin: "http://127.0.0.1:5180", devOrigins: ["http://127.0.0.1:5180"] })).toBe(true);
    expect(sameSiteRequest({ host: "192.168.1.5:3388", origin: "http://192.168.1.5:3388", localOnly: false })).toBe(true);
  });
});

describe("只改了文档时不跑整个项目的测试", () => {
  it("文档、图片算；混了程序文件、什么都没改都不算", () => {
    expect(proseOnly(["docs/FAQ.md", "docs/a.png"])).toBe(true);
    expect(proseOnly(["docs/FAQ.md", "server/index.ts"])).toBe(false);
    expect(proseOnly([])).toBe(false);
  });
});
