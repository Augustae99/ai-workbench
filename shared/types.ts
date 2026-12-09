export type RoleLayer = "lead" | "execute" | "review";
export type RoleTrack = "code" | "content";

export type ApiProviderId =
  | "deepseek"
  | "qwen"
  | "glm"
  | "kimi"
  | "minimax"
  | "hunyuan"
  | "anthropic"
  | "gemini"
  | "openai"
  | "grok"
  | "muse"
  | "openrouter"
  | "custom";

export type RunnerKind =
  | "demo"
  | "claude-cli"
  | "gemini-cli"
  | "codex-cli"
  | "dsh-cli"
  | "anthropic-api"
  | "openai-api"
  | "gemini-api"
  | "deepseek-api"
  | "qwen-api"
  | "glm-api"
  | "kimi-api"
  | "minimax-api"
  | "hunyuan-api"
  | "grok-api"
  | "muse-api"
  | "openrouter-api"
  | "custom-api";

/** 员工擅长的活：没 @ 人时按这个自动派活（见 shared/routing.ts）。 */
export type TaskSkill = "code" | "writing" | "research" | "longdoc" | "design" | "data";

export type ReasoningEffort = "auto" | "low" | "medium" | "high" | "xhigh" | "max";

export interface AgentRole {
  readonly id: string;
  readonly name: string;
  /** Core Lead and Reviewer stay read-only so they never grade their own edits. */
  readonly isCore?: boolean;
  readonly layer: RoleLayer;
  readonly track: RoleTrack;
  readonly runner: RunnerKind;
  readonly model: string;
  readonly effort?: ReasoningEffort;
  readonly writable: boolean;
  readonly enabled: boolean;
  readonly instructions: string;
  readonly whenToUse: string;
  /** 用户标的擅长；没标的员工不会被自动派活（默认执行位除外）。 */
  readonly strengths?: ReadonlyArray<TaskSkill>;
}

export type VerificationStatus = "pass" | "fail" | "warn" | "skip";

export interface VerificationCheck {
  readonly id: string;
  readonly label: string;
  readonly status: VerificationStatus;
  readonly detail: string;
}

export interface VerificationReport {
  readonly checks: ReadonlyArray<VerificationCheck>;
  /** Only hard failures block delivery; warn/skip stay visible on the receipt. */
  readonly passed: boolean;
  readonly checkedAt: number;
}

export interface MergeInfo {
  readonly preMergeHead: string;
  readonly mergeCommit: string;
  readonly mergedAt: number;
}

export interface HandoffSheet {
  /** Machine-verified truth from git/filesystem, never written by AI. */
  readonly changedFiles: ReadonlyArray<string>;
  readonly diffSummary: string;
  readonly fullDiff?: string;
  readonly gatePassed: boolean | null;
  readonly gateLogs: string;
  /** Machine verification (boundary, test integrity, secret scan, gate). */
  readonly verification?: VerificationReport;
  /** AI-filled 4 lines for the next teammate. */
  readonly goal: string;
  readonly decisions: string;
  readonly remaining: string;
  readonly nextStep: string;
}

/** 白板上的一条「做完了」：只在人点了「批准收工」后才写入。 */
export interface BoardEntry {
  readonly at: number;
  readonly sessionId: string;
  readonly title: string;
  readonly goal: string;
  readonly decisions: string;
  readonly files: ReadonlyArray<string>;
}

/**
 * 共享白板，每个项目一块，分两层：
 * - 给人看：shared/board.ts 的 boardSummary（3～5 行）；
 * - 给 AI 看：boardMarkdown（详细 Markdown，有字数上限）。
 */
export interface Whiteboard {
  readonly rules: ReadonlyArray<string>;
  readonly decisions: ReadonlyArray<string>;
  /** 关键文件（按 git 挑，跳过安装包、图片、锁文件），读取时现算。 */
  readonly files: ReadonlyArray<string>;
  readonly updatedAt: number;
  readonly projectPath?: string;
  /** 最近批准收工的事，新的在前，最多 8 条。 */
  readonly done?: ReadonlyArray<BoardEntry>;
  /** 还没做完 / 下一步，取最近一次收工的交接单。 */
  readonly open?: ReadonlyArray<string>;
  /** 项目自带说明（AGENTS.md / CLAUDE.md / README.md 开头），读取时现算。 */
  readonly projectNotes?: { readonly file: string; readonly text: string };
}

export interface NotebookEntry {
  readonly id: string;
  readonly roleId: string;
  readonly text: string;
  readonly hits: number;
  readonly createdAt: number;
  readonly lastUsedAt: number;
  readonly sourceTaskTitle?: string;
}

export interface TaskBill {
  readonly billingMode: "api" | "subscription" | "mixed" | "demo";
  readonly apiCostCny: number;
  readonly subEquivalentCny: number;
  readonly missingTokens: boolean;
  readonly inputTokens: number;
  readonly outputTokens: number;
  readonly durationMs: number;
  readonly reworkCount: number;
  readonly firstPassSuccess: boolean;
  readonly caughtIssuesCount: number;
  readonly changedFileCount: number;
  readonly todayApiCostCny: number;
  readonly weekApiCostCny: number;
  readonly todaySubEquivalentCny: number;
  readonly weekSubEquivalentCny: number;
}

export interface AcceptanceResult {
  readonly text: string;
  readonly passed: boolean | null;
  readonly note?: string;
}

export interface DeliveryReceipt {
  readonly checks: ReadonlyArray<VerificationCheck>;
  readonly changedFiles: ReadonlyArray<string>;
  readonly diffSummary: string;
  readonly reviewerName: string;
  readonly reviewVerdict: "PASS" | "REJECT";
  readonly reviewNote: string;
  readonly bill: TaskBill;
  readonly acceptance?: ReadonlyArray<AcceptanceResult>;
  readonly reviewedCommit?: string;
  readonly mergeInfo?: MergeInfo;
}

export interface TaskStep {
  readonly id: string;
  readonly kind:
    | "user"
    | "plan"
    | "work"
    | "gate"
    | "review"
    | "handoff"
    | "summary"
    | "contract"
    | "context"
    | "bill"
    | "receipt"
    | "alert";
  readonly roleId?: string;
  readonly roleName?: string;
  readonly title: string;
  readonly content: string;
  readonly status: "running" | "pass" | "reject" | "info";
  /** 这一步真正用的模型（执行/质检/总控），方便核对“计划说的”和“实际用的”是否一致。 */
  readonly model?: string;
  readonly handoff?: HandoffSheet;
  readonly bill?: TaskBill;
  readonly receipt?: DeliveryReceipt;
  readonly durationMs?: number;
  /** 接力里这一步属于第几块活（从 0 数）。 */
  readonly piece?: number;
  /** 正在干时它写出来的最后一小段字（点开头像看）。做完后不再更新。 */
  readonly live?: string;
  readonly at: number;
}

/** 接力里的一块活：谁干、谁查。 */
export interface RelayPieceInfo {
  readonly seat: "deepseek" | "codex";
  readonly task: string;
  readonly criteria: ReadonlyArray<string>;
  readonly workerId: string;
  readonly workerName: string;
  readonly checkerId: string;
  readonly checkerName: string;
  /** 本该 Codex 干、没接上由 DeepSeek 代班。 */
  readonly standIn?: boolean;
}

/** 一句话变结果的接力（server/relay.ts）。 */
export interface RelayInfo {
  readonly mode: "answer" | "write" | "files";
  readonly leadId: string;
  readonly leadName: string;
  readonly pieces: ReadonlyArray<RelayPieceInfo>;
  /** 交给你的结果正文（写东西的活是全文；改文件的活是一两句说明）。 */
  readonly result?: string;
  /** 开工前总指挥想先问你的（话说得含糊时，最多 2 个，每个给几个选项点）。答了就接着开工。 */
  readonly questions?: ReadonlyArray<ClarifyQuestion>;
}

export interface ClarifyQuestion {
  readonly q: string;
  readonly options: ReadonlyArray<string>;
}

export type SubtaskStatus = "pending" | "running" | "pass" | "fail" | "skipped";

export interface Subtask {
  readonly id: string;
  readonly roleId: string;
  readonly roleName: string;
  readonly layer: RoleLayer;
  readonly instruction: string;
  readonly dependsOn: ReadonlyArray<string>;
  readonly status: SubtaskStatus;
  readonly output: string;
  readonly changedFiles: ReadonlyArray<string>;
  readonly diffSummary: string;
  readonly fullDiff?: string;
  readonly worktreePath?: string;
  readonly branchName?: string;
  readonly durationMs?: number;
  readonly error?: string;
}

export type SessionCategory = "chat" | "code" | "content";

export interface TaskSession {
  readonly id: string;
  /** 由哪条日常任务到点自动开工的。 */
  readonly routineId?: string;
  /** 助理写出的事里，人已经点过「加上」的序号。 */
  readonly assistantDone?: ReadonlyArray<number>;
  readonly title: string;
  /** 你收起来了：不在左边的列表里，放进最下面的「归档」。 */
  readonly archived?: boolean;
  /** 你钉在列表最上面了。 */
  readonly pinned?: boolean;
  /** 放在哪个工作区；没写的算「工作」。 */
  readonly workspaceId?: string;
  readonly category: SessionCategory;
  readonly status: "running" | "waiting_approval" | "done" | "paused" | "error" | "cancelled";
  readonly worktreePath?: string;
  readonly branchName?: string;
  readonly touchedFiles?: ReadonlyArray<string>;
  /** 收下时真正放进项目里的文件（相对项目文件夹）。 */
  readonly deliveredFiles?: ReadonlyArray<string>;
  readonly merged?: boolean;
  readonly mergeInfo?: MergeInfo;
  readonly rolledBack?: boolean;
  readonly workspacePath?: string;
  readonly subtasks?: ReadonlyArray<Subtask>;
  readonly contextSummary?: string;
  readonly acceptanceCriteria?: ReadonlyArray<string>;
  readonly reviewedCommit?: string;
  readonly reworkRound: number;
  readonly reworkSessionId?: string;
  /** 没 @ 人时自动派活的结果：派给谁、为什么。 */
  readonly routing?: {
    readonly roleId: string;
    readonly roleName: string;
    readonly why: string;
    readonly auto: boolean;
  };
  readonly relay?: RelayInfo;
  readonly steps: ReadonlyArray<TaskStep>;
  readonly createdAt: number;
  readonly updatedAt: number;
}

export interface RoleStats {
  readonly dispatched: number;
  readonly completed: number;
  readonly reworked: number;
  readonly totalDurationMs: number;
  readonly firstPassCount: number;
}

export interface UsageLedgerEntry {
  readonly at: number;
  readonly roleId: string;
  readonly billing: "api" | "subscription" | "demo";
  readonly costCny: number;
  /** 下面几项从 0.10.2 起才记；旧记录没有，用角色当前设置补。 */
  readonly runner?: RunnerKind;
  readonly model?: string;
  readonly inputTokens?: number;
  readonly outputTokens?: number;
}

export type ThemeMode = "system" | "light" | "dark";
export type ViewDensity = "compact" | "detailed";
export type FontChoice = "system" | "pingfang" | "serif" | "mono";
export type AppearancePreset = "paper" | "apple" | "gemini" | "claude" | "mint" | "midnight" | "custom";

export interface ThemePalette {
  readonly background: string;
  readonly foreground: string;
  readonly accent: string;
}

export interface AppearanceSettings {
  readonly theme: ThemeMode;
  readonly density: ViewDensity;
  readonly contrast: number;
  readonly font: FontChoice;
  readonly fontSize: number;
  readonly preset: AppearancePreset;
  readonly dark: ThemePalette;
  readonly light: ThemePalette;
}

export interface CustomEndpointConfig {
  readonly baseUrl: string;
  readonly defaultModel: string;
  readonly hasKey: boolean;
}

export type SidebarWidget = "team" | "usage";
export const SIDEBAR_WIDGETS: ReadonlyArray<SidebarWidget> = ["team", "usage"];

export type UiLanguage = "zh" | "en";
export type UiLanguagePref = "system" | UiLanguage;

export interface WorkbenchConfig {
  readonly workspacePath: string;
  readonly gateCommand: string;
  readonly maxReworkRounds: number;
  readonly timeoutSeconds: number;
  readonly demoMode: boolean;
  readonly onboardingDone: boolean;
  readonly simpleMode: boolean;
  /** 桌面右侧的悬浮小面板（HUD）开不开。 */
  readonly showHud: boolean;
  /** 侧边栏里放哪些小卡片，按顺序。 */
  readonly sidebarWidgets: ReadonlyArray<SidebarWidget>;
  readonly appearance: AppearanceSettings;
  readonly apiKeyStatus: Readonly<Record<ApiProviderId, boolean>>;
  readonly customEndpoint: CustomEndpointConfig;
  readonly cliInstalled: {
    readonly claude: boolean;
    readonly gemini: boolean;
    readonly codex: boolean;
    readonly dsh: boolean;
  };
  /** 用户在「AI 清单」里关掉的那几家（见 shared/ai-family.ts）。 */
  readonly hiddenAis: ReadonlyArray<string>;
  /** 遇到难活自动换更强的模型。默认关。 */
  readonly autoModelUpgrade?: boolean;
  /** 做完弹礼盒、收下算过一关；默认开。 */
  readonly rewardHints?: boolean;
  /** 开礼盒、过关时的小音效；默认开。 */
  readonly rewardSound?: boolean;
  /** 界面语言：跟随系统 / 中文 / English。 */
  readonly language?: UiLanguagePref;
  /** 界面实际用的语言（页面算好后告诉服务器），AI 交给用户的东西用这种语言写。 */
  readonly replyLanguage?: UiLanguage;
  /** 项目文件夹就是 AI 工作台自己的源码。 */
  readonly workspaceIsWorkbench?: boolean;
  /** 哪家 AI 最近登录失败（时间戳）；跑成功一次就清掉。 */
  readonly aiAuthFailedAt: Readonly<Partial<Record<string, number>>>;
  /** 订阅额度用完的那几家 → 几点恢复（自动派活先跳过）。 */
  readonly quotaOutUntil?: Readonly<Partial<Record<string, number>>>;
  /** 用户自己上传的 AI 图标：哪一家 → 版本号（改了就变，用来刷新图片）。 */
  readonly customIcons: Readonly<Partial<Record<string, number>>>;
}

export interface WorkbenchSnapshot {
  readonly roles: ReadonlyArray<AgentRole>;
  readonly sessions: ReadonlyArray<TaskSession>;
  readonly whiteboard: Whiteboard;
  readonly notebooks: ReadonlyArray<NotebookEntry>;
  readonly stats: Readonly<Record<string, RoleStats>>;
  readonly config: WorkbenchConfig;
  /** 定时任务（老数据、测试里可能没有）。 */
  readonly routines?: ReadonlyArray<import("./routines").Routine>;
  /** 装扮盲盒（老数据、测试里可能没有）。 */
  readonly wardrobe?: import("./wardrobe").Wardrobe;
}
