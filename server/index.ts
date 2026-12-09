import { spendTotals, type SpendReport } from "../shared/spend";
import { readCodexQuota } from "./codexQuota";
import { lanInfo, lanRunning, refreshPairCode, removeDevice, startLan, stopLan } from "./lan";
import { existsSync, readFileSync, realpathSync, statSync } from "node:fs";
import http, { type IncomingMessage, type ServerResponse } from "node:http";
import { networkInterfaces } from "node:os";
import { extname, join, resolve } from "node:path";
import { pathToFileURL } from "node:url";

import { API_PROVIDER_BY_ID, API_PROVIDER_SPECS, isValidApiProviderId } from "../shared/providers";
import { pickKeyFiles, recordApproved, recordExternal } from "../shared/board";
import { parseDeepSeekBalance, summarizeUsage, type ProviderBalance, type UsageReport } from "../shared/usage";
import type {
  AgentRole,
  AppearanceSettings,
  RunnerKind,
  TaskSession,
  TaskStep,
  WorkbenchSnapshot,
} from "../shared/types";
import { dispatchUserTask } from "./dispatcher";
import { runRoutine, startRoutineClock } from "./routineClock";
import {
  MAX_ROUTINES,
  normalizeSchedule,
  readRoutines,
  routineSeed,
  ROUTINE_PROMPT_MAX,
  ROUTINE_TITLE_MAX,
  type Routine,
} from "../shared/routines";
import { digestImport, enhanceText, learnFromSession } from "./relay";
import { addNotes, cleanNote, IMPORT_MAX_INPUT, readNotes } from "../shared/memory";
import { withCodexSeat } from "../shared/relay";
import { previewOf, resolveInProject, resultRoot } from "../shared/delivery";
import { canTidy, cleanTitle } from "../shared/session-admin";
import { ENHANCE_MAX_INPUT } from "../shared/enhance";
import { getMasterKey, isEncryptedKeys } from "./keysafe";
import { DEFAULT_ROLES, normalizeEffort, validateNewRoleInput, withDshLead } from "./roles";
import { detectCliInstalled, fetchModelsForRunner, testSetupTarget } from "./runner";
import { buildAutoSetupPlan, type SetupPreset } from "./setup";
import { buildCompressionInput } from "./context";
import { cancelAllRuns, cancelRun, isRunActive } from "./running";
import { markInterrupted, sameSiteRequest } from "../shared/recover";
import { addSkin, boxStatus, drawSkin, readWardrobe, SKIN_BY_ID } from "../shared/wardrobe";
import { runRoleTurn } from "./runner";
import { buildReworkPrompt, inferSessionWorkspacePath } from "./rework";
import { canRevise, cleanNotes, revisionPrompt, revisionText } from "../shared/continue";
import { folderRisk } from "../shared/safety";
import { gatherSafety, hideSecrets, protectWorkspace } from "./safety";
import { homedir } from "node:os";
import {
  cleanupSandbox,
  mergeSandboxToWorkspace,
  reviewedWorktreeMatches,
  rollbackMergeToWorkspace,
} from "./worktree";
import {
  allWorkspaces,
  cleanWorkspaceName,
  isWorkspaceColor,
  MAIN_ID,
  makeWorkspaceId,
  MAX_WORKSPACES,
  nextColor,
  SCRATCH_ID,
  workspaceFolder,
  type Workspace,
} from "../shared/workspaces";
import {
  readMemoryRaw,
  writeMemoryRaw,
  readWorkspaceList,
  readRoutineList,
  readWardrobeFile,
  writeWardrobeFile,
  writeRoutineList,
  writeWorkspaceList,
  appendLedger,
  buildPublicConfig,
  bumpRoleStat,
  clearSessions,
  dailyBackup,
  deleteSession,
  onSessionsDropped,
  migrateKeysToEncrypted,
  dataDir,
  readKeys,
  readLedger,
  readNotebooks,
  readQuota,
  readLan,
  writeLan,
  saveQuota,
  readRawConfig,
  clearAiAuthFailed,
  sanitizeHiddenAis,
  isIconProvider,
  saveCustomIcon,
  removeCustomIcon,
  readCustomIcon,
  readRoles,
  readSessions,
  readStats,
  readWhiteboard,
  sanitizeSidebarWidgets,
  saveSession,
  writeKey,
  writeNotebooks,
  writeRawConfig,
  writeRoles,
  writeWhiteboard,
  type KeyProvider,
} from "./store";

function resolveDistDir(): string {
  return process.env.WORKBENCH_DIST_DIR ?? join(import.meta.dirname, "../dist");
}

const PASSCODE = process.env.WORKBENCH_PASSCODE?.trim() || "";

const sseClients = new Set<ServerResponse>();

function broadcast(event: string, payload: unknown) {
  const data = `event: ${event}\ndata: ${JSON.stringify(payload)}\n\n`;
  for (const res of sseClients) {
    if (!res.writableEnded) res.write(data);
  }
}

/** 任务自己的项目文件夹（工作区可能各有各的）；老任务没记就用设置里的。 */
function folderOf(session: TaskSession): string {
  return inferSessionWorkspacePath(session) ?? readRawConfig().workspacePath;
}

function listWorkspaces(): Workspace[] {
  return allWorkspaces(readWorkspaceList());
}

/** 只存「工作」和你建的；「临时」不存。 */
function saveWorkspaces(list: ReadonlyArray<Workspace>) {
  writeWorkspaceList(list.filter((w) => w.id !== SCRATCH_ID));
}

async function getSnapshot(): Promise<WorkbenchSnapshot> {
  const cliInstalled = await detectCliInstalled();
  const config = buildPublicConfig(cliInstalled);
  return {
    roles: withCodexSeat(readRoles(), { codexCli: cliInstalled.codex, openaiKey: config.apiKeyStatus.openai }),
    sessions: readSessions(),
    whiteboard: (() => {
      // 页面只需要关键文件；完整清单可能上千条，不往前端推。
      const board = readWhiteboard(config.workspacePath);
      return { ...board, files: pickKeyFiles(board.files, 40) };
    })(),
    notebooks: readNotebooks(),
    stats: readStats(),
    config,
    routines: readRoutines(readRoutineList()),
    wardrobe: readWardrobe(readWardrobeFile()),
  };
}

/** 定时任务的闹钟：工作台开着才走（桌面版和命令行启动都调用它）。 */
export function startWorkbenchClock() {
  startRoutineClock({
    emit: (updated) => broadcast("session", updated),
    onChange: () => {
      void getSnapshot()
        .then((snap) => broadcast("snapshot", snap))
        .catch(() => undefined);
    },
  });
}

function readBody(req: IncomingMessage): Promise<string> {
  return new Promise((resolve, reject) => {
    let body = "";
    req.on("data", (chunk: Buffer) => {
      body += chunk.toString("utf8");
      if (body.length > 2 * 1024 * 1024) reject(new Error("请求体过大"));
    });
    req.on("end", () => resolve(body));
    req.on("error", reject);
  });
}

function sendJson(res: ServerResponse, status: number, payload: unknown) {
  // 不再对别的网站开放（以前是 Access-Control-Allow-Origin: *，任何网页都能读你的任务）。
  res.writeHead(status, { "Content-Type": "application/json; charset=utf-8" });
  res.end(JSON.stringify(payload));
}

const MIME: Record<string, string> = {
  ".html": "text/html; charset=utf-8",
  ".js": "text/javascript; charset=utf-8",
  ".mjs": "text/javascript; charset=utf-8",
  ".css": "text/css; charset=utf-8",
  ".svg": "image/svg+xml",
  ".png": "image/png",
  ".jpg": "image/jpeg",
  ".jpeg": "image/jpeg",
  ".json": "application/json; charset=utf-8",
};

function serveStatic(res: ServerResponse, pathname: string) {
  const distDir = resolveDistDir();
  const rel = pathname === "/" ? "index.html" : pathname.replace(/^\/+/, "");
  const candidate = join(distDir, rel);
  const file = existsSync(candidate) ? candidate : join(distDir, "index.html");
  if (!existsSync(file)) {
    res.writeHead(200, { "Content-Type": "text/plain; charset=utf-8" });
    res.end("前端尚未构建，请运行 npm run build 或用 Vite 开发地址访问。");
    return;
  }
  const ext = extname(file).toLowerCase();
  res.writeHead(200, { "Content-Type": MIME[ext] ?? "application/octet-stream" });
  res.end(readFileSync(file));
}

function authorized(req: IncomingMessage, url: URL): boolean {
  if (!PASSCODE) return true;
  const header = req.headers["x-passcode"];
  const query = url.searchParams.get("passcode");
  return header === PASSCODE || query === PASSCODE;
}

let balanceCache: { at: number; key: string; value: ProviderBalance } | null = null;

/** 用用户自己填的 DeepSeek key 查官方余额；一分钟内重复打开不重复请求。只发给 api.deepseek.com。 */
async function deepSeekBalance(): Promise<ProviderBalance> {
  const key = readKeys().deepseek?.trim();
  const now = Date.now();
  if (!key) {
    return {
      provider: "deepseek",
      ok: false,
      reason: "no-key",
      message: "在“接口与环境”里填上 DeepSeek API key 后就能看余额",
      checkedAt: now,
    };
  }
  if (balanceCache && balanceCache.key === key && now - balanceCache.at < 60_000) return balanceCache.value;
  let value: ProviderBalance;
  try {
    const res = await fetch("https://api.deepseek.com/user/balance", {
      headers: { Authorization: `Bearer ${key}`, Accept: "application/json" },
      signal: AbortSignal.timeout(8000),
    });
    value = res.ok
      ? parseDeepSeekBalance(await res.json(), now)
      : {
          provider: "deepseek",
          ok: false,
          reason: "failed",
          message: res.status === 401 ? "DeepSeek key 不对或已失效" : `DeepSeek 暂时查不到（${res.status}）`,
          checkedAt: now,
        };
  } catch {
    value = { provider: "deepseek", ok: false, reason: "failed", message: "连不上 DeepSeek，稍后再试", checkedAt: now };
  }
  balanceCache = { at: now, key, value };
  return value;
}

export function createWorkbenchServer() {
  recoverInterruptedSessions();
  dailyBackup();
  onSessionsDropped((dropped) => {
    for (const s of dropped) {
      if (!s.worktreePath || !s.branchName) continue;
      void cleanupSandbox(folderOf(s), {
        workDir: s.worktreePath,
        isGitWorktree: true,
        branchName: s.branchName,
        beforeSnapshot: new Map(),
      }).catch(() => undefined);
    }
  });
  return http.createServer(handleRequest);
}

/** 上次关掉工作台时还在做的活：标成「上次没做完」，别一直挂着「在做」、停不了也删不掉。 */
export function recoverInterruptedSessions(): number {
  let count = 0;
  for (const s of readSessions()) {
    if (s.status !== "running" || isRunActive(s.id)) continue;
    saveSession(markInterrupted(s));
    count += 1;
  }
  return count;
}

/** 开发时 Vite 页面的地址；打包好的 App 里没有。 */
const DEV_ORIGINS = process.env.WORKBENCH_DIST_DIR ? [] : ["http://127.0.0.1:5180", "http://localhost:5180"];

function isLoopback(address: string | undefined): boolean {
  return !address || address === "127.0.0.1" || address === "::1" || address === "::ffff:127.0.0.1";
}

/** 电脑开着「在手机上用」时，把同一 Wi-Fi 的入口也打开（桌面版和命令行启动都调用它）。 */
export async function startLanIfEnabled() {
  if (!readLan().enabled) return;
  try {
    await startLan(handleRequest);
  } catch {
    // 端口打不开就算了，设置里会提示。
  }
}

async function handleRequest(req: IncomingMessage, res: ServerResponse) {
  {
    const url = new URL(req.url ?? "/", "http://127.0.0.1");
    const { pathname } = url;

    if (req.method === "OPTIONS") {
      res.writeHead(204);
      res.end();
      return;
    }

    // 只认工作台自己的页面：别的网站、改 DNS 绕进来的网页，一律不让读也不让派活。
    // 结果卡里预览的网页跑在隔离的小窗口里，它引用的图片、样式会被当成「别的网站」来要：只放行这一种只读的预览。
    const previewAsset = req.method === "GET" && /^\/api\/sessions\/[^/]+\/preview$/.test(pathname);
    if (
      pathname.startsWith("/api/") &&
      !previewAsset &&
      !sameSiteRequest({
        host: req.headers.host,
        origin: typeof req.headers.origin === "string" ? req.headers.origin : undefined,
        fetchSite: typeof req.headers["sec-fetch-site"] === "string" ? req.headers["sec-fetch-site"] : undefined,
        localOnly: isLoopback(req.socket.localAddress),
        devOrigins: DEV_ORIGINS,
      })
    ) {
      sendJson(res, 403, { ok: false, message: "只有工作台自己的页面能用这个接口。" });
      return;
    }

    if (pathname.startsWith("/api/") && !authorized(req, url)) {
      sendJson(res, 401, { ok: false, message: "需要访问口令（Passcode）" });
      return;
    }

    try {
      if (req.method === "GET" && pathname === "/api/health") {
        sendJson(res, 200, { ok: true });
        return;
      }

      if (pathname === "/api/lan" || pathname.startsWith("/api/lan/")) {
        if (req.method === "GET" && pathname === "/api/lan") {
          sendJson(res, 200, await lanInfo());
          return;
        }
        if (req.method === "POST" && pathname === "/api/lan") {
          const body = JSON.parse((await readBody(req)) || "{}") as { enabled?: unknown };
          const enabled = body.enabled === true;
          writeLan({ enabled });
          if (enabled) {
            try {
              await startLan(handleRequest);
            } catch {
              // lanInfo 会带上原因。
            }
          } else {
            await stopLan();
          }
          sendJson(res, 200, await lanInfo());
          return;
        }
        if (req.method === "POST" && pathname === "/api/lan/code") {
          refreshPairCode();
          sendJson(res, 200, await lanInfo());
          return;
        }
        const m = /^\/api\/lan\/devices\/([\w-]+)$/.exec(pathname);
        if (req.method === "DELETE" && m) {
          removeDevice(m[1]!);
          sendJson(res, 200, await lanInfo());
          return;
        }
      }

      if (req.method === "GET" && pathname === "/api/snapshot") {
        sendJson(res, 200, await getSnapshot());
        return;
      }

      if (req.method === "GET" && pathname === "/api/events") {
        res.writeHead(200, {
          "Content-Type": "text/event-stream",
          "Cache-Control": "no-cache",
          Connection: "keep-alive",
        });
        res.write("event: ping\ndata: {}\n\n");
        sseClients.add(res);
        req.on("close", () => sseClients.delete(res));
        return;
      }

      // 提示词增强：把一句话改写清楚，先给人看，不派活。
      if (req.method === "POST" && pathname === "/api/enhance") {
        const body = JSON.parse((await readBody(req)) || "{}") as { text?: unknown; mode?: unknown; sessionId?: unknown };
        const text = typeof body.text === "string" ? body.text.trim() : "";
        if (!text || text.length > ENHANCE_MAX_INPUT) {
          sendJson(res, 400, { ok: false, message: text ? "这段话太长了，先删短一点。" : "先说一句话。" });
          return;
        }
        const mode = body.mode === "revise" || body.mode === "continue" ? body.mode : "new";
        const task = typeof body.sessionId === "string" ? readSessions().find((x) => x.id === body.sessionId) : undefined;
        try {
          const out = await enhanceText({ text, mode, ...(task ? { taskTitle: task.title } : {}) });
          sendJson(res, 200, { ok: true, ...out });
        } catch (error) {
          sendJson(res, 502, { ok: false, message: error instanceof Error ? error.message : "这次没改写出来，再点一次试试。" });
        }
        return;
      }

      if (req.method === "POST" && pathname === "/api/dispatch") {
        const body = JSON.parse(await readBody(req)) as {
          prompt?: string;
          forceDemoFailOnce?: boolean;
          assigneeId?: string;
          continueSessionId?: string;
          workspaceId?: string;
        };
        const prompt = body.prompt?.trim() ?? "";
        if (!prompt) {
          sendJson(res, 400, { ok: false, message: "指令不能为空。" });
          return;
        }
        {
          const ws = listWorkspaces().find((w) => w.id === body.workspaceId);
          const folder = workspaceFolder(ws, readRawConfig().workspacePath);
          const risk = folderRisk(folder, homedir());
          if (folder && risk.level === "block") {
            sendJson(res, 400, {
              ok: false,
              message: ws?.folder ? `${risk.reason}（给「${ws.name}」换一个文件夹）` : `${risk.reason}（在设置 →「安全」里换）`,
            });
            return;
          }
        }
        let responded = false;
        const respond = (status: number, payload: unknown) => {
          if (responded) return;
          responded = true;
          sendJson(res, status, payload);
        };
        const refresh = async () => {
          try {
            broadcast("snapshot", await getSnapshot());
          } catch {
            // The client will catch up on the next snapshot.
          }
        };
        const task = dispatchUserTask(prompt, {
          forceDemoFailOnce: Boolean(body.forceDemoFailOnce),
          ...(typeof body.continueSessionId === "string" ? { continueSessionId: body.continueSessionId } : {}),
          ...(typeof body.workspaceId === "string" ? { workspaceId: body.workspaceId } : {}),
          emit: (updated: TaskSession) => broadcast("session", updated),
          onSessionCreated: (session) => {
            respond(202, { ok: true, session, background: true });
            void refresh();
          },
        });
        void task
          .then(async () => {
            await refresh();
          })
          .catch(async (error: unknown) => {
            await refresh();
            if (!responded) {
              respond(500, {
                ok: false,
                message: error instanceof Error ? error.message : String(error),
              });
            }
          });
        return;
      }

      if (req.method === "POST" && pathname === "/api/sessions/cancel-all") {
        const count = cancelAllRuns();
        sendJson(res, 200, {
          ok: true,
          count,
          message: count > 0 ? `已发送停止信号（${count} 个任务）。` : "现在没有运行中的任务。",
        });
        return;
      }

      if (req.method === "POST" && pathname.startsWith("/api/sessions/") && pathname.endsWith("/cancel")) {
        const id = pathname.split("/")[3] ?? "";
        if (!cancelRun(id)) {
          // 显示在做、其实已经没人在做了（比如上次关掉工作台时）：直接标成停下，别让人卡在这。
          const ghost = readSessions().find((s) => s.id === id && s.status === "running");
          if (ghost) {
            saveSession({ ...markInterrupted(ghost), status: "cancelled" });
            sendJson(res, 200, { ok: true, message: "停下了。" });
            return;
          }
          sendJson(res, 409, { ok: false, message: "这个任务已经不在运行了。" });
          return;
        }
        sendJson(res, 200, { ok: true, message: "已发送停止信号。" });
        return;
      }

      // 任务的小整理：改名、归档 / 取消归档。不动它的内容，也不改「最后更新」的时间，列表顺序不跳。
      // 「它记得的你」：看、加、改、删；「带进来」先挑要点给你过目，你点「记下」才存。
      if (req.method === "GET" && pathname === "/api/memory") {
        sendJson(res, 200, { ok: true, notes: readNotes(readMemoryRaw()) });
        return;
      }
      if (req.method === "POST" && pathname === "/api/memory/digest") {
        const body = JSON.parse((await readBody(req)) || "{}") as { text?: unknown; kind?: unknown };
        const text = typeof body.text === "string" ? body.text.trim() : "";
        const kind = body.kind === "chats" ? "chats" : "text";
        if (!text) {
          sendJson(res, 400, { ok: false, message: "先贴点东西进来。" });
          return;
        }
        if (text.length > IMPORT_MAX_INPUT) {
          sendJson(res, 400, { ok: false, message: `太长了，一次最多 ${IMPORT_MAX_INPUT / 10000} 万字，分几次带进来。` });
          return;
        }
        try {
          const notes = await digestImport(text, kind);
          sendJson(res, 200, { ok: true, notes });
        } catch (error) {
          sendJson(res, 502, { ok: false, message: error instanceof Error ? error.message : "这次没挑出来，再试一次。" });
        }
        return;
      }
      if (req.method === "POST" && pathname === "/api/memory") {
        const body = JSON.parse((await readBody(req)) || "{}") as { notes?: unknown; text?: unknown; source?: unknown };
        const texts = Array.isArray(body.notes) ? body.notes.filter((x): x is string => typeof x === "string") : typeof body.text === "string" ? [body.text] : [];
        if (texts.length === 0 || texts.every((t) => !cleanNote(t))) {
          sendJson(res, 400, { ok: false, message: "写一句关于你的事（电话、密码这类不记）。" });
          return;
        }
        const now = Date.now();
        const { list, added } = addNotes(readNotes(readMemoryRaw()), texts.slice(0, 20), body.source === "import" ? "import" : "you", now, () => `m-${now.toString(36)}${Math.random().toString(36).slice(2, 6)}`);
        writeMemoryRaw(list);
        sendJson(res, 200, { ok: true, added, notes: list });
        return;
      }
      if ((req.method === "POST" || req.method === "DELETE") && /^\/api\/memory\/[^/]+$/.test(pathname)) {
        const id = pathname.split("/")[3] ?? "";
        const list = readNotes(readMemoryRaw());
        const found = list.find((n) => n.id === id);
        if (!found) {
          sendJson(res, 404, { ok: false, message: "找不到这一句。" });
          return;
        }
        if (req.method === "DELETE") {
          const next = list.filter((n) => n.id !== id);
          writeMemoryRaw(next);
          sendJson(res, 200, { ok: true, notes: next });
          return;
        }
        const body = JSON.parse((await readBody(req)) || "{}") as { text?: unknown };
        const text = cleanNote(body.text);
        if (!text) {
          sendJson(res, 400, { ok: false, message: "不能是空的（电话、密码这类不记）。" });
          return;
        }
        // 你改过的就算你写的。
        const next = list.map((n) => (n.id === id ? { id: n.id, text, source: "you" as const, at: n.at } : n));
        writeMemoryRaw(next);
        sendJson(res, 200, { ok: true, notes: next });
        return;
      }

      // 定时任务：从一条做过的任务「定时再做」，改时间、暂停、删掉、现在做一次。
      // 装扮盲盒：抽一个（服务器这边算有没有盒子、抽哪套，页面改不了结果）。
      if (req.method === "POST" && pathname === "/api/wardrobe/draw") {
        const w = readWardrobe(readWardrobeFile());
        const status = boxStatus(readSessions(), w);
        const skin = status.boxes > 0 ? drawSkin(w) : null;
        if (!skin) {
          sendJson(res, 409, { ok: false, message: status.left === 0 ? "全都抽到了，等下一季上新。" : `再收下 ${status.toNext ?? 0} 个结果就能抽。` });
          return;
        }
        const next = addSkin(w, skin, status.cleared);
        writeWardrobeFile(next);
        broadcast("snapshot", await getSnapshot());
        sendJson(res, 200, { ok: true, skin: skin.id, wardrobe: next });
        return;
      }
      // 换上一套（或者 id 为空：换回默认样子）。
      if (req.method === "POST" && pathname === "/api/wardrobe/wear") {
        const body = JSON.parse((await readBody(req)) || "{}") as { id?: unknown };
        const w = readWardrobe(readWardrobeFile());
        const id = typeof body.id === "string" ? body.id : "";
        if (id && (!SKIN_BY_ID.has(id) || !w.owned.some((o) => o.id === id))) {
          sendJson(res, 400, { ok: false, message: "这套还没抽到。" });
          return;
        }
        const { wearing: _old, ...rest } = w;
        const next = id ? { ...rest, wearing: id } : rest;
        writeWardrobeFile(next);
        broadcast("snapshot", await getSnapshot());
        sendJson(res, 200, { ok: true, wardrobe: next });
        return;
      }
      if (req.method === "GET" && pathname === "/api/routines") {
        sendJson(res, 200, { ok: true, routines: readRoutines(readRoutineList()) });
        return;
      }
      if (req.method === "POST" && /^\/api\/routines(\/[^/]+)?$/.test(pathname)) {
        const id = pathname.split("/")[3];
        const body = JSON.parse((await readBody(req)) || "{}") as {
          sessionId?: unknown;
          schedule?: unknown;
          enabled?: unknown;
          title?: unknown;
          prompt?: unknown;
        };
        const list = readRoutines(readRoutineList());
        const current = id ? list.find((r) => r.id === id) : undefined;
        if (id && !current) {
          sendJson(res, 404, { ok: false, message: "找不到这条定时任务。" });
          return;
        }
        const schedule = body.schedule === undefined && current ? current.schedule : normalizeSchedule(body.schedule);
        if (!schedule) {
          sendJson(res, 400, { ok: false, message: "选一个时间（每天、工作日或每周几点）。" });
          return;
        }
        let next: Routine;
        if (current) {
          const title = typeof body.title === "string" && body.title.trim() ? body.title.trim().slice(0, ROUTINE_TITLE_MAX) : current.title;
          const prompt = typeof body.prompt === "string" && body.prompt.trim() ? body.prompt.trim().slice(0, ROUTINE_PROMPT_MAX) : current.prompt;
          next = { ...current, title, prompt, schedule, enabled: typeof body.enabled === "boolean" ? body.enabled : current.enabled };
        } else {
          if (list.length >= MAX_ROUTINES) {
            sendJson(res, 400, { ok: false, message: `最多 ${MAX_ROUTINES} 条定时任务。` });
            return;
          }
          const from = readSessions().find((x) => x.id === body.sessionId);
          const seed = from ? routineSeed(from) : null;
          if (!from || !seed) {
            sendJson(res, 404, { ok: false, message: "找不到这条任务说过的话。" });
            return;
          }
          const now = Date.now();
          next = {
            id: `r-${now.toString(36)}${Math.random().toString(36).slice(2, 6)}`,
            title: seed.title,
            prompt: seed.prompt,
            schedule,
            enabled: true,
            createdAt: now,
            fromSession: from.id,
            ...(from.workspaceId ? { workspaceId: from.workspaceId } : {}),
          };
        }
        writeRoutineList(current ? list.map((r) => (r.id === next.id ? next : r)) : [...list, next]);
        broadcast("snapshot", await getSnapshot());
        sendJson(res, 200, { ok: true, routine: next });
        return;
      }
      if (req.method === "DELETE" && /^\/api\/routines\/[^/]+$/.test(pathname)) {
        const id = pathname.split("/")[3] ?? "";
        const list = readRoutines(readRoutineList());
        if (!list.some((r) => r.id === id)) {
          sendJson(res, 404, { ok: false, message: "找不到这条定时任务。" });
          return;
        }
        // 只删闹钟；以前做出来的任务都还在。
        writeRoutineList(list.filter((r) => r.id !== id));
        broadcast("snapshot", await getSnapshot());
        sendJson(res, 200, { ok: true });
        return;
      }
      if (req.method === "POST" && /^\/api\/routines\/[^/]+\/run$/.test(pathname)) {
        const id = pathname.split("/")[3] ?? "";
        const found = readRoutines(readRoutineList()).find((r) => r.id === id);
        if (!found) {
          sendJson(res, 404, { ok: false, message: "找不到这条定时任务。" });
          return;
        }
        const result = await runRoutine(found, {
          emit: (updated) => broadcast("session", updated),
          onChange: () => {
            void getSnapshot()
              .then((snap) => broadcast("snapshot", snap))
              .catch(() => undefined);
          },
        });
        sendJson(res, result.ok ? 202 : 409, result);
        return;
      }

      // 工作区：看、建、改、删。删掉的工作区里的任务挪回「工作」，文件夹里的东西不动。
      if (req.method === "GET" && pathname === "/api/workspaces") {
        sendJson(res, 200, { ok: true, workspaces: listWorkspaces() });
        return;
      }
      if (req.method === "POST" && /^\/api\/workspaces(\/[^/]+)?$/.test(pathname)) {
        const id = pathname.split("/")[3];
        const body = JSON.parse((await readBody(req)) || "{}") as { name?: unknown; color?: unknown; folder?: unknown };
        const list = listWorkspaces();
        if (id === SCRATCH_ID) {
          sendJson(res, 400, { ok: false, message: "「临时」是自带的，改不了。" });
          return;
        }
        const current = id ? list.find((w) => w.id === id) : undefined;
        if (id && !current) {
          sendJson(res, 404, { ok: false, message: "找不到这个工作区。" });
          return;
        }
        if (!current && list.length - 1 >= MAX_WORKSPACES) {
          sendJson(res, 400, { ok: false, message: `最多建 ${MAX_WORKSPACES} 个工作区。` });
          return;
        }
        const name = body.name === undefined && current ? current.name : cleanWorkspaceName(body.name);
        if (!name) {
          sendJson(res, 400, { ok: false, message: "给工作区起个名字。" });
          return;
        }
        if (list.some((w) => w.name === name && w.id !== id)) {
          sendJson(res, 400, { ok: false, message: `已经有一个叫「${name}」的了。` });
          return;
        }
        let folder = current?.folder ?? null;
        if (body.folder === null || body.folder === "") folder = null;
        else if (typeof body.folder === "string") {
          const risk = folderRisk(body.folder, homedir());
          if (risk.level === "block") {
            sendJson(res, 400, { ok: false, message: risk.reason });
            return;
          }
          if (!existsSync(body.folder)) {
            sendJson(res, 400, { ok: false, message: "这个文件夹找不到。" });
            return;
          }
          folder = body.folder;
        }
        const next: Workspace = {
          id: current?.id ?? makeWorkspaceId(),
          name,
          color: isWorkspaceColor(body.color) ? body.color : (current?.color ?? nextColor(list)),
          folder,
        };
        saveWorkspaces(current ? list.map((w) => (w.id === next.id ? next : w)) : [...list.filter((w) => w.id !== SCRATCH_ID), next]);
        sendJson(res, 200, { ok: true, workspace: next, workspaces: listWorkspaces() });
        return;
      }
      if (req.method === "DELETE" && pathname.startsWith("/api/workspaces/")) {
        const id = pathname.split("/")[3] ?? "";
        if (id === MAIN_ID || id === SCRATCH_ID) {
          sendJson(res, 400, { ok: false, message: "自带的工作区删不了。" });
          return;
        }
        const list = listWorkspaces();
        if (!list.some((w) => w.id === id)) {
          sendJson(res, 404, { ok: false, message: "找不到这个工作区。" });
          return;
        }
        const inside = readSessions().filter((s) => s.workspaceId === id);
        if (inside.some((s) => s.status === "running" || isRunActive(s.id))) {
          sendJson(res, 409, { ok: false, message: "里面还有活在干，先停下再删。" });
          return;
        }
        for (const s of inside) {
          const { workspaceId: _gone, ...rest } = s;
          saveSession(rest);
        }
        saveWorkspaces(list.filter((w) => w.id !== id));
        broadcast("snapshot", await getSnapshot());
        sendJson(res, 200, { ok: true, moved: inside.length, workspaces: listWorkspaces() });
        return;
      }
      if (req.method === "POST" && /^\/api\/sessions\/[^/]+\/move$/.test(pathname)) {
        const id = pathname.split("/")[3] ?? "";
        const found = readSessions().find((s) => s.id === id);
        const body = JSON.parse((await readBody(req)) || "{}") as { workspaceId?: unknown };
        const target = listWorkspaces().find((w) => w.id === body.workspaceId);
        if (!found || !target) {
          sendJson(res, 404, { ok: false, message: !found ? "找不到这个任务。" : "找不到这个工作区。" });
          return;
        }
        // 只是换个地方放：任务原来在哪个文件夹干的，收下、撤销还在那里。
        const { workspaceId: _old, ...rest } = found;
        saveSession(target.id === MAIN_ID ? rest : { ...rest, workspaceId: target.id });
        broadcast("snapshot", await getSnapshot());
        sendJson(res, 200, { ok: true });
        return;
      }

      if (req.method === "POST" && /^\/api\/sessions\/[^/]+\/(rename|archive|pin)$/.test(pathname)) {
        const [, , , id = "", action] = pathname.split("/");
        const found = readSessions().find((session) => session.id === id);
        if (!found) {
          sendJson(res, 404, { ok: false, message: "找不到这个任务。" });
          return;
        }
        const body = JSON.parse((await readBody(req)) || "{}") as { title?: unknown; archived?: unknown; pinned?: unknown };
        if (action === "pin") {
          const { pinned: _was, ...rest } = found;
          // 置顶的同时放回列表（归档的看不见，钉着也没用）。
          const { archived: _a, ...unarchived } = rest;
          saveSession(body.pinned === false ? rest : { ...unarchived, pinned: true });
        } else if (action === "rename") {
          const title = cleanTitle(body.title);
          if (!title) {
            sendJson(res, 400, { ok: false, message: "名字不能是空的。" });
            return;
          }
          saveSession({ ...found, title });
        } else {
          const archived = body.archived !== false;
          if (archived && !canTidy(found)) {
            sendJson(res, 409, { ok: false, message: "它还在干活，先停下再归档。" });
            return;
          }
          const { archived: _old, pinned: _pinned, ...rest } = found;
          // 归档时顺手取消置顶；放回列表时保持原样不再钉上。
          saveSession(archived ? { ...rest, archived: true } : { ...rest, ...(found.pinned ? { pinned: true } : {}) });
        }
        broadcast("snapshot", await getSnapshot());
        sendJson(res, 200, { ok: true });
        return;
      }

      if (req.method === "POST" && pathname.startsWith("/api/sessions/") && pathname.endsWith("/revise")) {
        const id = pathname.split("/")[3] ?? "";
        const found = readSessions().find((session) => session.id === id);
        if (!found) {
          sendJson(res, 404, { ok: false, message: "没找到这个任务" });
          return;
        }
        if (found.status === "running" || isRunActive(found.id)) {
          sendJson(res, 409, { ok: false, message: "任务还在做，等它停下来再说。" });
          return;
        }
        if (!canRevise(found)) {
          sendJson(res, 409, { ok: false, message: "只有做好了还没收下、或者停下来等你的任务能接着改。" });
          return;
        }
        if (!existsSync(folderOf(found))) {
          sendJson(res, 409, { ok: false, message: "这个任务的项目文件夹找不到了，没法接着改。" });
          return;
        }
        const body = JSON.parse((await readBody(req)) || "{}") as { notes?: unknown };
        const notes = cleanNotes(body.notes);
        if (notes.length === 0) {
          sendJson(res, 400, { ok: false, message: "写一句想怎么改，再发给它。" });
          return;
        }
        let responded = false;
        const respond = (status: number, payload: unknown) => {
          if (responded) return;
          responded = true;
          sendJson(res, status, payload);
        };
        const refresh = async () => {
          try {
            broadcast("snapshot", await getSnapshot());
          } catch {
            // Client catches up on next snapshot.
          }
        };
        const task = dispatchUserTask(revisionText(notes), {
          reviseSessionId: found.id,
          revisePrompt: revisionPrompt(found, notes),
          emit: (updated: TaskSession) => broadcast("session", updated),
          onSessionCreated: (session) => {
            respond(202, { ok: true, session, background: true });
            void refresh();
          },
        });
        void task
          .then(async () => {
            await refresh();
          })
          .catch(async (error: unknown) => {
            await refresh();
            if (!responded) {
              respond(500, { ok: false, message: error instanceof Error ? error.message : String(error) });
            }
          });
        return;
      }

      // 结果卡里的预览：只给这次改过的、能直接看的文件（网页、图片），而且只从副本或项目文件夹里读。
      if (req.method === "GET" && pathname.startsWith("/api/sessions/") && pathname.endsWith("/preview")) {
        const id = pathname.split("/")[3] ?? "";
        const rel = url.searchParams.get("path") ?? "";
        const found = readSessions().find((s) => s.id === id);
        const files = found ? [...(found.deliveredFiles ?? []), ...(found.touchedFiles ?? [])] : [];
        const kind = previewOf(rel);
        const base = found ? resultRoot(folderOf(found), found.merged ? null : found.worktreePath) : null;
        const target = base && kind && files.includes(rel) ? resolveInProject(base, rel) : null;
        if (!target || !existsSync(target) || !realpathSync(target).startsWith(`${realpathSync(base!)}/`)) {
          sendJson(res, 404, { ok: false, message: "这个文件看不了" });
          return;
        }
        res.writeHead(200, {
          "Content-Type": kind!.mime,
          "Cache-Control": "no-store",
          "X-Content-Type-Options": "nosniff",
          // 网页放在不能跑脚本、拿不到工作台任何东西的小窗里。
          "Content-Security-Policy": "sandbox; default-src 'none'; img-src 'self' data:; style-src 'unsafe-inline'; font-src data:",
        });
        res.end(readFileSync(target));
        return;
      }

      if (req.method === "POST" && pathname.startsWith("/api/sessions/") && pathname.endsWith("/approve")) {
        const id = pathname.split("/")[3] ?? "";
        const sessions = readSessions();
        const found = sessions.find((s) => s.id === id);
        if (!found) {
          sendJson(res, 404, { ok: false, message: "没找到这个任务" });
          return;
        }
        // 收工保护：已收工、运行中、非「等待批准」都不允许再合并，避免重复合并或半途合并。
        if (found.status === "done" || found.merged) {
          sendJson(res, 409, { ok: false, message: "这个任务已经收工了，不能重复批准。" });
          return;
        }
        if (isRunActive(id) || found.status === "running") {
          sendJson(res, 409, { ok: false, message: "任务还在运行，等它跑完再来批准收工。" });
          return;
        }
        if (found.status !== "waiting_approval") {
          sendJson(res, 409, {
            ok: false,
            message: "这个任务当前不是「等待批准」状态，不能收工。",
          });
          return;
        }
        // 副本已经不在了（被清理过）：没改文件的活（写东西、回答）没有要合并的，直接收下；
        // 改了文件的活就找不回来了，说清楚让它重做，不当成「审查后又变了」。
        let approving = found;
        if (found.worktreePath && !existsSync(found.worktreePath)) {
          if ((found.touchedFiles ?? []).length === 0) {
            approving = { ...found, worktreePath: undefined, branchName: undefined, reviewedCommit: undefined };
          } else {
            const lost: TaskSession = {
              ...found,
              status: "paused",
              steps: [
                ...found.steps,
                {
                  id: `${Date.now().toString(36)}-lost`,
                  kind: "alert",
                  title: "改好的副本找不到了",
                  content: "这次改的文件放在一份副本里，副本已经被清理掉了，收不进来。点「再改改」说一句，让它们重新做一遍。你的项目没有被动过。",
                  status: "reject",
                  at: Date.now(),
                },
              ],
              updatedAt: Date.now(),
            };
            saveSession(lost);
            broadcast("session", lost);
            broadcast("snapshot", await getSnapshot());
            sendJson(res, 409, { ok: false, message: "改好的副本找不到了", session: lost });
            return;
          }
        }
        if (approving.reviewedCommit && approving.worktreePath) {
          const fresh = await reviewedWorktreeMatches(approving.worktreePath, approving.reviewedCommit);
          if (!fresh.ok) {
            const blocked: TaskSession = {
              ...found,
              status: "paused",
              steps: [
                ...found.steps,
                {
                  id: `${Date.now().toString(36)}-stale`,
                  kind: "alert",
                  title: "审查后的代码又变了，已阻止合并",
                  content: fresh.message,
                  status: "reject",
                  at: Date.now(),
                },
              ],
              updatedAt: Date.now(),
            };
            saveSession(blocked);
            broadcast("session", blocked);
            broadcast("snapshot", await getSnapshot());
            sendJson(res, 409, { ok: false, message: fresh.message, session: blocked });
            return;
          }
        }
        const mergeRes = await mergeSandboxToWorkspace({
          workspacePath: folderOf(found),
          worktreePath: approving.worktreePath,
          branchName: approving.branchName,
          commitTitle: found.title,
        });
        if (!mergeRes.ok) {
          // 只是你项目里有没提交的改动撞上了：什么都没动，任务仍然等你收下，处理好再点一次就行。
          const retryable = mergeRes.reason === "local-changes";
          const paused: TaskSession = {
            ...found,
            status: retryable ? "waiting_approval" : "paused",
            steps: [
              ...found.steps,
              {
                id: `${Date.now().toString(36)}-merge-err`,
                kind: "alert",
                title: retryable ? "先停一下：你的项目里有没保存的改动" : "改动放不进去，已退回",
                content: mergeRes.detail ? `${mergeRes.message}\n\n\`\`\`log\n${mergeRes.detail}\n\`\`\`` : mergeRes.message,
                status: "reject",
                at: Date.now(),
              },
            ],
            updatedAt: Date.now(),
          };
          saveSession(paused);
          broadcast("session", paused);
          broadcast("snapshot", await getSnapshot());
          sendJson(res, 409, { ok: false, message: mergeRes.message, session: paused });
          return;
        }

        const mergeInfo =
          mergeRes.mergeCommit && mergeRes.preMergeHead
            ? {
                preMergeHead: mergeRes.preMergeHead,
                mergeCommit: mergeRes.mergeCommit,
                mergedAt: Date.now(),
              }
            : undefined;
        const stepsWithReceipt = found.steps.map((step) =>
          step.kind === "receipt" && step.receipt && mergeInfo
            ? { ...step, receipt: { ...step.receipt, mergeInfo } }
            : step,
        );
        const updated: TaskSession = {
          ...found,
          status: "done",
          merged: true,
          deliveredFiles: mergeRes.mergedFiles,
          ...(mergeInfo ? { mergeInfo } : {}),
          worktreePath: undefined,
          branchName: undefined,
          steps: [
            ...stepsWithReceipt,
            {
              id: `${Date.now().toString(36)}-merged`,
              kind: "summary",
              title: "收下了，已经放进你的项目 ✓",
              content: mergeInfo
                ? `${mergeRes.message}\n反悔的话，可以点「撤销这次收工」。\n\n\`\`\`log\n收工提交：${mergeInfo.mergeCommit.slice(0, 7)}\n\`\`\``
                : mergeRes.message,
              status: "pass",
              at: Date.now(),
            },
          ],
          updatedAt: Date.now(),
        };
        saveSession(updated);
        // 人批准了才记到白板上：下一单的 AI 就知道这单做了什么、还剩什么。
        try {
          const boardPath = found.workspacePath ?? readRawConfig().workspacePath;
          writeWhiteboard(recordApproved(readWhiteboard(boardPath), updated), boardPath);
        } catch {
          // 白板写失败不影响收工。
        }
        broadcast("session", updated);
        broadcast("snapshot", await getSnapshot());
        sendJson(res, 200, { ok: true, session: updated, message: mergeRes.message });
        // 收下了：从这次的活里学一两句关于你的事（后台做，不耽误你）。
        void learnFromSession(updated).then((added) => {
          if (added.length > 0) broadcast("memory", { sessionId: updated.id, added });
        });
        return;
      }

      if (req.method === "POST" && pathname.startsWith("/api/sessions/") && pathname.endsWith("/rollback")) {
        const id = pathname.split("/")[3] ?? "";
        const found = readSessions().find((s) => s.id === id);
        if (!found) {
          sendJson(res, 404, { ok: false, message: "没找到这个任务" });
          return;
        }
        if (!found.mergeInfo) {
          sendJson(res, 400, { ok: false, message: "这次任务没有可撤销的收工提交。" });
          return;
        }
        if (found.rolledBack) {
          sendJson(res, 400, { ok: false, message: "这次收工已经撤销过了。" });
          return;
        }
        const rollbackRes = await rollbackMergeToWorkspace({
          workspacePath: folderOf(found),
          mergeCommit: found.mergeInfo.mergeCommit,
        });
        if (!rollbackRes.ok) {
          sendJson(res, 409, { ok: false, message: rollbackRes.message });
          return;
        }
        const rolledBack: TaskSession = {
          ...found,
          rolledBack: true,
          steps: [
            ...found.steps,
            {
              id: `${Date.now().toString(36)}-rollback`,
              kind: "summary",
              title: "已撤销这次收工 ↺",
              content: `${rollbackRes.message}\n原收工提交：${found.mergeInfo.mergeCommit.slice(0, 7)}`,
              status: "pass",
              at: Date.now(),
            },
          ],
          updatedAt: Date.now(),
        };
        saveSession(rolledBack);
        // 撤销了收工，白板上那条「做完了」也撤掉。
        try {
          const boardPath = found.workspacePath ?? readRawConfig().workspacePath;
          const board = readWhiteboard(boardPath);
          writeWhiteboard(
            { ...board, done: (board.done ?? []).filter((d) => d.sessionId !== found.id), updatedAt: Date.now() },
            boardPath,
          );
        } catch {
          // 不影响撤销。
        }
        broadcast("session", rolledBack);
        broadcast("snapshot", await getSnapshot());
        sendJson(res, 200, { ok: true, session: rolledBack, message: rollbackRes.message });
        return;
      }

      if (req.method === "DELETE" && pathname === "/api/sessions") {
        const sessions = readSessions();
        if (sessions.some((session) => session.status === "running")) {
          sendJson(res, 409, {
            ok: false,
            message: "还有任务在跑。先停止任务，再清空记录。",
          });
          return;
        }
        const sessionsPath = join(dataDir(), "sessions.json");
        const bytesBefore = existsSync(sessionsPath) ? statSync(sessionsPath).size : 0;
        for (const session of sessions) {
          if (session.worktreePath && session.branchName) {
            await cleanupSandbox(folderOf(session), {
              workDir: session.worktreePath,
              isGitWorktree: true,
              branchName: session.branchName,
              beforeSnapshot: new Map(),
            });
          }
        }
        clearSessions();
        const bytesAfter = existsSync(sessionsPath) ? statSync(sessionsPath).size : 0;
        broadcast("snapshot", await getSnapshot());
        sendJson(res, 200, {
          ok: true,
          cleared: sessions.length,
          freedBytes: Math.max(0, bytesBefore - bytesAfter),
        });
        return;
      }

      if (req.method === "DELETE" && pathname.startsWith("/api/sessions/")) {
        const id = pathname.split("/")[3] ?? "";
        const found = readSessions().find((s) => s.id === id);
        if (isRunActive(id) || found?.status === "running") {
          sendJson(res, 409, {
            ok: false,
            message: "这个任务还在跑。先点「停止」，等它变成已取消，再删除。",
          });
          return;
        }
        if (found?.worktreePath && found.branchName) {
          await cleanupSandbox(folderOf(found), {
            workDir: found.worktreePath,
            isGitWorktree: true,
            branchName: found.branchName,
            beforeSnapshot: new Map(),
          });
        }
        deleteSession(id);
        broadcast("snapshot", await getSnapshot());
        sendJson(res, 200, { ok: true });
        return;
      }

      if (req.method === "POST" && pathname === "/api/roles") {
        const input = JSON.parse(await readBody(req)) as Partial<AgentRole>;
        const existing = readRoles();
        const check = validateNewRoleInput(
          {
            id: input.id,
            name: input.name ?? "",
            track: input.track === "content" ? "content" : "code",
            writable: Boolean(input.writable),
            instructions: input.instructions ?? "",
            whenToUse: input.whenToUse ?? "",
          },
          existing,
        );
        if (!check.ok) {
          sendJson(res, 400, check);
          return;
        }
        const target = existing.find((r) => r.id === input.id);
        const isCore = Boolean(target?.isCore);
        const lockedReadOnly = isCore && (target?.layer === "lead" || target?.layer === "review");
        const nextRole: AgentRole = {
          id: target?.id ?? `role-${Date.now().toString(36)}`,
          name: input.name!.trim(),
          ...(isCore ? { isCore: true } : {}),
          layer: target?.layer ?? (input.writable || input.track === "content" ? "execute" : "review"),
          track: input.track === "content" ? "content" : "code",
          runner: (input.runner ?? target?.runner ?? "demo") as RunnerKind,
          model: input.model?.trim() || target?.model || "演练模式",
          effort: normalizeEffort(input.effort) ?? target?.effort,
          writable: lockedReadOnly ? false : Boolean(input.writable),
          enabled: input.enabled ?? target?.enabled ?? true,
          instructions: input.instructions!.trim(),
          whenToUse: input.whenToUse!.trim(),
        };
        const updated = target
          ? existing.map((r) => (r.id === target.id ? nextRole : r))
          : [...existing, nextRole];
        writeRoles(updated);
        broadcast("snapshot", await getSnapshot());
        sendJson(res, 200, { ok: true, role: nextRole, warning: check.warning });
        return;
      }

      if (req.method === "POST" && pathname === "/api/roles/reset") {
        writeRoles(DEFAULT_ROLES);
        broadcast("snapshot", await getSnapshot());
        sendJson(res, 200, { ok: true });
        return;
      }

      if (req.method === "DELETE" && pathname.startsWith("/api/roles/")) {
        const id = pathname.split("/")[3] ?? "";
        const existing = readRoles();
        const target = existing.find((r) => r.id === id);
        if (target?.isCore) {
          sendJson(res, 400, { ok: false, message: "3 个核心默认角色不能删除，只能改配置。" });
          return;
        }
        writeRoles(existing.filter((r) => r.id !== id));
        broadcast("snapshot", await getSnapshot());
        sendJson(res, 200, { ok: true });
        return;
      }

      if (req.method === "GET" && pathname === "/api/quota") {
        // 订阅额度：Claude 的在每次用 Claude Code 干完活后自动更新；Codex 点「刷新」时问它自己的 app-server。
        if (url.searchParams.get("refresh") === "1") {
          const codex = await readCodexQuota();
          if (codex) saveQuota(codex);
        }
        sendJson(res, 200, { ok: true, quotas: readQuota() });
        return;
      }

      if (req.method === "GET" && pathname === "/api/spend") {
        // 额度和花销：账本算出今天/这周/这个月/一共，额度是两家命令行自己报的，余额问 DeepSeek 官方。
        if (url.searchParams.get("refresh") === "1") {
          const codex = await readCodexQuota();
          if (codex) saveQuota(codex);
        }
        const roles = readRoles();
        const totals = spendTotals(readLedger(), (id) => roles.find((role) => role.id === id)?.runner);
        const balances = url.searchParams.get("balance") === "1" ? [await deepSeekBalance()] : [];
        sendJson(res, 200, { totals, quotas: readQuota(), balances, now: Date.now() } satisfies SpendReport);
        return;
      }

      if (req.method === "GET" && pathname === "/api/usage") {
        const roles = readRoles();
        const summary = summarizeUsage(readLedger(), (id) => roles.find((role) => role.id === id)?.runner);
        const balances = url.searchParams.get("balance") === "1" ? [await deepSeekBalance()] : [];
        sendJson(res, 200, { summary, balances } satisfies UsageReport);
        return;
      }

      if (req.method === "POST" && pathname === "/api/config") {
        const body = JSON.parse(await readBody(req)) as {
          workspacePath?: string;
          gateCommand?: string;
          maxReworkRounds?: number;
          timeoutSeconds?: number;
          demoMode?: boolean;
          onboardingDone?: boolean;
          simpleMode?: boolean;
          autoModelUpgrade?: boolean;
          rewardHints?: boolean;
          rewardSound?: boolean;
          language?: string;
          replyLanguage?: string;
          showHud?: boolean;
          sidebarWidgets?: unknown;
          appearance?: AppearanceSettings;
          customEndpoint?: { baseUrl?: string; defaultModel?: string };
          keys?: Partial<Record<KeyProvider, string | null>>;
          hiddenAis?: unknown;
          hudScale?: unknown;
        };
        if (typeof body.workspacePath === "string" && body.workspacePath.trim()) {
          const risk = folderRisk(body.workspacePath, homedir());
          if (risk.level === "block") {
            sendJson(res, 400, { ok: false, message: risk.reason });
            return;
          }
        }
        if (body.keys) {
          for (const [provider, val] of Object.entries(body.keys)) {
            if (isValidApiProviderId(provider)) {
              writeKey(provider, val ?? null);
              if (val) clearAiAuthFailed(API_PROVIDER_BY_ID[provider].runner);
            }
          }
        }
        writeRawConfig({
          ...(body.hiddenAis !== undefined ? { hiddenAis: sanitizeHiddenAis(body.hiddenAis) } : {}),
          ...(body.workspacePath !== undefined ? { workspacePath: body.workspacePath } : {}),
          ...(body.gateCommand !== undefined ? { gateCommand: body.gateCommand } : {}),
          ...(body.maxReworkRounds !== undefined
            ? { maxReworkRounds: Math.min(2, Math.max(0, body.maxReworkRounds)) }
            : {}),
          ...(body.timeoutSeconds !== undefined ? { timeoutSeconds: body.timeoutSeconds } : {}),
          ...(body.demoMode !== undefined ? { demoMode: body.demoMode } : {}),
          ...(body.onboardingDone !== undefined ? { onboardingDone: body.onboardingDone } : {}),
          ...(body.simpleMode !== undefined ? { simpleMode: Boolean(body.simpleMode) } : {}),
          ...(body.autoModelUpgrade !== undefined ? { autoModelUpgrade: body.autoModelUpgrade === true } : {}),
          ...(body.rewardHints !== undefined ? { rewardHints: body.rewardHints !== false } : {}),
          ...(body.rewardSound !== undefined ? { rewardSound: body.rewardSound !== false } : {}),
          ...(body.language === "system" || body.language === "zh" || body.language === "en" ? { language: body.language } : {}),
          ...(body.replyLanguage === "zh" || body.replyLanguage === "en" ? { replyLanguage: body.replyLanguage } : {}),
          ...(body.showHud !== undefined ? { showHud: Boolean(body.showHud) } : {}),
          ...(body.sidebarWidgets !== undefined
            ? { sidebarWidgets: sanitizeSidebarWidgets(body.sidebarWidgets) }
            : {}),
          ...(body.appearance !== undefined ? { appearance: body.appearance } : {}),
          ...(body.customEndpoint?.baseUrl !== undefined
            ? { customBaseUrl: body.customEndpoint.baseUrl.trim() }
            : {}),
          ...(body.customEndpoint?.defaultModel !== undefined
            ? { customModel: body.customEndpoint.defaultModel.trim() }
            : {}),
        });
        broadcast("snapshot", await getSnapshot());
        sendJson(res, 200, { ok: true });
        return;
      }

      if (req.method === "POST" && pathname === "/api/setup/auto") {
        const body = JSON.parse(await readBody(req)) as {
          preset?: SetupPreset;
          workspacePath?: string;
          gateCommand?: string;
          customEndpoint?: { baseUrl?: string; defaultModel?: string };
          keys?: Partial<Record<KeyProvider, string | null>>;
        };
        if (typeof body.workspacePath === "string" && body.workspacePath.trim()) {
          const risk = folderRisk(body.workspacePath, homedir());
          if (risk.level === "block") {
            sendJson(res, 400, { ok: false, message: risk.reason });
            return;
          }
        }
        if (body.keys) {
          for (const [provider, val] of Object.entries(body.keys)) {
            if (isValidApiProviderId(provider) && val && val.trim()) {
              writeKey(provider, val.trim());
              clearAiAuthFailed(API_PROVIDER_BY_ID[provider].runner);
            }
          }
        }
        if (
          body.workspacePath !== undefined ||
          body.gateCommand !== undefined ||
          body.customEndpoint !== undefined
        ) {
          writeRawConfig({
            ...(body.workspacePath !== undefined ? { workspacePath: body.workspacePath } : {}),
            ...(body.gateCommand !== undefined ? { gateCommand: body.gateCommand } : {}),
            ...(body.customEndpoint?.baseUrl !== undefined
              ? { customBaseUrl: body.customEndpoint.baseUrl.trim() }
              : {}),
            ...(body.customEndpoint?.defaultModel !== undefined
              ? { customModel: body.customEndpoint.defaultModel.trim() }
              : {}),
          });
        }
        const snap = await getSnapshot();
        const plan = buildAutoSetupPlan({
          preset: body.preset ?? "auto",
          roles: snap.roles,
          cliInstalled: snap.config.cliInstalled,
          apiKeyStatus: snap.config.apiKeyStatus,
          customEndpoint: snap.config.customEndpoint,
        });
        if (!plan.ok) {
          sendJson(res, 400, plan);
          return;
        }
        writeRoles(plan.roles);
        writeRawConfig({ demoMode: plan.demoMode, onboardingDone: true });
        const nextSnap = await getSnapshot();
        broadcast("snapshot", nextSnap);
        sendJson(res, 200, { ok: true, summary: plan.summary, snapshot: nextSnap });
        return;
      }

      if (req.method === "POST" && pathname === "/api/setup/test") {
        const body = JSON.parse(await readBody(req)) as {
          target?: RunnerKind;
          key?: string;
          baseUrl?: string;
        };
        const target = body.target ?? "claude-cli";
        const result = await testSetupTarget(target, body.key, body.baseUrl);
        sendJson(res, 200, result);
        return;
      }

      if (req.method === "GET" && pathname === "/api/models") {
        const runner = (url.searchParams.get("runner") ?? "demo") as RunnerKind;
        const models = await fetchModelsForRunner(runner);
        sendJson(res, 200, { ok: true, models });
        return;
      }

      if (req.method === "POST" && pathname === "/api/fallback/dsh") {
        const updated = withDshLead(readRoles());
        if (!updated.some((role) => role.layer === "lead" && role.runner === "dsh-cli")) {
          sendJson(res, 400, { ok: false, message: "没有可切换的总控角色。" });
          return;
        }
        writeRoles(updated);
        broadcast("snapshot", await getSnapshot());
        sendJson(res, 200, { ok: true, message: "已让 DSH 先顶总控，Claude 修好后可在高级模式改回。" });
        return;
      }

      if (req.method === "GET" && pathname === "/api/safety") {
        sendJson(res, 200, { ok: true, items: await gatherSafety() });
        return;
      }
      if (req.method === "POST" && pathname === "/api/safety/fix") {
        const body = JSON.parse((await readBody(req)) || "{}") as { fix?: string };
        const folder = readRawConfig().workspacePath;
        if (folderRisk(folder, homedir()).level === "block") {
          sendJson(res, 400, { ok: false, message: "先换一个合适的项目文件夹。", items: await gatherSafety() });
          return;
        }
        const result =
          body.fix === "protect"
            ? await protectWorkspace(folder)
            : body.fix === "hide-secrets"
              ? await hideSecrets(folder)
              : { ok: false, message: "不认识这个操作。" };
        sendJson(res, result.ok ? 200 : 400, { ...result, items: await gatherSafety() });
        return;
      }
      if (req.method === "POST" && pathname === "/api/workspace/init-git") {
        const result = await protectWorkspace(readRawConfig().workspacePath);
        sendJson(res, result.ok ? 200 : 400, result);
        return;
      }

      if (req.method === "GET" && pathname === "/api/privacy") {
        const keys = readKeys();
        const cfg = readRawConfig();
        const outbound = [
          ...API_PROVIDER_SPECS.filter((spec) => Boolean(keys[spec.id])).map((spec) => ({
            name: spec.name,
            url: spec.baseUrl,
          })),
          ...(cfg.customBaseUrl.trim()
            ? [{ name: "自定义 / 本地接口", url: cfg.customBaseUrl.trim() }]
            : []),
        ];
        const cliRoles = readRoles()
          .filter((role) => role.enabled && role.runner.endsWith("-cli"))
          .map((role) => `${role.name}（${role.runner}，由本机 CLI 自己联网）`);
        const fileNames = [
          "roles.json",
          "config.json",
          "keys.json",
          "sessions.json",
          "stats.json",
          "ledger.json",
          "notebooks.json",
          "whiteboard.json",
        ];
        const files = fileNames
          .map((name) => {
            const path = join(dataDir(), name);
            return existsSync(path) ? { name, bytes: statSync(path).size } : null;
          })
          .filter((item): item is { name: string; bytes: number } => Boolean(item));
        let encrypted = false;
        try {
          const raw = JSON.parse(readFileSync(join(dataDir(), "keys.json"), "utf8")) as unknown;
          encrypted = isEncryptedKeys(raw);
        } catch {
          encrypted = false;
        }
        const keychain = encrypted && Boolean(getMasterKey());
        sendJson(res, 200, {
          ok: true,
          generatedAt: Date.now(),
          dataDir: dataDir(),
          workspacePath: cfg.workspacePath,
          files,
          totalBytes: files.reduce((sum, file) => sum + file.bytes, 0),
          outbound,
          cliRoles,
          keyStorage: keychain ? "keychain" : encrypted ? "encrypted" : "plain",
          telemetry: false,
          readsForeignCredentials: false,
          localOnly: (process.env.HOST ?? "127.0.0.1") === "127.0.0.1" && !lanRunning(),
          passcode: Boolean(PASSCODE),
        });
        return;
      }

      if (pathname.startsWith("/api/")) {
        sendJson(res, 404, { ok: false, message: "接口不存在" });
        return;
      }

      serveStatic(res, pathname);
    } catch (error) {
      sendJson(res, 500, {
        ok: false,
        message: error instanceof Error ? error.message : String(error),
      });
    }
  }
}

function lanUrls(port: number): string[] {
  const urls: string[] = [];
  const nets = networkInterfaces();
  for (const list of Object.values(nets)) {
    for (const addr of list ?? []) {
      if (addr.family === "IPv4" && !addr.internal) {
        urls.push(`http://${addr.address}:${port}`);
      }
    }
  }
  return urls;
}

if (process.argv[1] && import.meta.url === pathToFileURL(resolve(process.argv[1])).href) {
  migrateKeysToEncrypted();
  const port = Number(process.env.PORT ?? 3210);
  const host = process.env.HOST ?? "127.0.0.1";
  const server = createWorkbenchServer();
  startWorkbenchClock();
  void startLanIfEnabled();
  server.listen(port, host, () => {
    console.log(`AI 小团队调度工作台已启动：`);
    console.log(`- 本机打开：http://127.0.0.1:${port}`);
    const localOnly = host === "127.0.0.1" || host === "localhost" || host === "::1";
    if (!localOnly) {
      for (const u of lanUrls(port)) {
        console.log(`- 手机/局域网打开：${u}`);
      }
    }
  });
}
