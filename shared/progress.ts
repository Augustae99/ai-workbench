/**
 * 员工干活时「现在在干嘛」：从命令行一行行吐出来的事件里数它读了几个文件、改了几个、跑了几次命令，
 * 拼成一句人话显示在任务页上，不用等它全部做完才知道进度。不显示文件名和命令原文。
 */

export type Activity = "think" | "read" | "search" | "edit" | "run";

export interface ProgressState {
  readonly steps: number;
  readonly read: number;
  readonly search: number;
  readonly edit: number;
  readonly run: number;
  readonly last: Activity | null;
}

export const EMPTY_PROGRESS: ProgressState = { steps: 0, read: 0, search: 0, edit: 0, run: 0, last: null };

export function classifyTool(name: string): Activity {
  const n = name.toLowerCase();
  if (/edit|write|patch|apply|create|replace|multi_?edit|notebook/.test(n)) return "edit";
  if (/bash|shell|exec|run|command|terminal/.test(n)) return "run";
  if (/grep|glob|search|find|list|ls\b|tree/.test(n)) return "search";
  if (/read|view|cat|open|fetch/.test(n)) return "read";
  return "think";
}

function toolName(obj: Record<string, unknown>): string | null {
  for (const key of ["name", "tool", "toolName", "tool_name"]) {
    const v = obj[key];
    if (typeof v === "string" && v) return v;
  }
  const call = obj.call ?? obj.toolCall ?? obj.tool_call;
  if (call && typeof call === "object") return toolName(call as Record<string, unknown>);
  return null;
}

/** 一行事件 → 这一行代表做了哪几件事。认 Claude Code stream-json 和 DSH --json，认不出就是空。 */
export function activitiesFromLine(line: string): Activity[] {
  const t = line.trim();
  if (!t.startsWith("{")) return [];
  let obj: Record<string, unknown>;
  try {
    obj = JSON.parse(t) as Record<string, unknown>;
  } catch {
    return [];
  }
  // Claude Code：assistant 消息里的 tool_use
  if (obj.type === "assistant") {
    const content = (obj.message as { content?: unknown } | undefined)?.content;
    if (!Array.isArray(content)) return [];
    const out: Activity[] = [];
    for (const block of content as Array<Record<string, unknown>>) {
      if (block?.type === "tool_use" && typeof block.name === "string") out.push(classifyTool(block.name));
      else if (block?.type === "thinking" || block?.type === "text") out.push("think");
    }
    return out;
  }
  // DSH：tool_call 事件；每一步开始算一次「想」
  if (obj.type === "tool_call") {
    const name = toolName(obj);
    return [name ? classifyTool(name) : "think"];
  }
  if (obj.type === "status" && obj.phase === "step_start") return ["think"];
  return [];
}

export function addActivities(state: ProgressState, acts: ReadonlyArray<Activity>): ProgressState {
  let next = state;
  for (const a of acts) {
    next = {
      ...next,
      steps: next.steps + 1,
      ...(a === "think" ? {} : { [a]: next[a] + 1 }),
      last: a,
    };
  }
  return next;
}

const DOING: Record<Activity, string> = {
  think: "正在想下一步",
  read: "正在看文件",
  search: "正在找相关的地方",
  edit: "正在改文件",
  run: "正在电脑上操作",
};

/** 「第 12 步 · 正在改文件 · 看了 8 个文件、改了 3 处、操作了 2 次」。 */
export function progressText(state: ProgressState): string {
  if (state.steps === 0 || !state.last) return "";
  const done = [
    state.read + state.search > 0 ? `看了 ${state.read + state.search} 处` : "",
    state.edit > 0 ? `改了 ${state.edit} 处` : "",
    state.run > 0 ? `操作了 ${state.run} 次` : "",
  ].filter(Boolean);
  return [`第 ${state.steps} 步`, DOING[state.last], done.join("、")].filter(Boolean).join(" · ");
}

/**
 * 一行事件里它正在写的字（给「点开头像看它正在写什么」用）。
 * 认 Claude Code stream-json 的 assistant 文字块，和 DSH 这类工具常见的 text / delta 事件；认不出就是 null。
 * 不收工具调用的参数（里面有文件名、命令），只收说给人看的字。
 */
export function liveTextFromLine(line: string): { readonly text: string; readonly append: boolean } | null {
  const t = line.trim();
  if (!t.startsWith("{")) return null;
  let obj: Record<string, unknown>;
  try {
    obj = JSON.parse(t) as Record<string, unknown>;
  } catch {
    return null;
  }
  if (obj.type === "assistant") {
    const content = (obj.message as { content?: unknown } | undefined)?.content;
    if (!Array.isArray(content)) return null;
    const text = (content as Array<Record<string, unknown>>)
      .filter((b) => b?.type === "text" && typeof b.text === "string")
      .map((b) => b.text as string)
      .join("\n")
      .trim();
    return text ? { text, append: false } : null;
  }
  const type = typeof obj.type === "string" ? obj.type : "";
  if (/delta/i.test(type)) {
    const d = obj.delta ?? obj.text ?? obj.content;
    const text = typeof d === "string" ? d : typeof (d as { text?: unknown })?.text === "string" ? (d as { text: string }).text : "";
    return text ? { text, append: true } : null;
  }
  if (/^(text|message|assistant_message|assistant_text)$/i.test(type)) {
    const text = typeof obj.text === "string" ? obj.text : typeof obj.content === "string" ? obj.content : "";
    return text.trim() ? { text: text.trim(), append: false } : null;
  }
  return null;
}

/** 正在写的字只留最后一小段，界面上滚动着看。 */
export function keepTail(text: string, max = 600): string {
  return text.length <= max ? text : `…${text.slice(-max)}`;
}
