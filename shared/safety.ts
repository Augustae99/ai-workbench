/**
 * 安全检查：学 Claude Code 的做法（先确认文件夹可信、私密文件不让 AI 碰、改动要人点头、能撤销），
 * 但只给普通人看得懂的几条，每条不安全的都带一个「帮我弄好」。
 */

export type FolderLevel = "ok" | "warn" | "block";

export interface FolderRisk {
  readonly level: FolderLevel;
  /** 给人看的一句话。 */
  readonly reason: string;
}

function norm(path: string): string {
  const p = path.trim().replace(/\/+$/, "");
  return p === "" ? "/" : p;
}

const SYSTEM_DIRS = ["/System", "/Library", "/Applications", "/usr", "/bin", "/sbin", "/etc", "/private", "/var", "/opt", "/cores"];

/** 这些放的是各种工具的登录信息或别的程序的数据，AI 不该进去（硬规矩 1、2）。 */
const HOME_PRIVATE = [".ssh", ".claude", ".gemini", ".codex", ".config", ".aws", ".gnupg", ".docker", "ai-desk", "ai-workbench"];

/** 资源库里放登录信息、别的 App 数据的那几处（资源库本身也不行；你自己在里面建的文件夹可以）。 */
const LIBRARY_PRIVATE = ["Application Support", "Keychains", "Containers", "Group Containers", "Preferences", "Cookies", "Mail", "Messages", "Safari", "Accounts", "Mobile Documents"];

/** 放了一大堆私人文件的地方：能用，但最好新建一个专门的文件夹。 */
const HOME_BROAD = ["Desktop", "Documents", "Downloads", "Pictures", "Movies", "Music", "Public"];

/**
 * 这个文件夹适不适合交给 AI 干活。
 * block：系统文件夹、整个用户文件夹、放登录信息的地方，一律不让选；
 * warn：桌面、文稿、下载这种一大堆私人文件的地方，提醒换一个专门的文件夹。
 */
export function folderRisk(path: string, home: string): FolderRisk {
  if (!path.trim()) return { level: "block", reason: "还没选项目文件夹。" };
  if (!path.trim().startsWith("/")) return { level: "block", reason: "项目文件夹要写完整路径。" };
  const p = norm(path);
  const h = norm(home);
  if (p === "/") return { level: "block", reason: "这是整块硬盘，AI 会看到电脑上所有东西。换一个专门放项目的文件夹。" };
  if (p === h || p === "/Users" || p === "/home") {
    return { level: "block", reason: "这是你的整个用户文件夹，里面有照片、文档和各种登录信息。换一个专门放项目的文件夹。" };
  }
  if (p === "/Volumes" || /^\/Volumes\/[^/]+$/.test(p)) {
    return { level: "block", reason: "这是整块外接硬盘。在里面新建一个专门放项目的文件夹再选它。" };
  }
  if (SYSTEM_DIRS.some((d) => p === d || p.startsWith(`${d}/`))) {
    return { level: "block", reason: "这是系统或别的 App 的文件夹，改坏了电脑会出问题。换一个你自己的项目文件夹。" };
  }
  if (p.startsWith(`${h}/`)) {
    const first = p.slice(h.length + 1).split("/")[0] ?? "";
    const second = p.slice(h.length + 1).split("/")[1];
    if (HOME_PRIVATE.includes(first) || (first === "Library" && (second === undefined || LIBRARY_PRIVATE.includes(second)))) {
      return { level: "block", reason: "这里放的是别的工具的设置或登录信息，不能交给 AI。换一个你自己的项目文件夹。" };
    }
    if (HOME_BROAD.includes(first) && p === `${h}/${first}`) {
      return { level: "warn", reason: "这里放了很多私人文件，AI 都能看到。建议在里面新建一个专门的文件夹给它。" };
    }
  }
  return { level: "ok", reason: "这个文件夹可以用。" };
}

/** 看名字像放密码、钥匙的文件。 */
export function isSecretFile(rel: string): boolean {
  const name = (rel.split("/").pop() ?? "").toLowerCase();
  if (/^\.env(\..+)?$/.test(name)) return !/\.(example|sample|template|dist)$/.test(name);
  if (/\.(pem|key|p12|pfx|keystore|jks|ppk)$/.test(name)) return true;
  if (/^id_(rsa|dsa|ecdsa|ed25519)(\.pub)?$/.test(name)) return !name.endsWith(".pub");
  if (/^(credentials|secrets?|service-account)[\w.-]*\.(json|ya?ml|toml)$/.test(name)) return true;
  if (name === ".npmrc" || name === ".pypirc" || name === ".netrc") return true;
  return false;
}

/** 新建副本保护时一起写进 .gitignore：这些文件不进副本，AI 在副本里就看不到。 */
export const SECRET_IGNORE_LINES = [
  "# AI 工作台：私密文件不放进副本",
  ".env",
  ".env.*",
  "!.env.example",
  "*.pem",
  "*.key",
  "*.p12",
  "*.pfx",
  "id_rsa*",
  "id_ed25519*",
  ".npmrc",
  ".workbench-worktrees/",
];

/** 已有的 .gitignore 里缺哪几行就补哪几行（不重复、不动原来的）。 */
export function mergeIgnore(existing: string, lines: ReadonlyArray<string> = SECRET_IGNORE_LINES): string {
  const have = new Set(existing.split("\n").map((l) => l.trim()));
  const missing = lines.filter((l) => !l.startsWith("#") && !have.has(l));
  if (missing.length === 0) return existing;
  const head = lines.find((l) => l.startsWith("#"));
  const base = existing === "" || existing.endsWith("\n") ? existing : `${existing}\n`;
  return `${base}${base ? "\n" : ""}${head && !have.has(head) ? `${head}\n` : ""}${missing.join("\n")}\n`;
}

export type SafetyState = "ok" | "warn" | "bad";
export type SafetyFix = "protect" | "hide-secrets" | "pick-folder";

export interface SafetyItem {
  readonly id: "folder" | "copy" | "secrets" | "writers" | "approve" | "local";
  readonly state: SafetyState;
  readonly title: string;
  readonly detail: string;
  readonly fix?: SafetyFix;
  readonly fixLabel?: string;
}

export interface SafetyInput {
  readonly folder: string;
  readonly home: string;
  readonly folderExists: boolean;
  /** 项目有没有开副本保护（是 Git 仓库且有过提交）。 */
  readonly protectedByCopy: boolean;
  /** 会被放进副本、名字像密码的文件。 */
  readonly exposedSecrets: ReadonlyArray<string>;
  /** 能改文件的员工名字。 */
  readonly writers: ReadonlyArray<string>;
}

export function safetyReport(input: SafetyInput): SafetyItem[] {
  const risk = folderRisk(input.folder, input.home);
  const folder: SafetyItem = !input.folderExists && risk.level !== "block"
    ? { id: "folder", state: "bad", title: "项目文件夹找不到", detail: "这个文件夹不存在了，可能被挪走或改了名。", fix: "pick-folder", fixLabel: "重新选文件夹" }
    : risk.level === "ok"
      ? { id: "folder", state: "ok", title: "项目文件夹合适", detail: "AI 只在这个文件夹里干活。" }
      : { id: "folder", state: risk.level === "block" ? "bad" : "warn", title: risk.level === "block" ? "这个文件夹不能交给 AI" : "文件夹放得有点宽", detail: risk.reason, fix: "pick-folder", fixLabel: "换一个文件夹" };

  const copy: SafetyItem = input.protectedByCopy
    ? { id: "copy", state: "ok", title: "先在副本里改", detail: "AI 改的都是一份副本，你点「收下」之前，你的文件一个字都不会动。" }
    : { id: "copy", state: "bad", title: "还没开副本保护", detail: "现在 AI 会直接改你文件夹里的文件，改错了不好撤回。开启后会先在副本里改，等你收下。", fix: "protect", fixLabel: "开启副本保护" };

  const n = input.exposedSecrets.length;
  const secrets: SafetyItem = !input.protectedByCopy
    ? { id: "secrets", state: "warn", title: "私密文件", detail: "开启副本保护时，会顺手把放密码的文件（比如 .env）挡在副本外面，AI 就看不到。" }
    : n === 0
      ? { id: "secrets", state: "ok", title: "私密文件挡在外面", detail: "放密码、钥匙的文件不会进副本，AI 看不到。" }
      : { id: "secrets", state: "warn", title: `有 ${n} 个像放密码的文件会被 AI 看到`, detail: "这些文件被一起放进了副本。挡在外面后文件本身还在，只是 AI 看不到。", fix: "hide-secrets", fixLabel: "挡在副本外面" };

  const writers: SafetyItem = {
    id: "writers",
    state: "ok",
    title: input.writers.length > 0 ? `能改文件的员工：${input.writers.join("、")}` : "现在没有能改文件的员工",
    detail: "其他员工只能看、不能改。在「管理员工」里可以调整。",
  };

  return [
    folder,
    copy,
    secrets,
    writers,
    { id: "approve", state: "ok", title: "收下要你点，收下后也能撤销", detail: "工作台不会替你点收下；收下以后在任务里还能一键撤回。" },
    { id: "local", state: "ok", title: "资料只留在这台电脑", detail: "任务记录和 Key 都存在本机，不上传、不统计。" },
  ];
}

/** 侧边栏 / 首页用的一句话：全都好就不说话。 */
export function safetyHeadline(items: ReadonlyArray<SafetyItem>): string | null {
  const bad = items.filter((i) => i.state === "bad");
  if (bad.length > 0) return bad[0]!.title;
  return null;
}
