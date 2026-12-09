import type { BoardEntry, TaskSession, Whiteboard } from "./types";

/**
 * 共享白板的两层：
 * - boardSummary：给人看，3～5 行，一眼知道项目到哪了；
 * - boardMarkdown：给 AI 看，详细 Markdown，有字数上限，旧内容自动只留标题。
 * 纯函数，前后端共用；不调模型、不花钱。
 */

export const DEFAULT_RULES: ReadonlyArray<string> = ["改动前先确认目标范围，不删现有测试来蒙混过关"];
export const MAX_DONE = 8;
export const AI_BOARD_BUDGET = 2400;

const STALE_DEFAULT_DECISIONS = new Set([
  "MVP 先用 3 角色闭环，代码任务统一在独立复印件（worktree）里改",
]);

/** 老白板里那条早就过时的默认「决定」不再发给 AI。 */
export function cleanDecisions(decisions: ReadonlyArray<string>): string[] {
  return decisions.map((d) => d.trim()).filter((d) => d && !STALE_DEFAULT_DECISIONS.has(d));
}

const SKIP_FILE = /(^|\/)(release|dist|dist-electron|build|node_modules|\.workbench-[^/]*|benchmark\/results|coverage)\//;
const SKIP_EXT = /\.(dmg|blockmap|zip|gz|tgz|png|jpe?g|gif|webp|ico|icns|pdf|mp4|mov|mp3|wav|woff2?|ttf|otf|lock|map)$/i;
const SKIP_NAME = /(^|\/)(package-lock\.json|yarn\.lock|pnpm-lock\.yaml|\.DS_Store)$/;

/** 从文件清单里挑出值得让 AI 知道的：去掉安装包、图片、锁文件、构建产物；说明文件和浅层文件排前面。 */
export function pickKeyFiles(files: ReadonlyArray<string>, limit = 40): string[] {
  const kept = files.filter((f) => !SKIP_FILE.test(f) && !SKIP_EXT.test(f) && !SKIP_NAME.test(f));
  const score = (f: string) => {
    const depth = f.split("/").length - 1;
    const doc = /(^|\/)(README|AGENTS|CLAUDE|HANDOFF|ROADMAP)\.md$/i.test(f) ? -10 : 0;
    const config = /^(package\.json|tsconfig\.json|pyproject\.toml|Cargo\.toml|go\.mod)$/.test(f) ? -5 : 0;
    return depth + doc + config;
  };
  return [...kept].sort((a, b) => score(a) - score(b) || a.localeCompare(b)).slice(0, limit);
}

function oneLine(text: string, max: number): string {
  const clean = text
    .replace(/\*\*(.+?)\*\*/g, "$1")
    .replace(/\s+/g, " ")
    .trim();
  return clean.length > max ? `${clean.slice(0, max)}…` : clean;
}

function lastHandoff(session: TaskSession) {
  return [...session.steps].reverse().find((s) => s.kind === "handoff" && s.handoff)?.handoff;
}

function splitItems(text: string): string[] {
  return text
    .split(/\n|；|;/)
    .map((t) => t.replace(/^[-*•\d.、\s]+/, "").trim())
    .filter((t) => t && !/^(无|没有|暂无|none|n\/a)$/i.test(t))
    // 「交给质检盲审」「等老板批准」这类是工作台流程，不是项目待办。
    .filter((t) => !/质检|盲审|审查官|批准|收工|验收单/.test(t));
}

/** 人点了「批准收工」：把这单的交接单记到白板上。被打回、没批准的不写。 */
export function recordApproved(board: Whiteboard, session: TaskSession, now = Date.now()): Whiteboard {
  const handoff = lastHandoff(session);
  const receipt = [...session.steps].reverse().find((s) => s.kind === "receipt")?.receipt;
  const entry: BoardEntry = {
    at: now,
    sessionId: session.id,
    title: oneLine(session.title, 40),
    goal: oneLine(handoff?.goal ?? session.title, 120),
    decisions: oneLine(handoff?.decisions ?? "", 160),
    files: [...(receipt?.changedFiles ?? handoff?.changedFiles ?? [])].slice(0, 8),
  };
  const done = [entry, ...(board.done ?? []).filter((d) => d.sessionId !== session.id)].slice(0, MAX_DONE);
  const open = handoff
    ? [...splitItems(handoff.remaining), ...splitItems(handoff.nextStep)].slice(0, 5)
    : (board.open ?? []);
  return { ...board, done, open, updatedAt: now };
}

export interface BoardSummary {
  /** 一句话：这个项目在做什么。 */
  readonly about: string;
  readonly lastDone: string | null;
  readonly next: string | null;
  readonly watch: string | null;
  readonly doneCount: number;
}

/** 给人看的那层：3～5 行，不出现文件名和术语。 */
export function boardSummary(board: Whiteboard, now = Date.now()): BoardSummary {
  const notes = board.projectNotes?.text ?? "";
  const firstLine =
    notes
      .split("\n")
      .map((l) => l.replace(/^[#>*\-\s]+/, "").trim())
      .find((l) => l.length >= 6 && !/^(先读|目录|table of contents)/i.test(l)) ?? "";
  const last = board.done?.[0];
  const ago = last ? agoText(last.at, now) : "";
  const rules = board.rules.filter(Boolean);
  return {
    about:
      oneLine(firstLine, 60) ||
      (board.projectPath && (board.done?.length ?? 0) > 0
        ? `项目「${board.projectPath.split(/[\\/]/).filter(Boolean).pop()}」`
        : "还没有项目说明，做完第一单后这里会写上进度"),
    lastDone: last ? `${ago}：${last.title}` : null,
    next: board.open?.[0] ? oneLine(board.open[0], 60) : null,
    watch: rules[0] ? oneLine(rules[0], 60) : null,
    doneCount: board.done?.length ?? 0,
  };
}

function agoText(at: number, now: number): string {
  const m = Math.floor(Math.max(0, now - at) / 60000);
  if (m < 1) return "刚刚";
  if (m < 60) return `${m} 分钟前`;
  const h = Math.floor(m / 60);
  if (h < 24) return `${h} 小时前`;
  return `${Math.floor(h / 24)} 天前`;
}

function dateText(at: number): string {
  const d = new Date(at);
  const pad = (n: number) => String(n).padStart(2, "0");
  return `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())} ${pad(d.getHours())}:${pad(d.getMinutes())}`;
}

/**
 * 给 AI 看的那层。按重要性排：规矩 > 没做完 > 最近做完 > 决定 > 项目说明 > 文件。
 * 超出字数时，先把老的「做完」压成一行标题，再截项目说明，最后少列文件。
 */
export function boardMarkdown(board: Whiteboard, budget = AI_BOARD_BUDGET): string {
  const rules = board.rules.filter(Boolean);
  const decisions = cleanDecisions(board.decisions);
  const done = board.done ?? [];
  const open = board.open ?? [];

  const build = (detailCount: number, notesLimit: number, fileLimit: number) => {
    const out: string[] = ["# 共享白板（项目交接，开工前先读）"];
    if (board.projectPath) out.push(`项目：${board.projectPath}`);
    out.push("", "## 规矩（必须遵守）", ...(rules.length ? rules.map((r) => `- ${r}`) : ["- 无"]));
    if (open.length) out.push("", "## 还没做完 / 下一步", ...open.map((o) => `- ${o}`));
    if (done.length) {
      out.push("", "## 最近做完（已由人批准）");
      done.forEach((d, i) => {
        if (i < detailCount) {
          out.push(`### ${d.title}（${dateText(d.at)}）`, `- 目标：${d.goal}`);
          if (d.decisions) out.push(`- 关键决定：${d.decisions}`);
          if (d.files.length) out.push(`- 改了：${d.files.join("、")}`);
        } else {
          out.push(`- ${d.title}（${dateText(d.at)}）`);
        }
      });
    }
    if (decisions.length) out.push("", "## 已定下来的决定", ...decisions.map((d) => `- ${d}`));
    if (board.projectNotes && notesLimit > 0) {
      const text = board.projectNotes.text.trim();
      out.push(
        "",
        `## 项目自带说明（${board.projectNotes.file} 开头）`,
        text.length > notesLimit ? `${text.slice(0, notesLimit)}…` : text,
      );
    }
    const files = pickKeyFiles(board.files, fileLimit);
    if (files.length) out.push("", "## 关键文件", files.join("、"));
    return out.join("\n");
  };

  const plans: Array<[number, number, number]> = [
    [3, 800, 40],
    [2, 500, 30],
    [1, 300, 20],
    [1, 0, 12],
    [0, 0, 8],
  ];
  for (const [detail, notes, files] of plans) {
    const md = build(detail, notes, files);
    if (md.length <= budget) return md;
  }
  return build(0, 0, 8).slice(0, budget);
}

/**
 * 去别的 AI 接着做（比如工作台连不上的 Meta Muse）：
 * - externalHandoff：白板 AI 版 + 一段交代，复制到那个 AI 的聊天框；要求它最后写一段固定格式的「交接」；
 * - recordExternal：你把它的回答贴回来，工作台从「交接」里摘出做了什么 / 关键决定 / 还剩什么，记到白板上。
 * 记白板的是你自己（你贴回来才算），和「批准收工才记一笔」的规矩一致。
 */
export const EXTERNAL_MARK = "【交接】";

export function externalHandoff(board: Whiteboard, task: string): string {
  const ask = task.trim() || "（在这里写你要它做的事）";
  return [
    "你在接手一个已经在做的项目。下面是项目白板，先读完再开始。",
    "",
    boardMarkdown(board),
    "",
    "## 这次要你做的",
    ask,
    "",
    "## 做完后",
    `在回答最后单独写一段「${EXTERNAL_MARK}」，三行，照这个格式：`,
    "做了什么：一句话",
    "关键决定：一句话，没有就写无",
    "还剩什么：用分号隔开，没有就写无",
  ].join("\n");
}

function pickField(text: string, label: string): string {
  // 贴回来的内容有时挤成一行：取到下一个字段名或换行为止。
  const m = new RegExp(`${label}\\s*[:：]\\s*(.+?)(?=\\s*(?:做了什么|关键决定|还剩什么)\\s*[:：]|\\n|$)`).exec(text);
  return m?.[1]?.trim() ?? "";
}

export function recordExternal(
  board: Whiteboard,
  input: { readonly ai: string; readonly task: string; readonly reply: string },
  now = Date.now(),
): Whiteboard {
  const ai = oneLine(input.ai, 16) || "别的 AI";
  const at = input.reply.lastIndexOf(EXTERNAL_MARK);
  const block = at >= 0 ? input.reply.slice(at + EXTERNAL_MARK.length) : input.reply;
  const did = pickField(block, "做了什么");
  const decided = pickField(block, "关键决定");
  const left = pickField(block, "还剩什么");
  const fallback = oneLine(input.reply.replace(/^#+\s*/gm, ""), 120);
  const goal = oneLine(did || input.task || fallback, 120);
  const entry: BoardEntry = {
    at: now,
    sessionId: `external-${now}`,
    title: oneLine(`在 ${ai} 里：${input.task.trim() || did || "接着做"}`, 40),
    goal,
    decisions: /^(无|没有|暂无)$/.test(decided) ? "" : oneLine(decided, 160),
    files: [],
  };
  const done = [entry, ...(board.done ?? [])].slice(0, MAX_DONE);
  const open = left ? splitItems(left).slice(0, 5) : (board.open ?? []);
  return { ...board, done, open, updatedAt: now };
}
