import { describe, expect, it } from "vitest";

import { askText, checkResults, groupSessions, searchSessions, homeView, weekStart, pieceViews, relayLine, relaySeats, resultOf, sessionBadge } from "./relay-view";
import type { AgentRole, TaskSession, TaskStep } from "./types";

const role = (p: Partial<AgentRole> & Pick<AgentRole, "id" | "layer" | "runner">): AgentRole =>
  ({ name: p.id, track: "code", model: "", writable: false, enabled: true, instructions: "", whenToUse: "", ...p }) as AgentRole;
const lead = role({ id: "lead", name: "总控", layer: "lead", runner: "claude-cli" });
const ds = role({ id: "exec", name: "执行", layer: "execute", runner: "dsh-cli", writable: true });
const qa = role({ id: "qa", name: "质检", layer: "review", runner: "deepseek-api" });
const cx = role({ id: "cx", name: "Codex", layer: "execute", runner: "codex-cli", writable: true });
const roles = [lead, ds, qa, cx];

const step = (p: Partial<TaskStep> & Pick<TaskStep, "id" | "kind">): TaskStep => ({ title: "", content: "", status: "pass", at: 0, ...p });
const session = (p: Partial<TaskSession>): TaskSession => ({
  id: "s",
  title: "活",
  category: "content",
  status: "running",
  reworkRound: 0,
  createdAt: 0,
  updatedAt: 0,
  steps: [],
  ...p,
});

const relay = (pieces: Array<[string, string, boolean?]>, mode: "write" | "files" = "write") => ({
  mode,
  leadId: "lead",
  leadName: "总控",
  pieces: pieces.map(([w, c, standIn]) => ({
    seat: (w === "cx" || standIn ? "codex" : "deepseek") as "codex" | "deepseek",
    task: "t",
    criteria: [],
    workerId: w,
    workerName: w,
    checkerId: c,
    checkerName: c,
    ...(standIn ? { standIn } : {}),
  })),
});

describe("三个座位", () => {
  it("首页：Codex 没接上就不摆出来，接了谁显示谁", () => {
    const seats = relaySeats({ roles, lead, deepseek: ds, codex: null });
    expect(seats.map((s) => [s.name, s.state])).toEqual([
      ["Claude", "idle"],
      ["DeepSeek", "idle"],
    ]);
  });

  it("在干的亮，干完的打勾，这次没上场的灰着", () => {
    const s = session({
      relay: relay([["exec", "cx"]]),
      steps: [
        step({ id: "p", kind: "plan", roleId: "lead" }),
        step({ id: "w", kind: "work", roleId: "exec", status: "running" }),
      ],
    });
    expect(relaySeats({ roles, lead, deepseek: ds, codex: cx, session: s }).map((x) => x.state)).toEqual(["done", "active", "idle"]);
    const done = { ...s, status: "waiting_approval" as const, steps: [step({ id: "p", kind: "plan", roleId: "lead" }), step({ id: "w", kind: "work", roleId: "exec" })] };
    expect(relaySeats({ roles, lead, deepseek: ds, codex: cx, session: done }).map((x) => x.state)).toEqual(["done", "done", "off"]);
  });

  it("代班时 DeepSeek 座位标代班，质检位算在 DeepSeek 座位上", () => {
    const s = session({
      relay: relay([["exec", "qa", true]], "files"),
      steps: [step({ id: "r", kind: "review", roleId: "qa", status: "running" })],
    });
    const seats = relaySeats({ roles, lead, deepseek: ds, codex: null, session: s });
    expect(seats[1]).toMatchObject({ state: "active", standIn: true });
  });

  it("卡住的那位变色", () => {
    const s = session({
      status: "paused",
      relay: relay([["exec", "cx"]]),
      steps: [step({ id: "w", kind: "work", roleId: "exec" }), step({ id: "r", kind: "review", roleId: "cx", status: "reject" })],
    });
    expect(relaySeats({ roles, lead, deepseek: ds, codex: cx, session: s })[2]!.state).toBe("stuck");
  });
});

describe("一句话说现在在干嘛", () => {
  it("两位同时干就都说", () => {
    const s = session({
      relay: relay([["exec", "cx"], ["cx", "exec"]]),
      steps: [
        step({ id: "a", kind: "work", roleId: "exec", roleName: "执行", status: "running", at: 0 }),
        step({ id: "b", kind: "work", roleId: "cx", roleName: "Codex", status: "running", at: 0 }),
      ],
    });
    expect(relayLine(s, [s], roles, 1000).text).toBe("DeepSeek 在动手做，Codex 在动手做");
  });

  it("两步之间不说「准备开工」", () => {
    expect(relayLine(session({}), [], roles, 0).text).toBe("准备开工");
    const gate = session({ steps: [step({ id: "w", kind: "work", roleId: "exec" }), step({ id: "g", kind: "gate", status: "running" })] });
    expect(relayLine(gate, [gate], roles, 0).text).toBe("在跑自动检查");
    const between = session({ steps: [step({ id: "w", kind: "work", roleId: "exec" })] });
    expect(relayLine(between, [between], roles, 0).text).toBe("在交接下一步");
  });

  it("停下来的说状态", () => {
    expect(relayLine(session({ status: "waiting_approval" }), [], roles, 0).text).toBe("做好了，等你收下");
    expect(relayLine(session({ status: "paused" }), [], roles, 0).text).toBe("卡住了，等你说怎么改");
  });
});

describe("交给你的结果", () => {
  it("新接力：写东西的给全文，改文件的给一句话和怎么看到", () => {
    expect(resultOf(session({ status: "waiting_approval", relay: { ...relay([]), result: "全文" } }))).toMatchObject({ kind: "text", text: "全文" });
    const files = resultOf(
      session({
        status: "waiting_approval",
        touchedFiles: ["a.ts"],
        relay: { ...relay([], "files"), result: "按钮变蓝了\n怎么看到：打开首页" },
      }),
    );
    expect(files).toMatchObject({ kind: "files", text: "按钮变蓝了", howTo: "打开首页", files: ["a.ts"] });
  });

  it("以前的任务也能看：写东西的读最后一次产出", () => {
    const old = session({ status: "done", category: "content", steps: [step({ id: "w", kind: "work", content: "旧正文" })] });
    expect(resultOf(old)).toMatchObject({ kind: "text", text: "旧正文" });
  });

  it("卡住时给卡住的说明", () => {
    const s = session({ status: "paused", steps: [step({ id: "a", kind: "alert", title: "改了 2 次还是没过检查", content: "检查的同事觉得…" })] });
    expect(resultOf(s)).toMatchObject({ kind: "stuck", text: "检查的同事觉得…" });
  });
});

describe("任务列表", () => {
  it("标签和分组", () => {
    expect(sessionBadge(session({ status: "waiting_approval" }))).toEqual({ text: "等你收下", tone: "ok" });
    const g = groupSessions([
      session({ id: "a", status: "done", updatedAt: 3 }),
      session({ id: "b", status: "paused", updatedAt: 1 }),
      session({ id: "c", status: "running", updatedAt: 2 }),
    ]);
    expect([g.needsYou.map((s) => s.id), g.running.map((s) => s.id), g.earlier.map((s) => s.id)]).toEqual([["b"], ["c"], ["a"]]);
  });

  it("归档的收到最下面，不占上面三堆，也不上首页", () => {
    const g = groupSessions([
      session({ id: "a", status: "done", updatedAt: 3, archived: true }),
      session({ id: "b", status: "paused", updatedAt: 1, archived: true }),
      session({ id: "c", status: "done", updatedAt: 2 }),
    ]);
    expect([g.needsYou.length, g.earlier.map((s) => s.id), g.archived.map((s) => s.id)]).toEqual([0, ["c"], ["a", "b"]]);
  });

  it("置顶的只在最上面，不在下面重复", () => {
    const g = groupSessions([
      session({ id: "a", status: "done", updatedAt: 3, pinned: true }),
      session({ id: "b", status: "paused", updatedAt: 1, pinned: true }),
      session({ id: "c", status: "done", updatedAt: 2 }),
    ]);
    expect([g.pinned.map((s) => s.id), g.needsYou.length, g.earlier.map((s) => s.id)]).toEqual([["a", "b"], 0, ["c"]]);
  });

  it("搜任务：标题、说过的话都能搜到，几个词都要有，归档的也算", () => {
    const list = [
      session({ id: "a", title: "写个周报", updatedAt: 1, steps: [step({ id: "u", kind: "user", content: "写个周报，给自己复盘" })] }),
      session({ id: "b", title: "报名页", updatedAt: 2, archived: true, steps: [step({ id: "u", kind: "user", content: "做个 HTML 报名页" })] }),
    ];
    expect(searchSessions(list, "周报").map((s) => s.id)).toEqual(["a"]);
    expect(searchSessions(list, "html 报名").map((s) => s.id)).toEqual(["b"]);
    expect(searchSessions(list, "周报 报名")).toEqual([]);
    expect(searchSessions(list, "  ")).toEqual([]);
  });
});

describe("你后来说的话", () => {
  it("不把检查意见原文和 JSON 当成你说的", () => {
    expect(askText('1. 按上次检查提出的问题修好：REJECT\n问题：缺正文\n{"criteria":[]}')).toBe("按检查的意见再试一次");
    expect(askText('再短一点\n{"criteria":[{"text":"a"}]}')).toBe("再短一点");
    expect(askText("标题换一个")).toBe("标题换一个");
    expect(askText("1. 再试一次")).toBe("再试一次");
    expect(askText("1. 标题短点\n2. 结尾删掉")).toBe("1. 标题短点\n2. 结尾删掉");
  });
});

describe("要做到的几条：逐条打勾", () => {
  const base = {
    mode: "write" as const,
    leadId: "lead",
    leadName: "总控",
    pieces: [{ seat: "deepseek" as const, task: "写介绍", criteria: ["正好三句", "没有技术词"], workerId: "exec", workerName: "执行", checkerId: "qa", checkerName: "质检" }],
  };

  it("干活时空圈，还能看到它正在写的字", () => {
    const s = session({ relay: base, steps: [step({ id: "w", kind: "work", piece: 0, status: "running", content: "第 3 步", live: "打一句话，" , at: 1 })] });
    const [v] = pieceViews(s);
    expect(v!.items.map((x) => x.state)).toEqual(["todo", "todo"]);
    expect(v!.live).toBe("打一句话，");
    expect(v!.doing).toBe("第 3 步");
  });

  it("说谁做谁查用头像的名字，不用员工表里的「执行」「质检」", () => {
    const s = session({ relay: base, steps: [] });
    expect(pieceViews(s, roles)[0]).toMatchObject({ worker: "DeepSeek", checker: "另一位 DeepSeek" });
    const toCodex = session({ relay: { ...base, pieces: [{ ...base.pieces[0]!, checkerId: "cx", checkerName: "Codex" }] }, steps: [] });
    expect(pieceViews(toCodex, roles)[0]).toMatchObject({ worker: "DeepSeek", checker: "Codex" });
  });

  it("检查完逐条打勾，没过的写为什么", () => {
    const review = step({ id: "r", kind: "review", piece: 0, status: "reject", at: 2, content: 'REJECT\n{"criteria":[{"text":"正好三句","pass":true},{"text":"没有技术词","pass":false,"note":"出现了 App"}]}' });
    const s = session({ relay: base, steps: [step({ id: "w", kind: "work", piece: 0, at: 1 }), review] });
    expect(pieceViews(s)[0]!.items).toEqual([
      { text: "正好三句", state: "pass" },
      { text: "没有技术词", state: "fail", note: "出现了 App" },
    ]);
    // 打回去修的时候，上次的结论作废，重新空圈
    const again = session({ relay: base, steps: [...s.steps, step({ id: "w2", kind: "work", piece: 0, status: "running", at: 3 })] });
    expect(pieceViews(again)[0]!.items.map((x) => x.state)).toEqual(["todo", "todo"]);
  });

  it("检查中转圈；没写逐条结论的按整体算", () => {
    const checking = session({ relay: base, steps: [step({ id: "w", kind: "work", piece: 0, at: 1 }), step({ id: "r", kind: "review", piece: 0, status: "running", at: 2 })] });
    expect(pieceViews(checking)[0]!.items[0]!.state).toBe("checking");
    expect(checkResults("PASS\n很好")).toBeNull();
    const passed = session({ relay: base, steps: [step({ id: "w", kind: "work", piece: 0, at: 1 }), step({ id: "r", kind: "review", piece: 0, status: "pass", at: 2, content: "PASS" })] });
    expect(pieceViews(passed)[0]!.items.map((x) => x.state)).toEqual(["pass", "pass"]);
    // 检查出错、一个字没答：不能显示成没过
    const broken = session({ relay: base, steps: [step({ id: "w", kind: "work", piece: 0, at: 1 }), step({ id: "r", kind: "review", piece: 0, status: "reject", at: 2, content: "" })] });
    expect(pieceViews(broken)[0]!.items.map((x) => x.state)).toEqual(["todo", "todo"]);
    const noVerdict = session({ relay: base, steps: [step({ id: "w", kind: "work", piece: 0, at: 1 }), step({ id: "r", kind: "review", piece: 0, status: "reject", at: 2, content: "I'll start by reading the files." })] });
    expect(pieceViews(noVerdict)[0]!.items.map((x) => x.state)).toEqual(["todo", "todo"]);
  });
});

describe("首页有温度", () => {
  const now = new Date(2026, 11, 9, 15, 0).getTime(); // 周三
  const bill = (durationMs: number, apiCostCny: number) =>
    step({ id: `b${durationMs}`, kind: "bill", bill: { durationMs, apiCostCny } as never });
  const write = (id: string, ask: string, p: Partial<TaskSession>) =>
    session({
      id,
      title: ask,
      relay: { mode: "write", leadId: "lead", leadName: "总控", pieces: [], result: `${ask}的成果正文` },
      steps: [step({ id: `${id}-u`, kind: "user", content: ask }), bill(60_000, 0.04)],
      updatedAt: now - 1000,
      createdAt: now - 1000,
      ...p,
    });

  it("最近的成果：等你收下的排前面；这周的真数；常说的话", () => {
    const sessions = [
      write("a", "写周报", { status: "done", updatedAt: now - 5000, createdAt: now - 5000 }),
      write("b", "写周报", { status: "done", updatedAt: now - 9 * 86_400_000, createdAt: now - 9 * 86_400_000 }),
      write("c", "介绍工作台", { status: "waiting_approval", updatedAt: now - 9000 }),
      write("d", "正在干的", { status: "running" }),
    ];
    const v = homeView(sessions, now);
    expect(v.recent.map((r) => r.id)).toEqual(["c", "a", "b"]);
    expect(v.recent[0]).toMatchObject({ waiting: true, excerpt: "介绍工作台的成果正文" });
    expect(v.week).toEqual({ delivered: 2, workMs: 120_000, costCny: 0.08 });
    expect(v.phrases[0]).toBe("写周报");
  });

  it("「再试一次」和停掉的不算常说的话", () => {
    const v = homeView([write("a", "再试一次", { status: "done" }), write("b", "做个网页", { status: "cancelled" }), write("c", "写周报", { status: "done" })], now);
    expect(v.phrases).toEqual(["写周报"]);
  });

  it("什么都没干过：空的，首页就不摆", () => {
    expect(homeView([], now)).toEqual({ recent: [], week: null, phrases: [] });
  });

  it("一周从周一算起", () => {
    expect(new Date(weekStart(now)).getDay()).toBe(1);
    expect(new Date(weekStart(now)).getDate()).toBe(7);
  });
});

describe("定时任务由 DeepSeek 接口拆活", () => {
  it("拆活和干活都算 DeepSeek 的位子，Claude 那格不亮", () => {
    const session = {
      id: "r",
      title: "早报",
      category: "content",
      status: "running",
      reworkRound: 0,
      createdAt: 0,
      updatedAt: 0,
      relay: { mode: "write", leadId: "qa", leadName: "质检", pieces: [] },
      steps: [step({ id: "p", kind: "plan", roleId: "qa", status: "running" })],
    } as unknown as TaskSession;
    const seats = relaySeats({ roles, session });
    expect(seats.find((s) => s.key === "deepseek")!.state).toBe("active");
    expect(seats.find((s) => s.key === "lead")!.state).toBe("off");
    expect(relayLine(session, [session], roles, 1000).text.startsWith("DeepSeek")).toBe(true);
  });
});
