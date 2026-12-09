import type { TaskSession } from "./types";

/**
 * 在同一个对话里接着说：之前说过什么、做到哪、卡在哪，拼成一段背景交给这次干活的员工。
 * 只有已经停下来的任务能接着说（做完、出错、取消）；还在跑或等你收下的不能，免得两份改动打架。
 */
export function canContinue(session: Pick<TaskSession, "status">): boolean {
  return session.status === "done" || session.status === "error" || session.status === "cancelled";
}

function clip(text: string, max: number): string {
  const t = text.replace(/\s+\n/g, "\n").trim();
  return t.length > max ? `${t.slice(0, max)}…` : t;
}

export function continuationPrompt(previous: TaskSession, text: string): string {
  const asks = previous.steps.filter((s) => s.kind === "user").map((s) => s.content.trim()).filter(Boolean);
  const last = [...previous.steps]
    .reverse()
    .find((s) => (s.kind === "summary" || s.kind === "alert" || (s.kind === "work" && s.status !== "running")) && s.content.trim());
  const asked = previous.relay?.questions ?? [];
  if (asked.length > 0) {
    return [
      `用户最开始说：${asks.map((a) => `「${clip(a, 200)}」`)[0] ?? "（无）"}`,
      `开工前问了用户：${asked.map((q) => `${q.q}（${q.options.join(" / ")}）`).join("；")}`,
      `用户的回答：${text}`,
      "按用户的回答直接开工，不要再问。",
    ].join("\n");
  }
  const outcome =
    previous.status === "error"
      ? "上次中途出错停了"
      : previous.status === "cancelled"
        ? "上次被你停下了"
        : "上次已经做完";
  return [
    "【接着上一轮说】",
    `之前说过：${asks.map((a) => `「${clip(a, 200)}」`).join("、") || "（无）"}`,
    `${outcome}${previous.relay?.result ? `，结果是：${clip(previous.relay.result, 600)}` : last ? `，最后一条：${clip(last.content, 600)}` : ""}`,
    "",
    `这次要做：${text}`,
  ].join("\n");
}

/** 你在结果上指出的一处：指着哪段话 / 哪个文件（可以不指），想怎么改。 */
export interface RevisionNote {
  readonly target?: string;
  readonly note: string;
}

/**
 * 「指着说哪里不对」：等你收下的任务，可以不收下、指出几处让同一位员工接着改。
 * 接着改是在上一版的副本上继续，改好了还是等你收下。
 */
export function canRevise(session: Pick<TaskSession, "status" | "category" | "merged">): boolean {
  // 做好了等你收下的，或者自己修了几次还没过、停下来等你的，都能告诉它怎么改。
  return (
    (session.status === "waiting_approval" || session.status === "paused") &&
    session.category !== "chat" &&
    session.merged !== true
  );
}

/** 卡住时给人看的话：先一句大白话，原始检查记录收进「看技术详情」。 */
/** 质检意见给人看：去掉开头的 PASS / REJECT 和末尾给机器读的 JSON。 */
export function cleanReviewNote(text: string): string {
  return text
    .split("\n")
    .filter((line, i) => !(i === 0 && /^\s*(PASS|REJECT)\b\s*$/i.test(line)))
    .filter((line) => !/^\s*\{\s*"criteria"/.test(line))
    .join("\n")
    .replace(/\n{3,}/g, "\n\n")
    .trim();
}

export function stuckMessage(feedback: string): string {
  const text = feedback.trim();
  const gate = /^机器检查未通过[:：]/.test(text);
  if (gate) {
    const raw = text.replace(/^机器检查未通过[:：]\s*/, "");
    return [
      "自动检查一直没通过（比如测试没跑过、有地方写错了）。",
      "你可以点「告诉它怎么改」给它指个方向，或者让它按问题再试一次。",
      ...(raw ? ["```log", raw, "```"] : []),
    ].join("\n");
  }
  const note = cleanReviewNote(text);
  return [
    "检查的同事觉得还有地方没做好，最后一次的意见是：",
    note || "（没有留下具体意见）",
    "",
    "你可以点「告诉它怎么改」给它指个方向，或者让它按问题再试一次。",
  ].join("\n");
}

/** 清理你写的意见：去掉空的、太长的截短，最多 8 条。 */
export function cleanNotes(raw: unknown): RevisionNote[] {
  if (!Array.isArray(raw)) return [];
  const out: RevisionNote[] = [];
  for (const item of raw) {
    if (!item || typeof item !== "object") continue;
    const note = typeof (item as { note?: unknown }).note === "string" ? (item as { note: string }).note.trim() : "";
    if (!note) continue;
    const target =
      typeof (item as { target?: unknown }).target === "string" ? (item as { target: string }).target.trim() : "";
    out.push({ note: clip(note, 500), ...(target ? { target: clip(target, 300) } : {}) });
    if (out.length >= 8) break;
  }
  return out;
}

/** 给人看的那一条（任务里显示「你指出要改的地方」）。 */
export function revisionText(notes: ReadonlyArray<RevisionNote>): string {
  return notes.map((n, i) => (n.target ? `${i + 1}. 「${n.target}」：${n.note}` : `${i + 1}. ${n.note}`)).join("\n");
}

/** 发给员工的那一段：之前要做什么、做成了什么、这次指出了哪几处。 */
export function revisionPrompt(previous: TaskSession, notes: ReadonlyArray<RevisionNote>): string {
  const asks = previous.steps.filter((s) => s.kind === "user").map((s) => s.content.trim()).filter(Boolean);
  const summary = [...previous.steps].reverse().find((s) => s.kind === "summary" && s.content.trim());
  return [
    "【在上一版的基础上接着改】",
    `原来的要求：${asks.map((a) => `「${clip(a, 200)}」`).join("、") || "（无）"}`,
    previous.relay?.result
      ? `上一版的结果：${clip(previous.relay.result, 600)}`
      : summary
        ? `上一版的结果：${clip(summary.content, 600)}`
        : "上一版已经做完，等人收下。",
    "",
    "人看了结果，指出下面几处要改。只改这几处，其它做好的地方保持不动，不要推翻重来：",
    revisionText(notes),
  ].join("\n");
}

/** 结果里能「指一指」的地方：每段话、每个改过的文件。 */
export interface ReviseTarget {
  readonly kind: "text" | "file";
  /** 界面上显示的短字。 */
  readonly label: string;
  /** 发给员工的原文（段落全文或文件路径）。 */
  readonly value: string;
}

export function reviseTargets(resultText: string, files: ReadonlyArray<string>): ReviseTarget[] {
  const paragraphs = resultText
    .split(/\n+/)
    .map((p) => p.replace(/[*`#>]/g, "").replace(/^\s*(?:[-•]|\d+[.、)])\s*/, "").trim())
    .filter((p) => p.length >= 4 && !/^怎么看到[:：]/.test(p))
    .slice(0, 6)
    .map((p) => ({ kind: "text" as const, label: p.length > 36 ? `${p.slice(0, 36)}…` : p, value: p }));
  const fileTargets = [...new Set(files)].slice(0, 8).map((f) => ({
    kind: "file" as const,
    label: f.split("/").pop() || f,
    value: f,
  }));
  return [...paragraphs, ...fileTargets];
}
