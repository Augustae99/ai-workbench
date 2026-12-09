import type { TaskSession } from "./types";

/**
 * 做完以后东西在哪、怎么用：给小白看的一张「交付卡」。
 * - 改文件的活：改了项目里几个文件、项目在哪个文件夹、怎么看到效果（AI 汇总里「怎么看到：」那一行）；
 * - 写东西的活：成果就是这段文字，给「复制全文」；
 * - 改的是工作台自己的代码：要重新打包安装后 App 里才看得到，要说清楚。
 */

export interface Delivery {
  readonly kind: "files" | "text" | "none";
  /** 相对项目文件夹的路径。 */
  readonly files: ReadonlyArray<string>;
  readonly folder: string | null;
  readonly folderName: string | null;
  /** 一句「怎么看到 / 怎么用」。 */
  readonly howTo: string | null;
  /** 收下后是不是已经放进项目里了。 */
  readonly placed: boolean;
  /** 改的是不是 AI 工作台自己的代码。 */
  readonly selfUpdate: boolean;
}

const HOWTO_RE = /^\s*(?:[-*·]\s*)?(?:\*\*)?(?:怎么看到|怎么用|去哪看|在哪看)(?:\*\*)?\s*[:：]\s*(.+)$/m;

/** 从 AI 的汇总里找「怎么看到：……」那一行。 */
export function findHowTo(text: string): string | null {
  const m = HOWTO_RE.exec(text);
  return m ? m[1]!.replace(/\*\*/g, "").trim() || null : null;
}

/** 汇总正文里去掉「怎么看到」那一行（交付卡上单独显示）。 */
export function withoutHowTo(text: string): string {
  return text.replace(HOWTO_RE, "").replace(/\n{3,}/g, "\n\n").trim();
}

function folderName(path: string | null): string | null {
  if (!path) return null;
  const parts = path.split("/").filter(Boolean);
  return parts.at(-1) ?? null;
}

export function deliveryFor(session: TaskSession, opts: { readonly selfUpdate?: boolean } = {}): Delivery {
  const handoff = [...session.steps].reverse().find((s) => s.kind === "handoff")?.handoff;
  const files = session.deliveredFiles ?? session.touchedFiles ?? handoff?.changedFiles ?? [];
  const summaries = session.steps.filter((s) => s.kind === "summary" && s.content.trim());
  const howTo = summaries.map((s) => findHowTo(s.content)).find(Boolean) ?? null;
  const folder = session.workspacePath ?? null;
  const placed = session.status === "done" && (session.merged === true || (session.deliveredFiles?.length ?? 0) > 0 || session.category !== "code");
  const kind: Delivery["kind"] =
    session.category === "content" || session.category === "chat" ? "text" : files.length > 0 ? "files" : "none";
  return {
    kind,
    files,
    folder,
    folderName: folderName(folder),
    howTo,
    placed,
    selfUpdate: Boolean(opts.selfUpdate) && kind === "files",
  };
}

/** 交付卡上的那句大白话。 */
export function deliveryLine(d: Delivery): string {
  if (d.kind === "text") return "成果就是下面这段文字，可以直接复制去用。";
  if (d.kind === "none") return "这次没有改文件。";
  const n = d.files.length;
  const where = d.folderName ? `「${d.folderName}」文件夹` : "你的项目文件夹";
  if (!d.placed) return `改好了 ${n} 个文件，现在还放在副本里；你点「收下」后会放进${where}。`;
  if (d.selfUpdate) return `已经放进${where}。这次改的是工作台自己，要重新打包安装后，新功能才会出现在 App 里。`;
  return `已经放进${where}，改了 ${n} 个文件。`;
}

/**
 * 「在访达里显示」只认项目文件夹里的相对路径：不收绝对路径、不收 ..，
 * 防止被拿去打开项目外面的东西。返回拼好的绝对路径，不合格就是 null。
 */
export function resolveInProject(root: string, rel: string | null): string | null {
  if (!root.startsWith("/")) return null;
  const base = root.replace(/\/+$/, "");
  if (rel === null || rel === "") return base;
  if (rel.startsWith("/") || rel.includes("\0")) return null;
  const parts = rel.split("/").filter((p) => p !== "" && p !== ".");
  if (parts.length === 0 || parts.some((p) => p === "..")) return null;
  return `${base}/${parts.join("/")}`;
}

/** 双击就能看的成果：网页、文档、图片、表格。程序、脚本一律不直接打开，只在访达里显示。 */
const VIEWABLE: Record<string, number> = {
  html: 1, htm: 1, pdf: 2, docx: 2, doc: 2, pptx: 2, key: 2, pages: 2, xlsx: 2, numbers: 2, csv: 3,
  md: 3, markdown: 3, txt: 4, rtf: 4,
  png: 3, jpg: 3, jpeg: 3, gif: 3, webp: 3, svg: 3, mp4: 3, mov: 3, mp3: 3, m4a: 3, wav: 3,
};

function extOf(rel: string): string {
  const name = rel.split("/").pop() ?? "";
  const i = name.lastIndexOf(".");
  return i > 0 ? name.slice(i + 1).toLowerCase() : "";
}

/** 这个文件能不能直接用默认 App 打开（不会运行任何东西）。 */
export function canOpenDirectly(rel: string): boolean {
  return extOf(rel) in VIEWABLE;
}

/** 这次成果里最值得「打开看看」的那个文件；README、测试、配置排在后面。没有能直接看的就是 null。 */
export function mainFile(files: ReadonlyArray<string>): string | null {
  const score = (f: string) => {
    const name = (f.split("/").pop() ?? "").toLowerCase();
    let s = VIEWABLE[extOf(f)] ?? 99;
    if (/^readme|changelog|license/.test(name)) s += 10;
    if (/(^|\/)(test|tests|__tests__)\//.test(f) || /\.test\./.test(name)) s += 20;
    return s;
  };
  const viewable = files.filter(canOpenDirectly);
  if (viewable.length === 0) return null;
  return [...viewable].sort((a, b) => score(a) - score(b))[0] ?? null;
}

/**
 * 打开成果时认的根目录：收下了就是项目文件夹；还没收下就是这次的副本，
 * 而副本只认项目里 .workbench-worktrees 下面的，别的路径一律不认。
 */
export function resultRoot(projectRoot: string, copyPath: string | null | undefined): string | null {
  if (!projectRoot.startsWith("/")) return null;
  const base = projectRoot.replace(/\/+$/, "");
  if (!copyPath) return base;
  const copy = copyPath.replace(/\/+$/, "");
  const prefix = `${base}/.workbench-worktrees/`;
  if (!copy.startsWith(prefix)) return null;
  const rest = copy.slice(prefix.length);
  if (!rest || rest.includes("/") || rest === ".." || rest === "." || rest.includes("\0")) return null;
  return copy;
}

/** 能在结果卡里直接看一眼的成果：图片摆出来，网页放进一个不能跑脚本的小窗。 */
export type PreviewKind = "image" | "page";
const PREVIEW: Record<string, { kind: PreviewKind; mime: string }> = {
  png: { kind: "image", mime: "image/png" },
  jpg: { kind: "image", mime: "image/jpeg" },
  jpeg: { kind: "image", mime: "image/jpeg" },
  gif: { kind: "image", mime: "image/gif" },
  webp: { kind: "image", mime: "image/webp" },
  svg: { kind: "image", mime: "image/svg+xml" },
  html: { kind: "page", mime: "text/html; charset=utf-8" },
  htm: { kind: "page", mime: "text/html; charset=utf-8" },
};

export function previewOf(rel: string): { readonly kind: PreviewKind; readonly mime: string } | null {
  return PREVIEW[extOf(rel)] ?? null;
}

/** 这次改的文件里挑一个能直接看的：网页优先，其次图片；测试、说明文档里的不算。 */
export function previewFile(files: ReadonlyArray<string>): string | null {
  const ok = files.filter((f) => previewOf(f) && !/(^|\/)(test|tests|__tests__|node_modules)\//.test(f));
  return ok.find((f) => previewOf(f)!.kind === "page") ?? ok[0] ?? null;
}
