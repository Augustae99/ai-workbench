import { mergeQuota, quotaOutUntil, type ProviderQuota } from "../shared/quota";
import type { PairedDevice } from "../shared/lan";
import { chmodSync, existsSync, mkdirSync, readdirSync, readFileSync, renameSync, rmSync, statSync, writeFileSync } from "node:fs";
import { execFileSync } from "node:child_process";
import { homedir } from "node:os";
import { join } from "node:path";

import type {
  AgentRole,
  ApiProviderId,
  AppearanceSettings,
  NotebookEntry,
  RoleStats,
  RunnerKind,
  TaskSession,
  UsageLedgerEntry,
  Whiteboard,
  SidebarWidget,
  WorkbenchConfig,
} from "../shared/types";
import { SIDEBAR_WIDGETS } from "../shared/types";
import { AI_FAMILY_BY_ID, AUTH_FAIL_TTL_MS, type AiFamilyId, familyOf, isAiFamilyId } from "../shared/ai-family";
import { DEFAULT_RULES, cleanDecisions } from "../shared/board";
import { PROVIDER_LABEL, type ProviderKey } from "../shared/usage";
import { API_PROVIDER_SPECS } from "../shared/providers";
import { decryptText, encryptText, getMasterKey, isEncryptedKeys } from "./keysafe";
import { DEFAULT_ROLES } from "./roles";
import { capSessions } from "../shared/recover";

export const MAX_NOTEBOOK_PER_ROLE = 15;
const ARCHIVE_DAYS_MS = 30 * 24 * 60 * 60 * 1000;

export function dataDir(): string {
  const dir = process.env.WORKBENCH_DATA_DIR ?? join(process.cwd(), ".workbench-data");
  mkdirSync(dir, { recursive: true });
  return dir;
}

function readJson<T>(file: string, fallback: T): T {
  const path = join(dataDir(), file);
  if (!existsSync(path)) return fallback;
  let text: string;
  try {
    text = readFileSync(path, "utf8");
  } catch {
    return fallback;
  }
  try {
    return JSON.parse(text) as T;
  } catch {
    // 读坏了：先把坏文件改名留着（里面的东西还能救），再当成空的，免得下次保存把它冲掉。
    try {
      renameSync(path, `${path}.broken-${new Date().toISOString().replace(/[:.]/g, "-")}`);
    } catch {
      // 改名失败也不要紧，至少不覆盖。
    }
    return fallback;
  }
}

/** 每天给任务记录留一份备份，最多留 7 天的（在数据文件夹的 backups 里）。 */
export function dailyBackup(file = "sessions.json", keep = 7, now = new Date()): string | null {
  const src = join(dataDir(), file);
  if (!existsSync(src)) return null;
  const dir = join(dataDir(), "backups");
  mkdirSync(dir, { recursive: true });
  const day = `${now.getFullYear()}-${String(now.getMonth() + 1).padStart(2, "0")}-${String(now.getDate()).padStart(2, "0")}`;
  const stem = file.replace(/\.json$/, "");
  const target = join(dir, `${stem}-${day}.json`);
  if (!existsSync(target)) {
    try {
      JSON.parse(readFileSync(src, "utf8"));
      writeFileSync(target, readFileSync(src));
    } catch {
      return null;
    }
  }
  const old = readdirSync(dir)
    .filter((n) => n.startsWith(`${stem}-`) && n.endsWith(".json"))
    .sort()
    .reverse()
    .slice(keep);
  for (const n of old) rmSync(join(dir, n), { force: true });
  return target;
}

function writeJson(file: string, value: unknown) {
  const path = join(dataDir(), file);
  writeFileSync(`${path}.tmp`, JSON.stringify(value, null, 2));
  renameSync(`${path}.tmp`, path);
}

/** 「它记得的你」：一句句关于你的事。 */
export function readMemoryRaw(): unknown {
  return readJson<unknown>("memory.json", []);
}

export function writeMemoryRaw(list: ReadonlyArray<unknown>): void {
  writeJson("memory.json", list);
}

/** 定时任务清单。 */
export function readRoutineList(): unknown[] {
  const raw = readJson<unknown>("routines.json", []);
  return Array.isArray(raw) ? raw : [];
}

export function writeRoutineList(list: ReadonlyArray<unknown>): void {
  writeJson("routines.json", list);
}

/** 装扮盲盒：抽到过哪些、穿着哪套。 */
export function readWardrobeFile(): unknown {
  return readJson<unknown>("wardrobe.json", {});
}

export function writeWardrobeFile(w: unknown): void {
  writeJson("wardrobe.json", w);
}

/** 工作区清单（只存「工作」和你建的，「临时」是自带的）。 */
export function readWorkspaceList(): unknown[] {
  const raw = readJson<unknown>("workspaces.json", []);
  return Array.isArray(raw) ? raw : [];
}

export function writeWorkspaceList(list: ReadonlyArray<unknown>): void {
  writeJson("workspaces.json", list);
}

/** Keys are the one file we want mode 600 even when not encrypted. */
function writeKeysJson(value: unknown) {
  const path = join(dataDir(), "keys.json");
  const tmp = `${path}.tmp`;
  writeFileSync(tmp, JSON.stringify(value, null, 2), { mode: 0o600 });
  chmodSync(tmp, 0o600);
  renameSync(tmp, path);
}

/** Try to migrate the legacy plaintext keys.json into the encrypted envelope. */
export function migrateKeysToEncrypted(): boolean {
  const raw = readJson<unknown>("keys.json", {});
  if (isEncryptedKeys(raw)) return true;
  if (!raw || typeof raw !== "object") return false;
  const current = raw as Partial<Record<KeyProvider, string>>;
  if (Object.keys(current).length === 0) return false;
  const master = getMasterKey();
  if (!master) return false;
  const plaintext = JSON.stringify(current);
  const envelope = encryptText(plaintext, master);
  if (decryptText(envelope, master) !== plaintext) return false;
  try {
    writeKeysJson(envelope);
    return true;
  } catch {
    return false;
  }
}

export function readRoles(): AgentRole[] {
  const saved = readJson<AgentRole[]>("roles.json", []);
  if (saved.length === 0) return [...DEFAULT_ROLES];
  return saved;
}

export function writeRoles(roles: ReadonlyArray<AgentRole>) {
  writeJson("roles.json", roles);
}

export function readSessions(): TaskSession[] {
  return readJson<TaskSession[]>("sessions.json", []);
}

let droppedHandler: ((dropped: TaskSession[]) => void) | null = null;

/** 任务太多被挤掉时，叫这个去清它们留下的副本。 */
export function onSessionsDropped(fn: (dropped: TaskSession[]) => void) {
  droppedHandler = fn;
}

export function saveSession(session: TaskSession) {
  const rest = readSessions().filter((item) => item.id !== session.id);
  // 只挤掉最旧的、已经结束的；置顶、等你收下、在做的一条都不删。
  const { keep, dropped } = capSessions([session, ...rest]);
  writeJson("sessions.json", keep);
  if (dropped.length > 0) droppedHandler?.(dropped);
}

export function deleteSession(id: string) {
  writeJson(
    "sessions.json",
    readSessions().filter((item) => item.id !== id),
  );
}

export function clearSessions() {
  writeJson("sessions.json", []);
}

const SKIP_DIRS = new Set(["node_modules", ".git", "dist", ".workbench-data", ".workbench-worktrees"]);

export function listWorkspaceFiles(workspacePath: string, limit = 60): string[] {
  if (!existsSync(workspacePath)) return [];
  const results: string[] = [];
  const walk = (dir: string, prefix: string, depth: number) => {
    if (results.length >= limit || depth > 2) return;
    let entries;
    try {
      entries = readdirSync(dir, { withFileTypes: true });
    } catch {
      return;
    }
    for (const entry of entries) {
      if (results.length >= limit) break;
      if (SKIP_DIRS.has(entry.name) || entry.name.startsWith(".DS_Store")) continue;
      const rel = prefix ? `${prefix}/${entry.name}` : entry.name;
      if (entry.isDirectory()) {
        walk(join(dir, entry.name), rel, depth + 1);
      } else {
        results.push(rel);
      }
    }
  };
  walk(workspacePath, "", 0);
  return results;
}

interface StoredBoard {
  readonly rules?: string[];
  readonly decisions?: string[];
  readonly done?: Whiteboard["done"];
  readonly open?: Whiteboard["open"];
  readonly updatedAt?: number;
}
interface StoredBoards {
  readonly boards?: Record<string, StoredBoard>;
  /** 0.12 以前只有一块全局白板：字段直接放在最外层。 */
  readonly rules?: string[];
  readonly decisions?: string[];
  readonly updatedAt?: number;
}

function boardKey(workspacePath: string): string {
  return workspacePath.replace(/\/+$/, "");
}

/** 项目里的文件：是 Git 仓库就用 git ls-files（自动尊重 .gitignore），否则浅扫两层。 */
export function listProjectFiles(workspacePath: string): string[] {
  if (!existsSync(workspacePath)) return [];
  try {
    const out = execFileSync("git", ["ls-files"], {
      cwd: workspacePath,
      encoding: "utf8",
      timeout: 3000,
      maxBuffer: 8 * 1024 * 1024,
      stdio: ["ignore", "pipe", "ignore"],
    });
    const files = out.split("\n").filter(Boolean);
    if (files.length > 0) return files.slice(0, 3000);
  } catch {
    // 不是 Git 仓库，或没装 git：退回浅扫。
  }
  return listWorkspaceFiles(workspacePath, 400);
}

const NOTE_FILES = ["AGENTS.md", "CLAUDE.md", "README.md"];

function readProjectNotes(workspacePath: string): Whiteboard["projectNotes"] {
  for (const file of NOTE_FILES) {
    const full = join(workspacePath, file);
    if (!existsSync(full)) continue;
    try {
      const text = readFileSync(full, "utf8").slice(0, 2000);
      if (text.trim()) return { file, text };
    } catch {
      // 读不了就跳过。
    }
  }
  return undefined;
}

/** 每个项目一块白板；老的全局白板自动当成「当前项目」的那块。 */
export function readWhiteboard(workspacePath: string): Whiteboard {
  const stored = readJson<StoredBoards>("whiteboard.json", {});
  const key = boardKey(workspacePath);
  const legacy: StoredBoard | undefined =
    !stored.boards && (stored.rules || stored.decisions)
      ? { rules: stored.rules, decisions: stored.decisions, updatedAt: stored.updatedAt }
      : undefined;
  const saved = stored.boards?.[key] ?? legacy ?? {};
  return {
    rules: saved.rules ?? [...DEFAULT_RULES],
    decisions: cleanDecisions(saved.decisions ?? []),
    files: listProjectFiles(workspacePath),
    updatedAt: saved.updatedAt ?? Date.now(),
    projectPath: key,
    done: saved.done ?? [],
    open: saved.open ?? [],
    projectNotes: readProjectNotes(workspacePath),
  };
}

/** 只存人写的和收工记下的；文件清单、项目说明每次现读，不落盘。 */
export function writeWhiteboard(board: Whiteboard, workspacePath = board.projectPath ?? readRawConfig().workspacePath) {
  const stored = readJson<StoredBoards>("whiteboard.json", {});
  const boards = { ...(stored.boards ?? {}) };
  const key = boardKey(workspacePath);
  boards[key] = {
    rules: [...board.rules],
    decisions: [...board.decisions],
    done: board.done ?? [],
    open: board.open ?? [],
    updatedAt: board.updatedAt,
  };
  writeJson("whiteboard.json", { boards });
}

export function pruneNotebooks(entries: ReadonlyArray<NotebookEntry>, now = Date.now()): NotebookEntry[] {
  const fresh = entries.filter((item) => now - item.lastUsedAt <= ARCHIVE_DAYS_MS);
  const byRole = new Map<string, NotebookEntry[]>();
  for (const item of fresh) {
    const list = byRole.get(item.roleId) ?? [];
    list.push(item);
    byRole.set(item.roleId, list);
  }
  const kept: NotebookEntry[] = [];
  for (const list of byRole.values()) {
    list.sort((a, b) => b.lastUsedAt - a.lastUsedAt || b.hits - a.hits);
    kept.push(...list.slice(0, MAX_NOTEBOOK_PER_ROLE));
  }
  return kept;
}

export function readNotebooks(): NotebookEntry[] {
  const raw = readJson<NotebookEntry[]>("notebooks.json", []);
  const pruned = pruneNotebooks(raw);
  if (pruned.length !== raw.length) writeJson("notebooks.json", pruned);
  return pruned;
}

export function writeNotebooks(entries: ReadonlyArray<NotebookEntry>) {
  writeJson("notebooks.json", pruneNotebooks(entries));
}

export function readStats(): Record<string, RoleStats> {
  return readJson<Record<string, RoleStats>>("stats.json", {});
}

export function bumpRoleStat(
  roleId: string,
  update: {
    readonly dispatched?: number;
    readonly completed?: number;
    readonly reworked?: number;
    readonly durationMs?: number;
    readonly firstPass?: boolean;
  },
) {
  const all = readStats();
  const prev: RoleStats = all[roleId] ?? {
    dispatched: 0,
    completed: 0,
    reworked: 0,
    totalDurationMs: 0,
    firstPassCount: 0,
  };
  all[roleId] = {
    dispatched: prev.dispatched + (update.dispatched ?? 0),
    completed: prev.completed + (update.completed ?? 0),
    reworked: prev.reworked + (update.reworked ?? 0),
    totalDurationMs: prev.totalDurationMs + (update.durationMs ?? 0),
    firstPassCount: prev.firstPassCount + (update.firstPass ? 1 : 0),
  };
  writeJson("stats.json", all);
}

/** 一次模型调用记一笔：花了多少、走 API 还是订阅、用的哪家哪个模型、多少 token。 */
export function ledgerEntry(
  role: Pick<AgentRole, "id" | "runner" | "model">,
  result: {
    readonly billing: UsageLedgerEntry["billing"];
    readonly costCny: number;
    readonly model?: string;
    readonly inputTokens: number | null;
    readonly outputTokens: number | null;
  },
  at = Date.now(),
): UsageLedgerEntry {
  return {
    at,
    roleId: role.id,
    billing: result.billing,
    costCny: result.costCny,
    runner: role.runner,
    model: result.model ?? role.model,
    ...(typeof result.inputTokens === "number" ? { inputTokens: result.inputTokens } : {}),
    ...(typeof result.outputTokens === "number" ? { outputTokens: result.outputTokens } : {}),
  };
}

export function readLedger(): UsageLedgerEntry[] {
  return readJson<UsageLedgerEntry[]>("ledger.json", []);
}

export function appendLedger(entries: ReadonlyArray<UsageLedgerEntry>) {
  if (entries.length === 0) return;
  const existing = readJson<UsageLedgerEntry[]>("ledger.json", []);
  const cutoff = Date.now() - 14 * 24 * 60 * 60 * 1000;
  const kept = [...entries, ...existing].filter((item) => item.at >= cutoff);
  writeJson("ledger.json", kept);
}

export function readPeriodTotals(now = Date.now()): {
  readonly todayApiCostCny: number;
  readonly weekApiCostCny: number;
  readonly todaySubEquivalentCny: number;
  readonly weekSubEquivalentCny: number;
} {
  const ledger = readJson<UsageLedgerEntry[]>("ledger.json", []);
  const startOfDay = new Date(now);
  startOfDay.setHours(0, 0, 0, 0);
  const dayMs = startOfDay.getTime();
  const weekMs = now - 7 * 24 * 60 * 60 * 1000;

  let todayApiCostCny = 0;
  let weekApiCostCny = 0;
  let todaySubEquivalentCny = 0;
  let weekSubEquivalentCny = 0;

  for (const item of ledger) {
    if (item.at < weekMs) continue;
    if (item.billing === "api") {
      weekApiCostCny += item.costCny;
      if (item.at >= dayMs) todayApiCostCny += item.costCny;
    } else if (item.billing === "subscription") {
      weekSubEquivalentCny += item.costCny;
      if (item.at >= dayMs) todaySubEquivalentCny += item.costCny;
    }
  }
  return {
    todayApiCostCny: Number(todayApiCostCny.toFixed(4)),
    weekApiCostCny: Number(weekApiCostCny.toFixed(4)),
    todaySubEquivalentCny: Number(todaySubEquivalentCny.toFixed(4)),
    weekSubEquivalentCny: Number(weekSubEquivalentCny.toFixed(4)),
  };
}

export type KeyProvider = ApiProviderId;

export function readKeys(): Partial<Record<KeyProvider, string>> {
  const raw = readJson<unknown>("keys.json", {});
  if (isEncryptedKeys(raw)) {
    const master = getMasterKey();
    if (!master) return {};
    const plaintext = decryptText(raw, master);
    if (!plaintext) return {};
    try {
      const parsed = JSON.parse(plaintext) as unknown;
      return parsed && typeof parsed === "object"
        ? (parsed as Partial<Record<KeyProvider, string>>)
        : {};
    } catch {
      return {};
    }
  }
  if (!raw || typeof raw !== "object") return {};
  const legacy = raw as Partial<Record<KeyProvider, string>>;
  if (Object.keys(legacy).length > 0) migrateKeysToEncrypted();
  return legacy;
}

export function writeKey(provider: KeyProvider, key: string | null) {
  const raw = readJson<unknown>("keys.json", {});
  if (isEncryptedKeys(raw) && !getMasterKey()) {
    throw new Error("Key 存在本机钥匙串里，但当前读不到钥匙串；为防覆盖，这次没有保存。");
  }
  const current = readKeys();
  if (key === null || key.trim() === "") delete current[provider];
  else current[provider] = key.trim();
  const plaintext = JSON.stringify(current);
  const master = getMasterKey();
  const payload: unknown = master ? encryptText(plaintext, master) : current;
  writeKeysJson(payload);
}

export const DEFAULT_APPEARANCE: AppearanceSettings = {
  theme: "system",
  density: "compact",
  contrast: 45,
  font: "system",
  fontSize: 15,
  preset: "paper",
  light: {
    background: "#ffffff",
    foreground: "#1d1d1f",
    accent: "#1d1d1f",
  },
  dark: {
    background: "#1c1c1e",
    foreground: "#f5f5f7",
    accent: "#f5f5f7",
  },
};

function sanitizeAppearance(raw?: Partial<AppearanceSettings>): AppearanceSettings {
  return {
    theme: raw?.theme === "light" || raw?.theme === "dark" || raw?.theme === "system" ? raw.theme : "system",
    density: raw?.density === "detailed" || raw?.density === "compact" ? raw.density : "compact",
    contrast:
      typeof raw?.contrast === "number" && Number.isFinite(raw.contrast)
        ? Math.min(100, Math.max(0, Math.round(raw.contrast)))
        : DEFAULT_APPEARANCE.contrast,
    font:
      raw?.font === "system" || raw?.font === "pingfang" || raw?.font === "serif" || raw?.font === "mono"
        ? raw.font
        : DEFAULT_APPEARANCE.font,
    fontSize:
      typeof raw?.fontSize === "number" && Number.isFinite(raw.fontSize)
        ? Math.min(18, Math.max(12, Math.round(raw.fontSize)))
        : DEFAULT_APPEARANCE.fontSize,
    preset:
      raw?.preset === "paper" ||
      raw?.preset === "apple" ||
      raw?.preset === "gemini" ||
      raw?.preset === "claude" ||
      raw?.preset === "mint" ||
      raw?.preset === "midnight" ||
      raw?.preset === "custom"
        ? raw.preset
        : DEFAULT_APPEARANCE.preset,
    dark: {
      background: raw?.dark?.background || DEFAULT_APPEARANCE.dark.background,
      foreground: raw?.dark?.foreground || DEFAULT_APPEARANCE.dark.foreground,
      accent: raw?.dark?.accent || DEFAULT_APPEARANCE.dark.accent,
    },
    light: {
      background: raw?.light?.background || DEFAULT_APPEARANCE.light.background,
      foreground: raw?.light?.foreground || DEFAULT_APPEARANCE.light.foreground,
      accent: raw?.light?.accent || DEFAULT_APPEARANCE.light.accent,
    },
  };
}

interface StoredConfig {
  workspacePath?: string;
  gateCommand?: string;
  maxReworkRounds?: number;
  timeoutSeconds?: number;
  demoMode?: boolean;
  onboardingDone?: boolean;
  simpleMode?: boolean;
  showHud?: boolean;
  sidebarWidgets?: SidebarWidget[];
  appearance?: AppearanceSettings;
  customBaseUrl?: string;
  customModel?: string;
  hiddenAis?: string[];
  /** 遇到难活自动换更强的模型（更慢、更贵）。默认关：一直用你给员工选的模型。 */
  autoModelUpgrade?: boolean;
  rewardHints?: boolean;
  rewardSound?: boolean;
  language?: "system" | "zh" | "en";
  replyLanguage?: "zh" | "en";
}

function defaultWorkspacePath(): string {
  if (process.env.WORKBENCH_DEFAULT_WORKSPACE) {
    mkdirSync(process.env.WORKBENCH_DEFAULT_WORKSPACE, { recursive: true });
    return process.env.WORKBENCH_DEFAULT_WORKSPACE;
  }
  const cwd = process.cwd();
  if (!cwd || cwd === "/") {
    const dir = join(homedir(), "Documents", "AI工作台项目");
    mkdirSync(dir, { recursive: true });
    return dir;
  }
  return cwd;
}

/** 只留认识的卡片，去重，保持用户排的顺序；没存过就默认两张都放。 */
export function sanitizeSidebarWidgets(value: unknown): SidebarWidget[] {
  if (!Array.isArray(value)) return [...SIDEBAR_WIDGETS];
  const out: SidebarWidget[] = [];
  for (const item of value) {
    if ((SIDEBAR_WIDGETS as ReadonlyArray<unknown>).includes(item) && !out.includes(item as SidebarWidget)) {
      out.push(item as SidebarWidget);
    }
  }
  return out;
}

/* ---------- 自定义 AI 图标：存在本机 data/icons/，不进 config，免得每次刷新都传一遍 ---------- */

const ICON_TYPES: Readonly<Record<string, string>> = {
  png: "image/png",
  jpg: "image/jpeg",
  webp: "image/webp",
  gif: "image/gif",
};
export const MAX_ICON_BYTES = 256 * 1024;

export function isIconProvider(value: unknown): value is ProviderKey {
  return typeof value === "string" && value !== "demo" && value in PROVIDER_LABEL;
}

function iconDir() {
  return join(dataDir(), "icons");
}

function findIcon(provider: ProviderKey): { path: string; type: string } | null {
  for (const [ext, type] of Object.entries(ICON_TYPES)) {
    const path = join(iconDir(), `${provider}.${ext}`);
    if (existsSync(path)) return { path, type };
  }
  return null;
}

/** 只收 PNG / JPEG / WebP / GIF（不收 SVG，免得夹带脚本），最大 256KB。返回错误文字或 null。 */
export function saveCustomIcon(provider: ProviderKey, dataUrl: string): string | null {
  const m = /^data:image\/(png|jpeg|webp|gif);base64,([A-Za-z0-9+/=]+)$/.exec(dataUrl.trim());
  if (!m) return "只支持 PNG、JPG、WebP 或 GIF 图片";
  const bytes = Buffer.from(m[2]!, "base64");
  if (bytes.length === 0) return "图片是空的";
  if (bytes.length > MAX_ICON_BYTES) return "图片太大了，请小于 256KB";
  const ext = m[1] === "jpeg" ? "jpg" : m[1]!;
  mkdirSync(iconDir(), { recursive: true });
  removeCustomIcon(provider);
  writeFileSync(join(iconDir(), `${provider}.${ext}`), bytes);
  return null;
}

export function removeCustomIcon(provider: ProviderKey) {
  for (const ext of Object.keys(ICON_TYPES)) {
    rmSync(join(iconDir(), `${provider}.${ext}`), { force: true });
  }
}

export function readCustomIcon(provider: ProviderKey): { bytes: Buffer; type: string } | null {
  const found = findIcon(provider);
  return found ? { bytes: readFileSync(found.path), type: found.type } : null;
}

export function readCustomIcons(): Record<string, number> {
  if (!existsSync(iconDir())) return {};
  const out: Record<string, number> = {};
  for (const name of readdirSync(iconDir())) {
    const [provider, ext] = name.split(".");
    if (!isIconProvider(provider) || !ext || !(ext in ICON_TYPES)) continue;
    out[provider] = Math.round(statSync(join(iconDir(), name)).mtimeMs);
  }
  return out;
}

export function sanitizeHiddenAis(value: unknown): string[] {
  if (!Array.isArray(value)) return [];
  return [...new Set(value.filter(isAiFamilyId))];
}

const AI_HEALTH_FILE = "ai-health.json";

/** 某家 AI 登录失败了：记下时间，派活时先跳过它。 */
export function markAiAuthFailed(runner: RunnerKind, now = Date.now()) {
  const family = familyOf(runner);
  if (!family) return;
  const cur = readJson<Record<string, number>>(AI_HEALTH_FILE, {});
  writeJson(AI_HEALTH_FILE, { ...cur, [family.id]: now });
}

/** 跑成功一次（或重新填了 Key）就把过期标记清掉。 */
export function clearAiAuthFailed(runner: RunnerKind | AiFamilyId) {
  const family = isAiFamilyId(runner) ? AI_FAMILY_BY_ID[runner] : familyOf(runner as RunnerKind);
  if (!family) return;
  const cur = readJson<Record<string, number>>(AI_HEALTH_FILE, {});
  if (!(family.id in cur)) return;
  const { [family.id]: _removed, ...rest } = cur;
  writeJson(AI_HEALTH_FILE, rest);
}

export function readAiAuthFailedAt(now = Date.now()): Record<string, number> {
  const cur = readJson<Record<string, number>>(AI_HEALTH_FILE, {});
  return Object.fromEntries(
    Object.entries(cur).filter(([id, at]) => isAiFamilyId(id) && typeof at === "number" && now - at < AUTH_FAIL_TTL_MS),
  );
}

export function readRawConfig(): Required<StoredConfig> {
  const saved = readJson<StoredConfig>("config.json", {});
  const workspacePath =
    saved.workspacePath && saved.workspacePath !== "/" ? saved.workspacePath : defaultWorkspacePath();
  return {
    workspacePath,
    gateCommand: saved.gateCommand ?? "npm test",
    maxReworkRounds: Math.min(2, Math.max(0, saved.maxReworkRounds ?? 2)),
    timeoutSeconds:
      typeof saved.timeoutSeconds === "number" && Number.isFinite(saved.timeoutSeconds)
        ? Math.min(1800, Math.max(15, Math.round(saved.timeoutSeconds)))
        : 900,
    demoMode: saved.demoMode ?? true,
    onboardingDone: saved.onboardingDone ?? false,
    simpleMode: saved.simpleMode ?? true,
    showHud: saved.showHud ?? true,
    sidebarWidgets: sanitizeSidebarWidgets(saved.sidebarWidgets),
    appearance: sanitizeAppearance(saved.appearance),
    customBaseUrl: saved.customBaseUrl ?? "",
    customModel: saved.customModel ?? "",
    hiddenAis: sanitizeHiddenAis(saved.hiddenAis),
    autoModelUpgrade: saved.autoModelUpgrade === true,
    rewardHints: saved.rewardHints !== false,
    rewardSound: saved.rewardSound !== false,
    language: saved.language === "zh" || saved.language === "en" ? saved.language : "system",
    replyLanguage: saved.replyLanguage === "en" ? "en" : "zh",
  };
}

export function writeRawConfig(update: Partial<StoredConfig>): Required<StoredConfig> {
  const cur = readRawConfig();
  const next: Required<StoredConfig> = {
    ...cur,
    ...update,
    ...(update.appearance ? { appearance: sanitizeAppearance(update.appearance) } : {}),
  };
  writeJson("config.json", next);
  return next;
}

export function buildPublicConfig(cliInstalled: WorkbenchConfig["cliInstalled"]): WorkbenchConfig {
  const raw = readRawConfig();
  const keys = readKeys();
  const apiKeyStatus = Object.fromEntries(
    API_PROVIDER_SPECS.map((spec) => [spec.id, Boolean(keys[spec.id])]),
  ) as Record<ApiProviderId, boolean>;
  return {
    workspacePath: raw.workspacePath,
    gateCommand: raw.gateCommand,
    maxReworkRounds: raw.maxReworkRounds,
    timeoutSeconds: raw.timeoutSeconds,
    demoMode: raw.demoMode,
    onboardingDone: raw.onboardingDone,
    simpleMode: raw.simpleMode,
    showHud: raw.showHud,
    sidebarWidgets: raw.sidebarWidgets,
    appearance: raw.appearance,
    apiKeyStatus,
    customEndpoint: {
      baseUrl: raw.customBaseUrl,
      defaultModel: raw.customModel,
      hasKey: Boolean(keys.custom),
    },
    cliInstalled,
    hiddenAis: raw.hiddenAis,
    aiAuthFailedAt: readAiAuthFailedAt(),
    quotaOutUntil: quotaOutUntil(readQuota(), Date.now()),
    autoModelUpgrade: raw.autoModelUpgrade,
    rewardHints: raw.rewardHints,
    rewardSound: raw.rewardSound,
    language: raw.language,
    replyLanguage: raw.replyLanguage,
    workspaceIsWorkbench: isWorkbenchSource(raw.workspacePath),
    customIcons: readCustomIcons(),
  };
}

// ---------- 订阅额度（还剩多少） ----------

export function readQuota(): ProviderQuota[] {
  const raw = readJson<ProviderQuota[]>("quota.json", []);
  return Array.isArray(raw)
    ? raw.filter((q) => q && (q.provider === "claude" || q.provider === "codex") && Array.isArray(q.windows))
    : [];
}

export function saveQuota(next: ProviderQuota) {
  writeJson("quota.json", mergeQuota(readQuota(), next));
}

// ---------- 在手机上用（局域网） ----------

export interface LanState {
  readonly enabled: boolean;
  readonly devices: PairedDevice[];
}

export function readLan(): LanState {
  const raw = readJson<Partial<LanState>>("lan.json", {});
  const devices = Array.isArray(raw.devices)
    ? raw.devices.filter((d) => d && typeof d.id === "string" && typeof d.tokenHash === "string")
    : [];
  return { enabled: raw.enabled === true, devices };
}

export function writeLan(update: Partial<LanState>): LanState {
  const next = { ...readLan(), ...update };
  writeJson("lan.json", next);
  return next;
}

/** 项目文件夹是不是 AI 工作台自己的源码：改它的话，要重新打包安装后 App 里才看得到。 */
export function isWorkbenchSource(workspacePath: string): boolean {
  try {
    const pkg = JSON.parse(readFileSync(join(workspacePath, "package.json"), "utf8")) as { name?: unknown };
    return pkg.name === "ai-workbench-v2";
  } catch {
    return false;
  }
}
