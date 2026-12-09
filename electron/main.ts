import {
  app,
  BrowserWindow,
  dialog,
  globalShortcut,
  ipcMain,
  Menu,
  nativeImage,
  nativeTheme,
  Notification,
  screen,
  shell,
  systemPreferences,
  Tray,
  type NativeImage,
} from "electron";
import { existsSync, mkdirSync, readFileSync, realpathSync, writeFileSync } from "node:fs";
import type http from "node:http";
import { join } from "node:path";

import { createWorkbenchServer, startLanIfEnabled, startWorkbenchClock } from "../server/index";
import { activeRunCount, cancelAllRuns, pendingRunCount } from "../server/running";
import { migrateKeysToEncrypted, readRawConfig, readSessions } from "../server/store";
import { canOpenDirectly, resolveInProject, resultRoot } from "../shared/delivery";
import { inferSessionWorkspacePath } from "../server/rework";
import { miniPlacement, MINI_SIZE, type MiniState } from "../shared/mini";
import { resolveLanguage, toEnglish } from "../shared/i18n";
import { trayBitmap, trayFrame, trayTitle, type TrayMood } from "../shared/tray-art";

app.setPath("userData", process.env.AI_WORKBENCH_DATA_DIR ?? join(app.getPath("appData"), "AI Workbench"));
process.env.WORKBENCH_DATA_DIR ??= join(app.getPath("userData"), "data");
process.env.WORKBENCH_DIST_DIR ??= join(import.meta.dirname, "../dist");
if (!process.env.WORKBENCH_DEFAULT_WORKSPACE) {
  const docsWorkspace = join(app.getPath("documents"), "AI工作台项目");
  mkdirSync(docsWorkspace, { recursive: true });
  process.env.WORKBENCH_DEFAULT_WORKSPACE = docsWorkspace;
}

const QUICK_ASK = "CommandOrControl+Shift+Space";

let server: http.Server | null = null;
let serverUrl = "";
let mainWindow: BrowserWindow | null = null;
let miniWindow: BrowserWindow | null = null;
/* ---------- 菜单栏图标：App 图标的单色简化版，兼当状态灯 ---------- */

let tray: Tray | null = null;
const trayFrames = new Map<number, NativeImage>();
let trayTick = 0;
let trayMood: TrayMood = "idle";

function trayImage(frame: number): NativeImage {
  let image = trayFrames.get(frame);
  if (!image) {
    const art = trayBitmap(frame, 2);
    image = nativeImage.createFromBitmap(Buffer.from(art.bgra), {
      width: art.width,
      height: art.height,
      scaleFactor: 2,
    });
    image.setTemplateImage(true);
    trayFrames.set(frame, image);
  }
  return image;
}

/** 菜单栏图标的状态：有活在干、有几件等你看。 */
function readTrayState() {
  try {
    const sessions = readSessions();
    const running = sessions.filter((s) => s.status === "running").sort((a, b) => b.updatedAt - a.updatedAt);
    const waitingCount = sessions.filter((s) => s.status === "waiting_approval" || s.status === "paused").length;
    const mood: TrayMood = running.length > 0 ? "working" : waitingCount > 0 ? "waiting" : "idle";
    return { mood, waitingCount, title: running[0]?.title ?? "" };
  } catch {
    return null;
  }
}

/** 菜单、提示框跟着界面语言走。 */
function tr(text: string): string {
  let pref: "system" | "zh" | "en" = "system";
  try {
    pref = readRawConfig().language;
  } catch {
    // 读不到设置就跟系统。
  }
  return resolveLanguage(pref, app.getLocale()) === "en" ? toEnglish(text) : text;
}

function buildTrayMenu() {
  const state = readTrayState();
  const headline = !state
    ? "AI 工作台"
    : state.waitingCount > 0
      ? `${state.waitingCount} 件等你看`
      : state.mood === "working"
        ? `正在做：${state.title}`
        : "现在没有活在做";
  return Menu.buildFromTemplate([
    { label: tr(headline.length > 40 ? `${headline.slice(0, 40)}…` : headline), enabled: false },
    { type: "separator" },
    { label: tr("新任务…"), accelerator: "CommandOrControl+Shift+Space", click: () => quickAsk() },
    { label: tr("打开工作台"), click: () => showMainWindow() },
    { label: tr(miniWindow?.isVisible() ? "隐藏小面板" : "显示小面板"), click: () => toggleMini() },
    { type: "separator" },
    { label: tr("退出 AI 工作台"), role: "quit" },
  ]);
}

/** 每 0.4 秒一拍：按状态换帧；每 3 秒重读一次任务状态（几十 KB 的本机 JSON）。 */
function createTray() {
  if (tray) return;
  tray = new Tray(trayImage(-1));
  tray.setToolTip(tr("AI 工作台"));
  tray.on("click", () => tray?.popUpContextMenu(buildTrayMenu()));
  tray.on("right-click", () => tray?.popUpContextMenu(buildTrayMenu()));
  let shown = Number.NaN;
  const refresh = () => {
    const state = readTrayState();
    trayMood = state?.mood ?? "idle";
    tray?.setTitle(trayTitle(state?.waitingCount ?? 0), { fontType: "monospacedDigit" });
    tray?.setToolTip(tr(
      state?.waitingCount
        ? `AI 工作台：${state.waitingCount} 件等你看`
        : state?.mood === "working"
          ? `AI 工作台：正在做「${state.title}」`
          : "AI 工作台",
    ));
  };
  refresh();
  setInterval(refresh, 3000);
  setInterval(() => {
    trayTick += 1;
    const reduce = systemPreferences.getAnimationSettings?.().prefersReducedMotion ?? false;
    const frame = reduce ? (trayMood === "idle" ? -1 : 1) : trayFrame(trayMood, trayTick);
    if (frame !== shown) {
      shown = frame;
      tray?.setImage(trayImage(frame));
    }
  }, 400);
}

const DEFAULT_PORT = 51_317;

function portFile(): string {
  return join(app.getPath("userData"), "port.json");
}

function readPreferredPort(): number {
  try {
    const port = Number((JSON.parse(readFileSync(portFile(), "utf8")) as { port?: unknown }).port);
    return Number.isInteger(port) && port > 1024 && port < 65_536 ? port : DEFAULT_PORT;
  } catch {
    return DEFAULT_PORT;
  }
}

function savePreferredPort(port: number) {
  try {
    if (readPreferredPort() !== port) writeFileSync(portFile(), JSON.stringify({ port }));
  } catch {
    // 记不下就下次再找。
  }
}

function startEmbeddedServer(): Promise<string> {
  return new Promise((resolve, reject) => {
    migrateKeysToEncrypted();
    const srv = createWorkbenchServer();
    server = srv;
    const tryListen = (port: number) => {
      srv.once("error", (err: NodeJS.ErrnoException) => {
        if (err.code === "EADDRINUSE" && port !== 0) {
          tryListen(0);
        } else {
          reject(err);
        }
      });
      srv.listen(port, "127.0.0.1", () => {
        const addr = srv.address();
        const actualPort = typeof addr === "object" && addr ? addr.port : port;
        savePreferredPort(actualPort);
        void startLanIfEnabled();
        startWorkbenchClock();
        resolve(`http://127.0.0.1:${actualPort}`);
      });
    };
    // 每次尽量用同一个端口：页面存在本机的小设置（选的工作区、拆过的礼盒、看过的战报）是按地址存的，
    // 端口一换就全忘了。被占了才换一个，并记下新的。
    tryListen(Number(process.env.PORT ?? readPreferredPort()));
  });
}

function createWindow() {
  // macOS 侧栏毛玻璃；用户打开了“减少透明度”就用实色。
  const vibrant =
    process.platform === "darwin" && !systemPreferences.accessibilityDisplayShouldReduceTransparency;
  const win = new BrowserWindow({
    width: 1180,
    height: 780,
    minWidth: 760,
    minHeight: 540,
    title: "AI 工作台",
    titleBarStyle: "hiddenInset",
    trafficLightPosition: { x: 18, y: 19 },
    ...(vibrant
      ? { vibrancy: "sidebar" as const, visualEffectState: "followWindow" as const, backgroundColor: "#00000000" }
      : { backgroundColor: nativeTheme.shouldUseDarkColors ? "#1c1c1e" : "#ffffff" }),
    webPreferences: {
      preload: join(import.meta.dirname, "preload.cjs"),
      contextIsolation: true,
      sandbox: true,
      nodeIntegration: false,
    },
  });

  win.webContents.setWindowOpenHandler(({ url }) => {
    if (/^https?:\/\//.test(url)) void shell.openExternal(url);
    return { action: "deny" };
  });

  if (serverUrl) void win.loadURL(vibrant ? `${serverUrl}/?vibrancy=1` : serverUrl);
  mainWindow = win;
  win.on("closed", () => {
    if (mainWindow === win) mainWindow = null;
    if (process.platform !== "darwin") {
      app.quit();
    }
  });
  return win;
}

function showMainWindow() {
  if (!mainWindow || mainWindow.isDestroyed()) {
    mainWindow = createWindow();
  }
  const win = mainWindow;
  if (!win) return;
  if (win.isMinimized()) win.restore();
  win.show();
  win.focus();
  app.focus({ steal: true });
}

function quickAsk() {
  if (!mainWindow || mainWindow.isDestroyed()) mainWindow = createWindow();
  const win = mainWindow;
  if (!win) return;
  if (win.isMinimized()) win.restore();
  win.show();
  win.focus();
  app.focus({ steal: true });
  const send = () => win.webContents.send("quick-ask");
  if (win.webContents.isLoading()) win.webContents.once("did-finish-load", send);
  else send();
}

/* ---------- 桌面小面板：浮在桌面上的一条小胶囊，位置和开关记在 mini.json ---------- */

function miniFile() {
  return join(app.getPath("userData"), "mini.json");
}

function readMiniState(): MiniState {
  try {
    return JSON.parse(readFileSync(miniFile(), "utf8")) as MiniState;
  } catch {
    return {};
  }
}

function saveMiniState(patch: MiniState) {
  try {
    writeFileSync(miniFile(), JSON.stringify({ ...readMiniState(), ...patch }));
  } catch {
    // 记不住位置不要紧。
  }
}

function createMini() {
  const saved = readMiniState();
  const areas = screen.getAllDisplays().map((d) => d.workArea);
  const at = miniPlacement(saved, areas, screen.getPrimaryDisplay().workArea);
  const win = new BrowserWindow({
    ...at,
    width: MINI_SIZE.width,
    height: MINI_SIZE.height,
    frame: false,
    transparent: true,
    hasShadow: false,
    resizable: false,
    maximizable: false,
    minimizable: false,
    fullscreenable: false,
    skipTaskbar: true,
    show: false,
    title: "AI 工作台小面板",
    backgroundColor: "#00000000",
    webPreferences: {
      preload: join(import.meta.dirname, "preload.cjs"),
      contextIsolation: true,
      sandbox: true,
      nodeIntegration: false,
    },
  });
  win.setAlwaysOnTop(true, "floating");
  win.setVisibleOnAllWorkspaces(true, { visibleOnFullScreen: true });
  win.webContents.setWindowOpenHandler(() => ({ action: "deny" }));
  win.once("ready-to-show", () => win.showInactive());
  win.on("moved", () => {
    const [x, y] = win.getPosition();
    saveMiniState({ x, y });
  });
  win.on("closed", () => {
    if (miniWindow === win) miniWindow = null;
  });
  if (serverUrl) void win.loadURL(`${serverUrl}/#mini`);
  miniWindow = win;
  return win;
}

function toggleMini(show?: boolean) {
  const visible = Boolean(miniWindow && !miniWindow.isDestroyed() && miniWindow.isVisible());
  const want = show ?? !visible;
  saveMiniState({ hidden: !want });
  if (!want) {
    miniWindow?.hide();
    return;
  }
  if (!miniWindow || miniWindow.isDestroyed()) createMini();
  else miniWindow.showInactive();
}

ipcMain.on("mini:hide", () => toggleMini(false));

ipcMain.on("mini:open-main", (_event, sessionId: unknown) => {
  showMainWindow();
  const target = mainWindow;
  if (!target || typeof sessionId !== "string" || !sessionId) return;
  const reveal = () => target.webContents.send("focus-session", sessionId);
  if (target.webContents.isLoading()) target.webContents.once("did-finish-load", reveal);
  else reveal();
});

ipcMain.on("desktop:notify", (event, payload: { title?: string; body?: string; sessionId?: string }) => {
  const win = BrowserWindow.fromWebContents(event.sender);
  if (win?.isFocused()) return;
  if (!Notification.isSupported()) return;
  const notification = new Notification({
    title: tr(payload.title?.slice(0, 80) || "AI 工作台"),
    body: tr(payload.body?.slice(0, 180) || ""),
  });
  notification.on("click", () => {
    showMainWindow();
    const target = mainWindow;
    if (!target) return;
    const reveal = () => target.webContents.send("focus-session", payload.sessionId ?? "");
    if (target.webContents.isLoading()) target.webContents.once("did-finish-load", reveal);
    else reveal();
  });
  notification.show();
});

ipcMain.on("desktop:setBadge", (_event, count: number) => {
  if (process.platform !== "darwin" || !app.dock) return;
  app.dock.setBadge(Number.isFinite(count) && count > 0 ? String(Math.floor(count)) : "");
});

// 穿着整套主题时换程序坞图标（页面画好一张 PNG 传过来）；null 换回原来的。
ipcMain.on("desktop:setDockIcon", (_event, dataUrl: unknown) => {
  if (process.platform !== "darwin" || !app.dock) return;
  try {
    if (typeof dataUrl === "string" && dataUrl.startsWith("data:image/png;base64,") && dataUrl.length < 3_000_000) {
      const img = nativeImage.createFromDataURL(dataUrl);
      if (!img.isEmpty()) app.dock.setIcon(img);
      return;
    }
    const candidates = [join(process.resourcesPath ?? "", "icon.icns"), join(app.getAppPath(), "build", "icon.png")];
    const found = candidates.find((p) => existsSync(p));
    if (found) app.dock.setIcon(nativeImage.createFromPath(found));
  } catch {
    // 换不了图标不影响用。
  }
});

// 交付卡上的「打开项目文件夹」「在访达里显示」：只认当前项目文件夹里的东西；文件只在访达里选中，不直接运行。
/** 这条任务的项目文件夹（不同工作区可能不同）；只从已存的任务里查，不信页面传来的路径。 */
function taskRoot(sessionId: unknown): string {
  const found = typeof sessionId === "string" ? readSessions().find((s) => s.id === sessionId) : undefined;
  return (found && inferSessionWorkspacePath(found)) || readRawConfig().workspacePath;
}

ipcMain.handle("desktop:showInProject", async (_event, rel: unknown, sessionId: unknown) => {
  const root = taskRoot(sessionId);
  const target = resolveInProject(root, typeof rel === "string" ? rel : null);
  if (!target || !existsSync(target)) return false;
  if (target === root.replace(/\/+$/, "")) {
    const err = await shell.openPath(target);
    return err === "";
  }
  shell.showItemInFolder(target);
  return true;
});

// 打开成果：文档、网页、图片用默认 App 打开；程序和脚本不打开，只在访达里显示。
// 还没收下时打开的是这次的副本（只认项目里 .workbench-worktrees 下面的）。
ipcMain.handle("desktop:openResult", async (_event, rel: unknown, copyPath: unknown, sessionId: unknown) => {
  if (typeof rel !== "string") return false;
  const base = resultRoot(taskRoot(sessionId), typeof copyPath === "string" ? copyPath : null);
  if (!base) return false;
  const target = resolveInProject(base, rel);
  if (!target || target === base || !existsSync(target)) return false;
  // 链接文件指到项目外面的，不打开。
  const real = realpathSync(target);
  if (!real.startsWith(`${realpathSync(base)}/`)) return false;
  if (canOpenDirectly(rel)) return (await shell.openPath(target)) === "";
  shell.showItemInFolder(target);
  return true;
});

ipcMain.handle("desktop:pickFolder", async (event) => {
  const win = BrowserWindow.fromWebContents(event.sender);
  const result = win
    ? await dialog.showOpenDialog(win, { properties: ["openDirectory", "createDirectory"] })
    : await dialog.showOpenDialog({ properties: ["openDirectory", "createDirectory"] });
  return result.canceled ? null : (result.filePaths[0] ?? null);
});

void app.whenReady().then(async () => {
  serverUrl = await startEmbeddedServer();
  createWindow();
  if (process.platform === "darwin") createTray();
  if (!readMiniState().hidden) createMini();
  globalShortcut.register(QUICK_ASK, quickAsk);
  app.on("activate", () => {
    if (!mainWindow || mainWindow.isDestroyed()) createWindow();
    else showMainWindow();
  });
});

// 退出前：还有活在做就先问一句，然后真的停掉，别让 AI 在后台接着花钱、改文件。
let quitting = false;
app.on("before-quit", (event) => {
  if (quitting) return;
  const running = activeRunCount();
  if (running === 0) return;
  event.preventDefault();
  const choice = dialog.showMessageBoxSync({
    type: "question",
    buttons: [tr("停掉再退出"), tr("先不退出")],
    defaultId: 0,
    cancelId: 1,
    message: tr(`还有 ${running} 件活在做`),
    detail: tr("退出会让它们停下，这次没做完的不会动你的项目。下次打开可以说「接着做」。"),
  });
  if (choice !== 0) return;
  quitting = true;
  cancelAllRuns();
  // 等它们把「停下了」记好（最多 4 秒），再退。
  const started = Date.now();
  const wait = setInterval(() => {
    if (pendingRunCount() === 0 || Date.now() - started > 4000) {
      clearInterval(wait);
      app.quit();
    }
  }, 150);
});

app.on("will-quit", () => {
  globalShortcut.unregisterAll();
  server?.close();
});

app.on("window-all-closed", () => {
  if (process.platform !== "darwin") app.quit();
});
