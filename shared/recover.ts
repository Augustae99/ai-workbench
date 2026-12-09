/**
 * 让工作台「敢用」的几条兜底规则：
 * - 上次关掉工作台时还在做的活，再打开时不能一直挂着「在做」
 * - 任务多了也不悄悄删掉置顶、没收下、正在做的
 * - 只认工作台自己的页面，别的网站一律不让碰
 */
import type { TaskSession } from "./types";

export const INTERRUPTED_TITLE = "上次没做完";
export const INTERRUPTED_TEXT = "做到一半时工作台被关掉了，这次没动你的项目。说一句「接着做」，它们会从头再做一遍。";

/** 标成「上次没做完」：在做的步骤也一起停下。不在做的原样还回去。 */
export function markInterrupted(session: TaskSession, now = Date.now()): TaskSession {
  if (session.status !== "running") return session;
  return {
    ...session,
    status: "error",
    updatedAt: now,
    steps: [
      ...session.steps.map((s) => (s.status === "running" ? { ...s, status: "reject" as const } : s)),
      { id: `interrupted-${now.toString(36)}`, kind: "alert", title: INTERRUPTED_TITLE, content: INTERRUPTED_TEXT, status: "reject", at: now },
    ],
  };
}

/** 最多留这么多条；超出的只删已经结束、没置顶、没在等你的老任务。 */
export const SESSION_CAP = 200;

/** 这条能不能因为太多被挤掉。 */
export function droppable(s: TaskSession): boolean {
  if (s.pinned) return false;
  return s.status === "done" || s.status === "error" || s.status === "cancelled";
}

/** 新存一条后留下哪些、挤掉哪些（挤掉的副本文件夹交给调用的人清理）。列表本身按新的在前。 */
export function capSessions(list: ReadonlyArray<TaskSession>, cap = SESSION_CAP): { keep: TaskSession[]; dropped: TaskSession[] } {
  if (list.length <= cap) return { keep: [...list], dropped: [] };
  let extra = list.length - cap;
  const dropIds = new Set<string>();
  // 从最旧的开始挤。
  const oldestFirst = [...list].sort((a, b) => a.updatedAt - b.updatedAt);
  for (const s of oldestFirst) {
    if (extra <= 0) break;
    if (!droppable(s)) continue;
    dropIds.add(s.id);
    extra -= 1;
  }
  return { keep: list.filter((s) => !dropIds.has(s.id)), dropped: list.filter((s) => dropIds.has(s.id)) };
}

const LOCAL_HOSTS = new Set(["127.0.0.1", "localhost", "[::1]"]);

function hostOf(value: string): { host: string; port: string } | null {
  try {
    const u = new URL(value.includes("://") ? value : `http://${value}`);
    return { host: u.hostname.toLowerCase(), port: u.port };
  } catch {
    return null;
  }
}

/**
 * 这个请求是不是工作台自己的页面发来的。
 * - 浏览器说是别的网站发来的（Sec-Fetch-Site: cross-site）一律不认，读也不行；
 * - 带了 Origin 的，必须和这次访问的地址一模一样（开发时的 Vite 页面例外）；
 * - 只在本机端口上时，地址必须是 127.0.0.1 / localhost，挡住改 DNS 绕进来的网页。
 * 没有 Origin 的（命令行、同源的普通打开）照常放行。
 */
export function sameSiteRequest(input: {
  readonly host?: string;
  readonly origin?: string;
  readonly fetchSite?: string;
  readonly localOnly: boolean;
  readonly devOrigins?: ReadonlyArray<string>;
}): boolean {
  if (input.fetchSite === "cross-site") return false;
  const host = input.host ? hostOf(input.host) : null;
  if (input.localOnly && (!host || !LOCAL_HOSTS.has(host.host))) return false;
  if (!input.origin) return true;
  if (input.origin === "null") return false;
  const origin = hostOf(input.origin);
  if (!origin || !host) return false;
  if (origin.host === host.host && origin.port === host.port) return true;
  return (input.devOrigins ?? []).includes(input.origin);
}

const PROSE = /\.(md|markdown|txt|csv|png|jpe?g|gif|webp|svg|pdf|docx?)$/i;

/** 这次只改了文档、图片这类不会让程序跑坏的文件：不用为它跑一遍整个项目的测试（那要等半分钟以上）。 */
export function proseOnly(files: ReadonlyArray<string>): boolean {
  return files.length > 0 && files.every((f) => PROSE.test(f));
}
