import {
  ArrowUpIcon,
  CheckIcon,
  ChevronDownIcon,
  CircleCheckIcon,
  CircleIcon,
  CircleXIcon,
  CopyIcon,
  DownloadIcon,
  GiftIcon,
  LoaderCircleIcon,
  MenuIcon,
  RotateCcwIcon,
  SearchIcon,
  SettingsIcon,
  SparklesIcon,
  SquareIcon,
  SquarePenIcon,
  UserRoundIcon,
  XIcon,
} from "lucide-react";
import { useEffect, useMemo, useRef, useState, type ReactNode } from "react";

import { roleReady } from "../shared/ai-family";
import { canContinue, canRevise } from "../shared/continue";
import { previewFile, previewOf } from "../shared/delivery";
import { docBlocks, exportName } from "../shared/doc-blocks";
import { pickCrew } from "../shared/relay";
import { askText, groupSessions, homeView, searchSessions, pieceViews, waitingAnswer, relaySeats, resultOf, type CheckState } from "../shared/relay-view";
import { billLines, durationText, lastBill } from "../shared/timeline";
import type { AgentRole, TaskSession, WorkbenchSnapshot } from "../shared/types";
import { announceCleared, playChime } from "./chime";
import { giftSince, markGiftOpened, openedGifts, reducedMotion } from "./gifts";
import { giftLine, giftWrapped, settlement } from "../shared/reward";
import { giftTier, seatLevels, TIER_NAME, type GiftTier } from "../shared/play";
import { SKIN_BY_ID, type SuitMascot as SuitMascotKind } from "../shared/wardrobe";
import { LogoArt } from "./LogoArt";
import { DeliveryCard } from "./DeliveryCard";
import { HumanText } from "./HumanText";
import { RoutineGroup } from "./Routines";
import { ArchivedGroup, TaskGroup } from "./TaskList";
import { PlayPanel, useWeeklyReport, WeeklyReportCard } from "./Play";
import { QuestLine } from "./QuestLine";
import { SpendLine, SpendPanel, useSpend } from "./Spend";
import { RelayBar } from "./RelayBar";
import { SafetyNotice } from "./SafetyNotice";
import { TeamTimeline } from "./TeamTimeline";
import { VoiceInput } from "./VoiceInput";
import { WorkspaceBar, WorkspaceDot, useWorkspaces } from "./Workspaces";
import { LearnedLine, MemoryPanel, useMemory } from "./MemoryPanel";
import type { MemoryNote } from "../shared/memory";
import { MAIN_ID, SCRATCH_ID, sessionsIn, waitingByWorkspace, workspaceOf, type Workspace } from "../shared/workspaces";
import { routinesIn } from "../shared/routines";

type Snapshot = WorkbenchSnapshot;

async function post(path: string, body?: unknown): Promise<{ ok: boolean; message?: string; session?: TaskSession }> {
  try {
    const res = await fetch(path, {
      method: "POST",
      ...(body === undefined ? {} : { headers: { "Content-Type": "application/json" }, body: JSON.stringify(body) }),
    });
    const data = (await res.json().catch(() => ({}))) as { ok?: boolean; message?: string; session?: TaskSession };
    return { ...data, ok: res.ok && data.ok !== false };
  } catch {
    return { ok: false, message: "连不上工作台，稍后再试。" };
  }
}


/** 这条任务里你说的第一句话（接着说的不算）。 */
function firstAsk(session: TaskSession): string {
  return session.steps.find((s) => s.kind === "user")?.content ?? session.title;
}

/** 后来又说的话（再改改、接着说），按时间排。 */
function laterAsks(session: TaskSession): string[] {
  return session.steps
    .filter((s) => s.kind === "user")
    .slice(1)
    .map((s) => askText(s.content))
    .filter(Boolean);
}

/**
 * 工作台：电脑是主场，手机是遥控器，同一套界面。
 * 左边任务列表；中间一句你说的话、一条三人接力条、一张结果卡；底下一个输入框。
 * 输入框跟着任务走：新任务就是派活，等你收下时就是「再改改」，答完了就是「接着说」。
 */
export function Workbench(props: {
  readonly snapshot: Snapshot;
  readonly activeId: string | null;
  readonly onSelect: (id: string | null) => void;
  readonly onRefresh: () => Promise<void>;
  /** 手机上没有设置（Key、文件夹都在电脑上改）。 */
  readonly onOpenSettings?: () => void;
  readonly onOpenSafety?: () => void;
  readonly onPhone: boolean;
}) {
  const { snapshot, activeId, onSelect, onRefresh } = props;
  const [drawer, setDrawer] = useState(false);
  const [playOpen, setPlayOpen] = useState(false);
  const [spendOpen, setSpendOpen] = useState(false);
  const spend = useSpend(snapshot.sessions.length);
  const [report, setReport] = useWeeklyReport(props.snapshot.sessions, props.snapshot.roles, props.snapshot.config.rewardHints !== false && !props.onPhone);
  const active = snapshot.sessions.find((s) => s.id === activeId) ?? null;
  const crew = useMemo(
    () => pickCrew(snapshot.roles, (r) => snapshot.config.demoMode || roleReady(r, snapshot.config)),
    [snapshot.roles, snapshot.config],
  );
  const composerRef = useRef<HTMLTextAreaElement>(null);
  // 首页点「常说的话」：放进输入框，你可以改两个字再发。
  const [seed, setSeed] = useState<{ readonly text: string; readonly at: number } | null>(null);
  const isDesktop = Boolean(window.workbenchDesktop?.isDesktop);

  const select = (id: string | null) => {
    onSelect(id);
    setDrawer(false);
  };
  const focusComposer = () => window.setTimeout(() => composerRef.current?.focus(), 30);

  // ⌘N 新任务、⌘/ 回到输入框。
  useEffect(() => {
    const onKey = (event: KeyboardEvent) => {
      if (!(event.metaKey || event.ctrlKey) || event.altKey || event.isComposing) return;
      const key = event.key.toLowerCase();
      if (key === "n" && !event.shiftKey) {
        event.preventDefault();
        onSelect(null);
        focusComposer();
      } else if (key === "/") {
        event.preventDefault();
        focusComposer();
      } else if (key === "k") {
        event.preventDefault();
        setDrawer(true);
        window.setTimeout(() => searchRef.current?.focus(), 30);
      }
    };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, [onSelect]);

  // 工作区：左边只看切着的那个；搜索还是全都搜。
  const spaces = useWorkspaces();
  const ws = spaces.list.find((w) => w.id === spaces.current) ?? spaces.list[0]!;
  const mine = useMemo(
    () => sessionsIn(snapshot.sessions, spaces.current, spaces.list, Date.now()),
    [snapshot.sessions, spaces.current, spaces.list],
  );
  const waiting = useMemo(() => waitingByWorkspace(snapshot.sessions, spaces.list), [snapshot.sessions, spaces.list]);
  const counts = useMemo(() => {
    const out: Record<string, number> = {};
    for (const s of snapshot.sessions) out[workspaceOf(s, spaces.list)] = (out[workspaceOf(s, spaces.list)] ?? 0) + 1;
    return out;
  }, [snapshot.sessions, spaces.list]);
  // 打开别的工作区里的任务（比如从搜索里点开）：顺手切过去，左边对得上。
  const activeSpace = active ? workspaceOf(active, spaces.list) : null;
  const { setCurrent } = spaces;
  useEffect(() => {
    if (activeSpace) setCurrent(activeSpace);
  }, [activeSpace, setCurrent]);

  const groups = groupSessions(mine);
  const [query, setQuery] = useState("");
  const searchRef = useRef<HTMLInputElement>(null);
  const found = query.trim() ? searchSessions(snapshot.sessions, query) : null;
  const rowProps = { activeId, onRefresh, onSelect: select, workspaces: spaces.list, canSchedule: !props.onPhone };
  const routines = routinesIn(snapshot.routines ?? [], spaces.current, MAIN_ID);
  // 「它记得的你」
  const memory = useMemory();
  const [memoryOpen, setMemoryOpen] = useState<null | "view" | "import">(null);

  return (
    <div className="wb-shell flex h-full min-h-0 text-ink lg:grid lg:grid-cols-[256px_minmax(0,1fr)]">
      {drawer ? <div aria-hidden="true" className="wb-scrim fixed inset-0 z-30 lg:hidden" onClick={() => setDrawer(false)} /> : null}
      <aside
        aria-label="任务列表"
        className={`${
          drawer ? "wb-drawer fixed inset-y-0 left-0 z-40 flex w-[min(300px,86vw)] shadow-2xl" : "hidden"
        } wb-sidebar min-h-0 flex-col lg:static lg:z-auto lg:flex lg:w-auto lg:shadow-none`}
      >
        <div className={`flex h-[52px] shrink-0 items-center gap-2 px-3 ${isDesktop ? "drag pl-[84px]" : ""}`}>
          <span aria-label="AI 工作台" className="wb-wordmark flex-1 truncate pl-1 text-ink" role="img">
            AI Workbench
          </span>
          {drawer ? (
            <button
              aria-label="收起"
              className="press no-drag grid size-8 place-items-center rounded-lg text-muted hover:bg-fill hover:text-ink lg:hidden"
              onClick={() => setDrawer(false)}
              type="button"
            >
              <XIcon className="size-4" />
            </button>
          ) : null}
          <button
            aria-label="新任务"
            className="press no-drag grid size-8 place-items-center rounded-lg text-muted hover:bg-fill hover:text-ink"
            onClick={() => {
              select(null);
              focusComposer();
            }}
            title="新任务  ⌘N"
            type="button"
          >
            <SquarePenIcon className="size-[18px]" strokeWidth={1.8} />
          </button>
        </div>
        <WorkspaceBar
          canEdit={!props.onPhone}
          counts={counts}
          current={spaces.current}
          list={spaces.list}
          onChanged={(list, id) => {
            spaces.setList(list);
            if (id) {
              spaces.setCurrent(id);
              select(null);
            }
            void onRefresh();
          }}
          onSwitch={(id) => {
            spaces.setCurrent(id);
            setQuery("");
            select(null);
          }}
          waiting={waiting}
        />
        {snapshot.sessions.length > 0 ? (
          <div className="shrink-0 px-2 pb-1">
            <label className="wb-field wb-search flex items-center gap-1.5 px-2 py-1.5">
              <SearchIcon aria-hidden="true" className="size-3.5 shrink-0 text-muted" />
              <input
                aria-label="搜任务"
                className="min-w-0 flex-1 bg-transparent text-[0.833rem] text-ink outline-none placeholder:text-muted"
                onChange={(e) => setQuery(e.target.value)}
                onKeyDown={(e) => {
                  if (e.key === "Escape") {
                    setQuery("");
                    e.currentTarget.blur();
                  }
                  if (e.key === "Enter" && !e.nativeEvent.isComposing && found?.[0]) select(found[0].id);
                }}
                placeholder="搜任务  ⌘K"
                ref={searchRef}
                type="search"
                value={query}
              />
            </label>
          </div>
        ) : null}
        <nav className="min-h-0 flex-1 overflow-y-auto px-2 pb-3">
          {found ? (
            found.length > 0 ? (
              <TaskGroup {...rowProps} currentWorkspace={spaces.current} label={`搜到 ${found.length} 条`} sessions={found.slice(0, 50)} />
            ) : (
              <p className="t-footnote px-2 pt-3 text-muted">{`没搜到「${query.trim()}」，换个词试试。`}</p>
            )
          ) : mine.length === 0 ? (
            <p className="t-footnote px-2 pt-2 text-muted">
              {ws.id === SCRATCH_ID ? "随手问的放这里，7 天后自己收进归档。" : `在「${ws.name}」里派的活会排在这里。`}
            </p>
          ) : (
            <>
              <TaskGroup {...rowProps} label="置顶" sessions={groups.pinned} />
              <TaskGroup {...rowProps} label="等你看" sessions={groups.needsYou} />
              <TaskGroup {...rowProps} label="在做" sessions={groups.running} />
              <RoutineGroup canEdit={!props.onPhone} onRefresh={onRefresh} onSelect={select} routines={routines} />
              <TaskGroup {...rowProps} label="以前的" sessions={groups.earlier.slice(0, 40)} />
              <ArchivedGroup {...rowProps} sessions={groups.archived} />
            </>
          )}
        </nav>
        <div className="shrink-0 border-t border-line/70 px-3 pt-2.5 pb-3">
          <SpendLine onOpen={() => setSpendOpen(true)} report={spend.report} />
          {snapshot.config.rewardHints !== false ? <QuestLine onOpen={() => setPlayOpen(true)} sessions={snapshot.sessions} wardrobe={snapshot.wardrobe} /> : null}
          {!props.onPhone ? (
            <button
              className="press flex w-full items-center gap-2 rounded-lg px-1.5 py-1.5 text-[0.8rem] text-muted hover:bg-fill hover:text-ink"
              onClick={() => setMemoryOpen("view")}
              type="button"
            >
              <UserRoundIcon className="size-4" />
              它记得的你
              {memory.notes.length > 0 ? <span className="ml-auto tabular-nums">{memory.notes.length}</span> : null}
            </button>
          ) : null}
          {props.onOpenSettings ? (
            <button
              className="press flex w-full items-center gap-2 rounded-lg px-1.5 py-1.5 text-[0.8rem] text-muted hover:bg-fill hover:text-ink"
              onClick={props.onOpenSettings}
              type="button"
            >
              <SettingsIcon className="size-4" />
              设置
            </button>
          ) : (
            <p className="t-caption px-1 text-muted">在手机上 · 设置请在电脑上改</p>
          )}
        </div>
      </aside>

      <main className="wb-main flex min-h-0 min-w-0 flex-1 flex-col">
        <header className={`flex h-[52px] shrink-0 items-center gap-2 px-3 lg:hidden ${isDesktop ? "drag pl-[84px]" : ""}`}>
          <button
            aria-label="任务列表"
            className="press no-drag relative grid size-9 place-items-center rounded-lg text-muted hover:bg-fill hover:text-ink"
            onClick={() => setDrawer(true)}
            type="button"
          >
            <MenuIcon className="size-5" />
            {groups.needsYou.length > 0 || Object.keys(waiting).length > 0 ? (
              <span className="absolute top-1 right-1 size-2 rounded-full bg-accent" aria-label="有任务等你看" />
            ) : null}
          </button>
          <span className="t-headline min-w-0 flex-1 truncate text-center text-ink">{active ? active.title : "AI 工作台"}</span>
          <button
            aria-label="新任务"
            className="press no-drag grid size-9 place-items-center rounded-lg text-muted hover:bg-fill hover:text-ink"
            onClick={() => {
              select(null);
              focusComposer();
            }}
            type="button"
          >
            <SquarePenIcon className="size-5" strokeWidth={1.8} />
          </button>
        </header>
        <div className={`hidden h-[52px] shrink-0 lg:block ${isDesktop ? "drag" : ""}`} />

        <div className="min-h-0 flex-1 overflow-y-auto">
          <div className="mx-auto w-full max-w-[720px] px-5 pb-8">
            {active ? (
              <TaskView
                crew={crew}
                memory={memory.notes}
                onMemory={memory.setNotes}
                onFocusComposer={focusComposer}
                onRefresh={onRefresh}
                onSelect={select}
                session={active}
                snapshot={snapshot}
              />
            ) : (
              <HomeView
                crew={crew}
                sessions={mine}
                workspace={ws}
                memoryCount={memory.notes.length}
                onOpenMemory={props.onPhone ? undefined : (startImport) => setMemoryOpen(startImport ? "import" : "view")}
                onOpenSafety={props.onOpenSafety}
                onOpenSettings={props.onOpenSettings}
                onOpenTask={select}
                onUsePhrase={(text) => setSeed({ text, at: Date.now() })}
                levels={snapshot.config.rewardHints !== false ? seatLevels(snapshot.sessions, snapshot.roles) : undefined}
                snapshot={snapshot}
              />
            )}
          </div>
        </div>

        <Composer
          inputRef={composerRef}
          seed={seed}
          onRefresh={onRefresh}
          onSelect={select}
          onPhone={props.onPhone}
          session={active}
          workspace={ws}
        />
      </main>
      {memoryOpen ? (
        <MemoryPanel notes={memory.notes} onChanged={memory.setNotes} onClose={() => setMemoryOpen(null)} startImport={memoryOpen === "import"} />
      ) : null}
      {spendOpen ? (
        <SpendPanel
          onClose={() => setSpendOpen(false)}
          onOpenTask={(id) => select(id)}
          onReload={spend.reload}
          report={spend.report}
          sessions={snapshot.sessions}
        />
      ) : null}
      {playOpen ? (
        <PlayPanel
          onClose={() => setPlayOpen(false)}
          onOpenReport={(r) => {
            setPlayOpen(false);
            setReport(r);
          }}
          roles={snapshot.roles}
          sessions={snapshot.sessions}
          hasCodex={Boolean(crew?.codex)}
          sound={snapshot.config.rewardSound !== false}
          wardrobe={snapshot.wardrobe}
        />
      ) : null}
      {report ? <WeeklyReportCard onClose={() => setReport(null)} onOpenTask={(id) => select(id)} report={report} /> : null}
    </div>
  );
}

/** 首页标题下一行：现在在哪个工作区、在哪个文件夹干活。默认的「工作」不多说。 */
function WorkspaceNote(props: { readonly workspace: Workspace }) {
  const w = props.workspace;
  if (w.id === "main" && !w.folder) return null;
  const folder = w.folder ? w.folder.replace(/\/+$/, "").split("/").pop() : null;
  return (
    <p className="t-footnote mt-3 inline-flex items-center gap-1.5 rounded-full bg-fill px-3 py-1 text-muted">
      {w.id === SCRATCH_ID ? (
        <span aria-hidden="true" className="inline-block size-2 rounded-full border border-muted" />
      ) : (
        <WorkspaceDot color={w.color} />
      )}
      <span className="text-ink">{w.name}</span>
      {w.id === SCRATCH_ID || folder ? (
        <>
          <span aria-hidden="true">·</span>
          {w.id === SCRATCH_ID ? "随手问的放这里，只回答和写东西，不改文件" : `在「${folder}」文件夹里干活`}
        </>
      ) : null}
    </p>
  );
}

function HomeView(props: {
  readonly snapshot: Snapshot;
  /** 只是这个工作区的任务。 */
  readonly sessions: ReadonlyArray<TaskSession>;
  readonly workspace: Workspace;
  readonly memoryCount: number;
  readonly onOpenMemory?: (startImport: boolean) => void;
  readonly crew: ReturnType<typeof pickCrew>;
  readonly onOpenSettings?: () => void;
  readonly onOpenSafety?: () => void;
  readonly onOpenTask: (id: string) => void;
  readonly onUsePhrase: (text: string) => void;
  readonly levels?: ReturnType<typeof seatLevels>;
}) {
  const { crew } = props;
  const home = useMemo(() => homeView(props.sessions, Date.now()), [props.sessions]);
  // 穿着整套主题时，首页换成主题自己的开场白。
  const wearing = props.snapshot.config.rewardHints !== false ? props.snapshot.wardrobe?.wearing : undefined;
  const skin = wearing ? SKIN_BY_ID.get(wearing) : undefined;
  const seats = relaySeats({
    roles: props.snapshot.roles,
    lead: crew?.lead ?? null,
    deepseek: crew?.deepseek ?? null,
    codex: crew?.codex ?? null,
  });
  return (
    <div className="flex min-h-[60vh] flex-col items-center justify-center pt-6 text-center">
      <h1 className="t-title text-[1.4rem] text-ink sm:text-[1.6rem]">
        {skin ? skin.greeting.title : `说一句话，交给${seats.length === 3 ? "三" : "两"}位 AI`}
      </h1>
      <p className="mt-2 max-w-[440px] text-[0.933rem] leading-relaxed text-muted">
        {skin
          ? skin.greeting.sub
          : crew?.codex
            ? "Claude 拆活，DeepSeek 干复杂的活，Codex 干后端的活，两人做完互相检查，再把结果交到你手上。"
            : "Claude 拆活，DeepSeek 动手干，干完再找一位检查，然后把结果交到你手上。"}
      </p>
      <WorkspaceNote workspace={props.workspace} />
      {props.onOpenMemory ? (
        <button
          className="press t-footnote mt-2 inline-flex items-center gap-1.5 rounded-full px-3 py-1 text-muted hover:bg-fill hover:text-ink"
          onClick={() => props.onOpenMemory!(props.memoryCount === 0)}
          type="button"
        >
          <UserRoundIcon className="size-3.5" />
          {props.memoryCount > 0 ? `它记得你 ${props.memoryCount} 件事` : "让它认识你：把 Claude 里的东西带进来"}
        </button>
      ) : null}
      <div className="mt-8">
        <RelayBar levels={props.levels} seats={seats} showJobs />
      </div>

      {props.onOpenSafety ? (
        <div className="mt-5 w-full max-w-[480px] text-left">
          <SafetyNotice onOpen={props.onOpenSafety} />
        </div>
      ) : null}

      {home.recent.length > 0 ? (
        <section aria-label="最近交来的" className="mt-10 w-full max-w-[560px] text-left">
          <div className="flex items-baseline justify-between gap-3 px-1">
            <h2 className="text-[0.867rem] font-semibold text-ink">最近交来的</h2>
            {home.week ? (
              <p className="t-caption tabular-nums text-muted">
                {`这周交了 ${home.week.delivered} 样 · 一共干了 ${durationText(home.week.workMs)}${home.week.costCny > 0 ? ` · 花了 ${formatCny(home.week.costCny)}` : ""}`}
              </p>
            ) : null}
          </div>
          <ul className="mt-2 space-y-2">
            {home.recent.map((r) => (
              <li key={r.id}>
                <button
                  className="press wb-card block w-full px-4 py-3 text-left hover:ring-1 hover:ring-line"
                  onClick={() => props.onOpenTask(r.id)}
                  type="button"
                >
                  <span className="flex items-center justify-between gap-3">
                    <span className="truncate text-[0.867rem] font-medium text-ink">{r.title}</span>
                    {r.waiting ? <span className="t-caption shrink-0 text-ok">等你收下</span> : null}
                  </span>
                  {r.excerpt ? <span className="t-caption mt-0.5 block truncate text-muted">{r.excerpt}</span> : null}
                </button>
              </li>
            ))}
          </ul>
        </section>
      ) : null}

      {home.phrases.length > 0 ? (
        <section aria-label="你常说的" className="mt-6 w-full max-w-[560px] text-left">
          <h2 className="px-1 text-[0.867rem] font-semibold text-ink">你常说的</h2>
          <div className="wb-phrases mt-3 flex flex-wrap gap-x-2 gap-y-3">
            {home.phrases.map((p) => (
              <button
                className="wb-phrase press max-w-full truncate rounded-full px-3.5 py-1.5 text-[0.867rem] text-ink"
                key={p}
                onClick={() => props.onUsePhrase(p)}
                type="button"
              >
                {p}
              </button>
            ))}
          </div>
        </section>
      ) : null}
    </div>
  );
}

function formatCny(value: number): string {
  return value < 1 ? `${Math.max(1, Math.round(value * 100))} 分钱` : `${value.toFixed(2)} 元`;
}

function TaskView(props: {
  readonly session: TaskSession;
  readonly snapshot: Snapshot;
  readonly memory: ReadonlyArray<MemoryNote>;
  readonly onMemory: (notes: MemoryNote[]) => void;
  readonly crew: ReturnType<typeof pickCrew>;
  readonly onRefresh: () => Promise<void>;
  readonly onSelect: (id: string | null) => void;
  readonly onFocusComposer: () => void;
}) {
  const { session, snapshot, crew } = props;
  const [busy, setBusy] = useState<"approve" | "cancel" | "rollback" | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [process, setProcess] = useState(false);
  useEffect(() => {
    setError(null);
    setProcess(false);
  }, [session.id]);

  const seats = relaySeats({
    roles: snapshot.roles,
    lead: crew?.lead ?? null,
    deepseek: crew?.deepseek ?? null,
    codex: crew?.codex ?? null,
    session,
  });
  const result = resultOf(session);
  const later = laterAsks(session);

  // 交结果那一刻：先是一个礼盒，拆开才是成品。设置里关了「礼盒和通关提示」就直接给成品。
  const rewards = snapshot.config.rewardHints !== false;
  const sound = snapshot.config.rewardSound !== false;
  const [, rerender] = useState(0);
  const [opening, setOpening] = useState(false);
  const [revealed, setRevealed] = useState<string | null>(null);
  const wrapped = rewards && giftWrapped(session, openedGifts(), giftSince());
  const seen = useRef<{ id: string; status: string }>({ id: session.id, status: session.status });
  useEffect(() => {
    // 你正看着它干活、它刚交来：叮一声。
    const was = seen.current;
    if (was.id === session.id && was.status === "running" && session.status === "waiting_approval" && wrapped && sound) playChime("gift");
    seen.current = { id: session.id, status: session.status };
    setOpening(false);
  }, [session.id, session.status, wrapped, sound]);
  const tier = wrapped ? giftTier(session, snapshot.sessions, snapshot.roles) : null;
  const suitMascot =
    snapshot.config.rewardHints !== false && snapshot.wardrobe?.wearing ? SKIN_BY_ID.get(snapshot.wardrobe.wearing)?.mascot : undefined;
  const unwrap = () => {
    if (sound) playChime(tier?.tier === "rainbow" ? "rainbow" : tier?.tier === "gold" ? "gold" : "gift");
    const finish = () => {
      markGiftOpened(session.id);
      setOpening(false);
      setRevealed(session.id);
      rerender((n) => n + 1);
    };
    if (reducedMotion()) finish();
    else {
      setOpening(true);
      window.setTimeout(finish, 460);
    }
  };

  const act = async (kind: "approve" | "cancel" | "rollback") => {
    setBusy(kind);
    setError(null);
    const r = await post(`/api/sessions/${session.id}/${kind}`);
    if (!r.ok) setError(r.message ?? "没成功，再试一次。");
    else if (kind === "approve") announceCleared(session.id);
    await props.onRefresh().catch(() => undefined);
    setBusy(null);
  };

  return (
    <article className="pt-2">
      <div className="flex justify-end">
        <p className="wb-bubble max-w-[85%] whitespace-pre-wrap rounded-[18px] rounded-br-md bg-accent px-4 py-2.5 text-left text-[0.933rem] leading-relaxed text-accent-ink">
          {firstAsk(session)}
        </p>
      </div>
      {later.map((text, i) => (
        <div className="mt-2 flex justify-end" key={i}>
          <p className="max-w-[85%] whitespace-pre-wrap rounded-[18px] rounded-br-md bg-fill px-4 py-2 text-left text-[0.867rem] leading-relaxed text-ink">
            {text}
          </p>
        </div>
      ))}

      <section className="mt-6 wb-card px-4 pt-5 pb-4">
        <RelayBar
          levels={rewards ? seatLevels(snapshot.sessions, snapshot.roles) : undefined}
          roles={snapshot.roles}
          seats={seats}
          session={session}
          sessions={snapshot.sessions}
        />
        {session.relay?.pieces.some((p) => p.standIn) ? (
          <p className="t-caption mt-2 text-center text-muted">后端那块也交给了 DeepSeek</p>
        ) : null}
        <PieceList roles={snapshot.roles} session={session} />
        {session.status === "running" ? (
          <div className="mt-3 flex justify-center">
            <button
              className="press inline-flex items-center gap-1 rounded-xl px-3 py-1.5 text-[0.8rem] text-muted hover:bg-fill hover:text-danger disabled:opacity-50"
              disabled={busy !== null}
              onClick={() => void act("cancel")}
              type="button"
            >
              <SquareIcon className="size-3.5" />
              先停下
            </button>
          </div>
        ) : null}
      </section>

      {result.kind === "ask" ? (
        <AskCard onRefresh={props.onRefresh} session={session} />
      ) : session.status !== "running" && wrapped ? (
        <GiftCard
          line={giftLine(session, snapshot.roles)}
          onOpen={unwrap}
          opening={opening}
          reasons={tier?.reasons ?? []}
          tier={tier?.tier ?? "normal"}
          {...(suitMascot ? { mascot: suitMascot } : {})}
        />
      ) : session.status !== "running" ? (
        <ResultCard
          memory={props.memory}
          onMemory={props.onMemory}
          reveal={revealed === session.id}
          busy={busy}
          error={error}
          onApprove={() => void act("approve")}
          onRevise={props.onFocusComposer}
          onRollback={() => void act("rollback")}
          result={result}
          session={session}
          snapshot={snapshot}
        />
      ) : null}

      <div className="mt-5">
        <button
          aria-expanded={process}
          className="press inline-flex items-center gap-1 rounded-lg px-1 py-1 text-[0.8rem] text-muted hover:text-ink"
          onClick={() => setProcess((v) => !v)}
          type="button"
        >
          <ChevronDownIcon className={`size-3.5 transition-transform ${process ? "" : "-rotate-90"}`} />
          看过程
        </button>
        {process ? (
          <div className="mt-2 space-y-4">
            <TeamTimeline roles={snapshot.roles} session={session} sessions={snapshot.sessions} />
          </div>
        ) : null}
      </div>
    </article>
  );
}

function BillLine(props: { readonly session: TaskSession }) {
  const bill = lastBill(props.session);
  if (!bill) return null;
  // 直接答的问题没人返修、没动文件，只说用时和花费。
  const answered = props.session.relay?.mode === "answer";
  const lines = billLines(bill, props.session).filter(
    (l) => l.label !== "谁干的" && !(answered && (l.label === "改了几轮" || l.label === "动了几个文件")),
  );
  return (
    <p className="t-caption mt-3 tabular-nums text-muted">
      {lines.map((l) => `${l.label} ${l.value}`).join(" · ")}
    </p>
  );
}

/** 礼盒：还没拆的成果。晃两下等你点；点了盖子弹开，成品冒出来。 */
function GiftCard(props: {
  readonly line: string;
  readonly opening: boolean;
  readonly onOpen: () => void;
  readonly tier: GiftTier;
  readonly reasons: ReadonlyArray<string>;
  /** 穿着品牌套装时，礼盒里坐着它的吉祥物。 */
  readonly mascot?: SuitMascotKind;
}) {
  const rare = props.tier !== "normal";
  return (
    <section
      aria-label="成果到了"
      className="wb-gift mt-4 wb-card rounded-[20px] px-5 py-7 text-center"
      data-opening={props.opening}
      data-tier={props.tier}
    >
      <div className="relative mx-auto size-16">
        <div aria-hidden="true" className="wb-gift-burst">
          {Array.from({ length: rare ? 18 : 10 }, (_, i) => (
            <i key={i} style={{ ["--i" as string]: i, ["--n" as string]: rare ? 18 : 10 }} />
          ))}
        </div>
        <div className="wb-gift-box grid size-16 place-items-center rounded-2xl bg-accent/12 text-accent">
          {props.mascot ? <LogoArt kind={props.mascot} px={60} /> : <GiftIcon className="size-8" strokeWidth={1.6} />}
        </div>
      </div>
      {rare ? <p className="wb-gift-tier mt-4 text-[0.8rem] font-semibold">{TIER_NAME[props.tier]}</p> : null}
      <p className={`${rare ? "mt-1" : "mt-4"} text-[1.05rem] font-semibold text-ink`}>
        {props.tier === "rainbow" ? "开出了彩虹礼盒！" : props.tier === "gold" ? "开出了金色礼盒！" : "有一份成果到了"}
      </p>
      {rare && props.reasons.length > 0 ? <p className="t-caption mt-1 text-ink">{props.reasons.join(" · ")}</p> : null}
      {props.line ? <p className="t-caption mt-1 text-muted">{props.line}</p> : null}
      <button
        className="press mt-5 rounded-xl bg-ink px-5 py-2.5 text-[0.933rem] font-semibold text-canvas"
        disabled={props.opening}
        onClick={props.onOpen}
        type="button"
      >
        拆开看看
      </button>
    </section>
  );
}

/** 游戏结算：第几关、一次过没有、用时 / 检查 / 花费。直接答的问题照旧一行小字。 */
function Settle(props: { readonly session: TaskSession; readonly snapshot: Snapshot }) {
  const s = settlement(props.session, props.snapshot.sessions, props.snapshot.roles);
  if (!s) return <BillLine session={props.session} />;
  return (
    <div className="wb-settle mt-4 rounded-2xl bg-fill px-4 py-3" data-perfect={s.perfect}>
      <div className="flex items-center justify-between gap-3">
        <p className={`text-[0.867rem] font-semibold tabular-nums ${s.cleared ? "text-ink" : "text-muted"}`}>{s.stage}</p>
        <span className={`wb-settle-badge inline-flex items-center gap-1 rounded-full px-2.5 py-0.5 text-[0.75rem] font-semibold ${s.perfect ? "bg-ok/15 text-ok" : "bg-canvas text-muted"}`}>
          {s.perfect ? <SparklesIcon className="size-3" /> : null}
          {s.badge}
        </span>
      </div>
      <dl className="mt-2.5 grid grid-cols-3 gap-2">
        {s.rows.slice(0, 3).map((r) => (
          <div className="min-w-0" key={r.label}>
            <dt className="t-caption text-muted">{r.label}</dt>
            <dd className="truncate text-[0.833rem] font-medium tabular-nums text-ink" title={r.value}>
              {r.value}
            </dd>
          </div>
        ))}
      </dl>
    </div>
  );
}

const CHECK_ICON: Record<CheckState, ReactNode> = {
  todo: <CircleIcon aria-label="还没查" className="size-3.5 text-line" />,
  checking: <LoaderCircleIcon aria-label="正在查" className="wb-spin size-3.5 text-accent" />,
  pass: <CircleCheckIcon aria-label="过了" className="size-3.5 text-ok" />,
  fail: <CircleXIcon aria-label="没过" className="size-3.5 text-warn" />,
};

/**
 * 每一块活：谁在做、它正在写的字（读得到时）、要做到的那几条。
 * 干活时空圈，检查时转圈，查完逐条打勾或打叉，没过的写一句为什么。
 */
function PieceList(props: { readonly session: TaskSession; readonly roles: ReadonlyArray<AgentRole> }) {
  const pieces = pieceViews(props.session, props.roles);
  if (pieces.length === 0) return null;
  return (
    <div className="mt-4 space-y-3 border-t border-line pt-3">
      {pieces.map((p, i) => (
        <div key={i}>
          <p className="text-[0.8rem] text-muted">
            <span className="font-medium text-ink">{p.worker}</span>{` 做：${p.task.length > 60 ? `${p.task.slice(0, 60)}…` : p.task}`}
            <span className="ml-1">{`· ${p.checker} 查`}</span>
          </p>
          {p.live || p.doing ? (
            <div aria-live="polite" className="wb-live mt-1.5 rounded-xl bg-fill px-3 py-2 text-[0.8rem] leading-relaxed text-ink">
              {p.live ? (
                <p className="whitespace-pre-wrap">
                  <HumanText inline text={p.live} />
                  <span aria-hidden className="wb-caret" />
                </p>
              ) : null}
              {p.doing ? <p className="t-caption mt-1 text-muted">{p.doing}</p> : null}
            </div>
          ) : null}
          {p.items.length > 0 ? (
            <ul className="mt-1.5 space-y-1">
              {p.items.map((item, j) => (
                <li className="flex items-start gap-1.5 text-[0.8rem]" key={j}>
                  <span className="mt-[3px] shrink-0">{CHECK_ICON[item.state]}</span>
                  <span className={item.state === "pass" ? "text-ink" : "text-muted"}>
                    {item.text}
                    {item.note ? <span className="block text-warn">{item.note}</span> : null}
                  </span>
                </li>
              ))}
            </ul>
          ) : null}
        </div>
      ))}
    </div>
  );
}

/**
 * 开工前先问你一句：每个问题点一个选项（也可以不点），点「就这样，开工」。
 * 想说得更细，直接在下面输入框里打字也行。
 */
function AskCard(props: { readonly session: TaskSession; readonly onRefresh: () => Promise<void> }) {
  const questions = props.session.relay?.questions ?? [];
  const [picked, setPicked] = useState<Record<number, string>>({});
  const [sending, setSending] = useState(false);
  const [error, setError] = useState<string | null>(null);

  const go = async (skip: boolean) => {
    setSending(true);
    setError(null);
    const answer = skip
      ? "都行，你看着办，直接开工。"
      : questions.map((q, i) => `${q.q} → ${picked[i] ?? "都行"}`).join("\n");
    const r = await post("/api/dispatch", { prompt: answer, continueSessionId: props.session.id });
    if (!r.ok) setError(r.message ?? "没发出去，再试一次。");
    await props.onRefresh().catch(() => undefined);
    setSending(false);
  };

  return (
    <section aria-label="开工前想先问你" className="mt-4 rounded-[20px] p-5 wb-card ring-1 ring-accent/30">
      <p className="text-[0.867rem] font-semibold text-accent">开工前想先问你一句</p>
      <p className="t-caption mt-1 text-muted">点一下就行，不点就按它的理解做。</p>
      <div className="mt-4 space-y-4">
        {questions.map((q, i) => (
          <fieldset key={i}>
            <legend className="text-[0.933rem] font-medium text-ink">{q.q}</legend>
            <div className="mt-2 flex flex-wrap gap-2">
              {q.options.map((option) => {
                const on = picked[i] === option;
                return (
                  <button
                    aria-pressed={on}
                    className={`press rounded-full px-3.5 py-1.5 text-[0.867rem] ${
                      on ? "bg-accent text-accent-ink" : "bg-fill text-ink hover:bg-line"
                    }`}
                    key={option}
                    onClick={() =>
                      setPicked((cur) => {
                        const next = { ...cur };
                        if (on) delete next[i];
                        else next[i] = option;
                        return next;
                      })
                    }
                    type="button"
                  >
                    {option}
                  </button>
                );
              })}
            </div>
          </fieldset>
        ))}
      </div>
      <div className="mt-5 flex flex-wrap items-center gap-2">
        <button
          className="press rounded-xl bg-ink px-5 py-2.5 text-[0.933rem] font-semibold text-canvas disabled:opacity-50"
          disabled={sending}
          onClick={() => void go(false)}
          type="button"
        >
          {sending ? "正在开工…" : "就这样，开工"}
        </button>
        <button
          className="press rounded-xl px-3 py-2 text-[0.8rem] text-muted hover:bg-fill hover:text-ink disabled:opacity-50"
          disabled={sending}
          onClick={() => void go(true)}
          type="button"
        >
          都行，直接做
        </button>
      </div>
      {error ? <p className="mt-2 text-[0.8rem] text-danger">{error}</p> : null}
    </section>
  );
}

/** 写出来的东西排成一页文档：标题、段落、列表、引用各有样子。 */
function DocView(props: { readonly text: string; readonly className?: string }) {
  const blocks = useMemo(() => docBlocks(props.text), [props.text]);
  return (
    <div className={`wb-doc text-ink ${props.className ?? ""}`}>
      {blocks.map((b, i) => {
        if (b.kind === "heading") {
          const Tag = b.level === 1 ? "h2" : b.level === 2 ? "h3" : "h4";
          return (
            <Tag className="wb-doc-h" data-level={b.level} key={i}>
              <HumanText inline text={b.text} />
            </Tag>
          );
        }
        if (b.kind === "list") {
          const Tag = b.ordered ? "ol" : "ul";
          return (
            <Tag className={b.ordered ? "list-decimal" : "list-disc"} key={i}>
              {b.items.map((item, j) => (
                <li key={j}>
                  <HumanText inline text={item} />
                </li>
              ))}
            </Tag>
          );
        }
        if (b.kind === "quote") {
          return (
            <blockquote key={i}>
              <HumanText className="whitespace-pre-wrap" text={b.text} />
            </blockquote>
          );
        }
        if (b.kind === "rule") return <hr key={i} />;
        return <HumanText className="whitespace-pre-wrap" key={i} text={b.text} />;
      })}
    </div>
  );
}

/** 改好后的样子：网页放进不能跑脚本的小窗，图片直接摆出来。 */
function Preview(props: { readonly session: TaskSession; readonly files: ReadonlyArray<string> }) {
  const file = previewFile(props.files);
  if (!file) return null;
  const src = `/api/sessions/${encodeURIComponent(props.session.id)}/preview?path=${encodeURIComponent(file)}&v=${props.session.updatedAt}`;
  return (
    <figure className="mt-3 overflow-hidden rounded-xl border border-line bg-canvas">
      {previewOf(file)?.kind === "image" ? (
        <img alt="改好后的样子" className="max-h-80 w-full object-contain" src={src} />
      ) : (
        // 不在这里加 sandbox 属性：有的内嵌浏览器会把它整个画成白板。隔离靠服务器回的
        // Content-Security-Policy: sandbox（不能跑脚本、拿不到工作台的任何东西），效果一样。
        <iframe className="block h-80 w-full bg-white" src={src} title="改好后的样子" />
      )}
      <figcaption className="t-caption border-t border-line px-3 py-1.5 text-muted">改好后的样子</figcaption>
    </figure>
  );
}

/** 「存成文件」：把这份东西下载成一个 .md 文件（桌面端会问你放在哪）。 */
function exportDoc(title: string, text: string) {
  const url = URL.createObjectURL(new Blob([text], { type: "text/markdown;charset=utf-8" }));
  const a = document.createElement("a");
  a.href = url;
  a.download = exportName(title);
  a.click();
  window.setTimeout(() => URL.revokeObjectURL(url), 1000);
}

function ResultCard(props: {
  readonly session: TaskSession;
  readonly snapshot: Snapshot;
  readonly result: ReturnType<typeof resultOf>;
  readonly busy: string | null;
  readonly error: string | null;
  readonly onApprove: () => void;
  readonly onRevise: () => void;
  readonly onRollback: () => void;
  /** 刚拆开礼盒：成品弹出来。 */
  readonly reveal?: boolean;
  readonly memory: ReadonlyArray<MemoryNote>;
  readonly onMemory: (notes: MemoryNote[]) => void;
}) {
  const { session, result } = props;
  const [copied, setCopied] = useState(false);
  const waiting = session.status === "waiting_approval";
  const stuck = result.kind === "stuck";
  const copyable = (result.kind === "text" || result.kind === "answer") && result.text.trim().length > 0;

  const copy = () => {
    void navigator.clipboard.writeText(result.text).then(() => {
      setCopied(true);
      window.setTimeout(() => setCopied(false), 1600);
    });
  };

  let heading: ReactNode;
  if (stuck) heading = session.status === "paused" ? "卡住了，等你说怎么改" : session.status === "cancelled" ? "停下了" : "这次没做完";
  else if (waiting) heading = "做好了，等你收下";
  else if (session.status === "done" && result.kind === "answer") heading = null;
  else heading = "收下了";

  return (
    <section
      aria-label="结果"
      className={`mt-4 rounded-[20px] p-5 ${stuck ? "bg-warn/10" : waiting ? "wb-card ring-1 ring-ok/30" : "wb-card"} ${props.reveal ? "wb-reveal" : ""}`}
    >
      {heading ? (
        <p className={`flex items-center gap-1.5 text-[0.867rem] font-semibold ${stuck ? "text-warn" : waiting ? "text-ok" : "text-muted"}`}>
          {stuck ? null : <CheckIcon className="size-4" />}
          {heading}
        </p>
      ) : null}

      {result.text && (result.kind === "text" || result.kind === "answer") ? (
        <DocView className={heading ? "mt-3" : ""} text={result.text} />
      ) : result.text ? (
        <HumanText
          className={`${heading ? "mt-3" : ""} whitespace-pre-wrap text-ink ${result.kind === "stuck" ? "text-[0.867rem] leading-relaxed" : "text-[1rem] leading-[1.75]"}`}
          text={result.text}
        />
      ) : result.kind === "files" ? (
        <p className="mt-3 text-[1rem] text-ink">
          {`改好了 ${result.files.length} 个文件${waiting ? "，还在副本里，收下后才放进你的项目。" : "。"}`}
        </p>
      ) : null}
      {result.kind === "files" ? <Preview session={session} files={result.files} /> : null}
      {result.howTo ? (
        <p className="mt-3 rounded-xl bg-fill px-3.5 py-2.5 text-[0.867rem] text-ink">
          <span className="mr-1.5 font-semibold text-accent">试一下</span>
          {result.howTo}
        </p>
      ) : null}
      {result.kind === "files" && result.files.length > 0 ? (
        <DeliveryCard config={props.snapshot.config} session={session} />
      ) : null}

      {props.snapshot.config.rewardHints !== false ? (
        <Settle session={session} snapshot={props.snapshot} />
      ) : (
        <BillLine session={session} />
      )}

      <div className="mt-4 flex flex-wrap items-center gap-2">
        {waiting ? (
          <button
            className="press rounded-xl bg-ink px-5 py-2.5 text-[0.933rem] font-semibold text-canvas disabled:opacity-50"
            disabled={props.busy !== null}
            onClick={props.onApprove}
            type="button"
          >
            {props.busy === "approve" ? "正在收下…" : "收下"}
          </button>
        ) : null}
        {canRevise(session) ? (
          <button
            className={`press rounded-xl px-4 py-2.5 text-[0.867rem] font-medium ${
              waiting ? "border border-line text-ink hover:bg-fill" : "bg-ink text-canvas"
            }`}
            onClick={props.onRevise}
            type="button"
          >
            再改改
          </button>
        ) : null}
        {copyable ? (
          <button
            className="press inline-flex items-center gap-1.5 rounded-xl px-3 py-2 text-[0.8rem] text-muted hover:bg-fill hover:text-ink"
            onClick={copy}
            type="button"
          >
            {copied ? <CheckIcon className="size-3.5" /> : <CopyIcon className="size-3.5" />}
            {copied ? "已复制" : "复制"}
          </button>
        ) : null}
        {copyable && result.kind === "text" ? (
          <button
            className="press inline-flex items-center gap-1.5 rounded-xl px-3 py-2 text-[0.8rem] text-muted hover:bg-fill hover:text-ink"
            onClick={() => exportDoc(session.title, result.text)}
            type="button"
          >
            <DownloadIcon className="size-3.5" />
            存成文件
          </button>
        ) : null}
        {session.status === "done" && session.mergeInfo && !session.rolledBack ? (
          <button
            className="press ml-auto inline-flex items-center gap-1 rounded-xl px-3 py-2 text-[0.8rem] text-muted hover:bg-fill hover:text-ink disabled:opacity-50"
            disabled={props.busy !== null}
            onClick={props.onRollback}
            type="button"
          >
            <RotateCcwIcon className="size-3.5" />
            {props.busy === "rollback" ? "正在撤销…" : "撤销这次收下"}
          </button>
        ) : null}
      </div>
      {props.error ? <p className="mt-2 text-[0.8rem] text-danger">{props.error}</p> : null}
      {session.status === "done" ? <LearnedLine notes={props.memory} onChanged={props.onMemory} sessionId={session.id} /> : null}
    </section>
  );
}

/**
 * 底下的输入框：跟着任务走。
 * 没选任务 → 派新活；等你收下或卡住 → 再改改；答完了 / 停了 → 接着说；在干活 → 灰着。
 */
function Composer(props: {
  readonly session: TaskSession | null;
  readonly inputRef: React.RefObject<HTMLTextAreaElement | null>;
  readonly onSelect: (id: string | null) => void;
  readonly onRefresh: () => Promise<void>;
  readonly onPhone: boolean;
  readonly seed?: { readonly text: string; readonly at: number } | null;
  /** 新派的活放进哪个工作区。 */
  readonly workspace: Workspace;
}) {
  const { session } = props;
  const [text, setText] = useState("");
  useEffect(() => {
    if (!props.seed) return;
    setText(props.seed.text);
    props.inputRef.current?.focus();
  }, [props.seed]);
  const [sending, setSending] = useState(false);
  const [error, setError] = useState<string | null>(null);
  // 输入框跟着字长高（最多 160px，再多就在框里滚），长一点的话也能看全。
  useEffect(() => {
    const el = props.inputRef.current;
    if (!el) return;
    el.style.height = "auto";
    el.style.height = `${Math.min(el.scrollHeight, 160)}px`;
  }, [text, props.inputRef]);
  // 提示词增强：AI 改写好的那句先摆在输入框上面，你点「用这句」才换进去。
  const [enhancing, setEnhancing] = useState(false);
  const [suggestion, setSuggestion] = useState<{ readonly text: string; readonly by: string } | null>(null);
  useEffect(() => {
    setError(null);
    setSuggestion(null);
  }, [session?.id]);

  const mode: "new" | "revise" | "continue" | "busy" = !session
    ? "new"
    : session.status === "running"
      ? "busy"
      : canRevise(session)
        ? "revise"
        : canContinue(session)
          ? "continue"
          : "new";
  // 窄屏（手机）一行放不下长提示，会被切成半行，换短的。
  const narrow = useNarrow();
  const placeholder = {
    new:
      props.workspace.id === SCRATCH_ID
        ? narrow
          ? "随手问一句"
          : "随手问一句，比如：副本是什么意思？"
        : narrow
          ? "说一句话，交给它们"
          : "说一句话，比如：写一段介绍我们产品的文案",
    revise: narrow ? "哪里要改？说一句" : "哪里要改？说一句，它们在这一版上接着改",
    continue: session && waitingAnswer(session) ? "也可以直接打字说清楚要什么" : "接着说…",
    busy: "它们在干活，可以先忙别的",
  }[mode];

  const enhance = async () => {
    const value = text.trim();
    if (!value || enhancing || mode === "busy") return;
    setEnhancing(true);
    setError(null);
    setSuggestion(null);
    try {
      const res = await fetch("/api/enhance", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ text: value, mode, ...(session ? { sessionId: session.id } : {}) }),
      });
      const data = (await res.json().catch(() => ({}))) as { ok?: boolean; text?: string; by?: string; message?: string };
      if (res.ok && data.text) setSuggestion({ text: data.text, by: data.by ?? "AI" });
      else setError(data.message ?? "这次没改写出来，再点一次试试。");
    } catch {
      setError("连不上工作台，稍后再试。");
    }
    setEnhancing(false);
  };

  const send = async () => {
    const value = text.trim();
    if (!value || sending || mode === "busy") return;
    setSending(true);
    setError(null);
    const r =
      mode === "revise" && session
        ? await post(`/api/sessions/${session.id}/revise`, { notes: [{ note: value }] })
        : await post("/api/dispatch", {
            prompt: value,
            ...(mode === "continue" && session ? { continueSessionId: session.id } : { workspaceId: props.workspace.id }),
          });
    if (!r.ok) setError(r.message ?? "没发出去，再试一次。");
    else {
      setText("");
      setSuggestion(null);
      if (r.session) props.onSelect(r.session.id);
      await props.onRefresh().catch(() => undefined);
    }
    setSending(false);
  };

  return (
    <div className="shrink-0 px-4 pt-2 pb-[max(14px,env(safe-area-inset-bottom))]">
      <div className="mx-auto w-full max-w-[720px]">
        {suggestion ? (
          <div aria-live="polite" className="wb-suggest wb-card mb-2 px-4 py-3">
            <p className="t-caption flex items-center gap-1 text-muted">
              <SparklesIcon className="size-3.5 text-accent" />
              {`帮你说清楚了 · ${suggestion.by} 改写，还没发出去`}
            </p>
            <p className="mt-1.5 text-[0.933rem] leading-relaxed whitespace-pre-wrap text-ink">{suggestion.text}</p>
            <div className="mt-2.5 flex gap-2">
              <button
                className="press rounded-full bg-accent px-3.5 py-1.5 text-[0.833rem] font-medium text-accent-ink"
                onClick={() => {
                  setText(suggestion.text);
                  setSuggestion(null);
                  props.inputRef.current?.focus();
                }}
                type="button"
              >
                用这句
              </button>
              <button
                className="press rounded-full px-3 py-1.5 text-[0.833rem] text-muted hover:bg-fill hover:text-ink"
                onClick={() => setSuggestion(null)}
                type="button"
              >
                还用我原来的
              </button>
            </div>
          </div>
        ) : null}
        <div className={`wb-composer flex items-end gap-2 px-3 py-2 ${mode === "busy" ? "opacity-70" : ""}`}>
          <textarea
            aria-label="给工作台的话"
            className="max-h-40 min-h-[44px] flex-1 resize-none bg-transparent py-2 text-[1rem] leading-relaxed text-ink outline-none placeholder:text-muted"
            disabled={mode === "busy"}
            onChange={(e) => setText(e.target.value)}
            onKeyDown={(e) => {
              if (e.key === "Enter" && !e.shiftKey && !e.nativeEvent.isComposing && !props.onPhone) {
                e.preventDefault();
                void send();
              }
            }}
            placeholder={placeholder}
            ref={props.inputRef}
            rows={1}
            value={text}
          />
          {mode !== "busy" ? (
            <button
              aria-label="帮我说清楚"
              className="press mb-1 grid size-9 shrink-0 place-items-center rounded-full text-muted hover:bg-fill hover:text-accent disabled:opacity-35 disabled:hover:bg-transparent disabled:hover:text-muted"
              disabled={!text.trim() || enhancing || sending}
              onClick={() => void enhance()}
              title="帮我说清楚：让 AI 把这句话写完整，先给你看，不会直接发出去"
              type="button"
            >
              {enhancing ? <LoaderCircleIcon className="wb-spin size-[18px]" /> : <SparklesIcon className="size-[18px]" />}
            </button>
          ) : null}
          {mode !== "busy" ? <VoiceInput onResult={setText} value={text} /> : null}
          <button
            aria-label={mode === "revise" ? "发给它们接着改" : "开始"}
            className="press mb-1 grid size-9 shrink-0 place-items-center rounded-full bg-accent text-accent-ink disabled:opacity-35"
            disabled={!text.trim() || sending || mode === "busy"}
            onClick={() => void send()}
            type="button"
          >
            <ArrowUpIcon className="size-[18px]" strokeWidth={2.4} />
          </button>
        </div>
        {error ? <p className="mt-1.5 px-2 text-[0.8rem] text-danger">{error}</p> : null}
      </div>
    </div>
  );
}

/** 屏幕窄到放不下侧边栏（手机、窄窗口）。 */
function useNarrow(): boolean {
  const query = "(max-width: 640px)";
  const [narrow, setNarrow] = useState(() => window.matchMedia?.(query).matches ?? false);
  useEffect(() => {
    const mq = window.matchMedia?.(query);
    if (!mq) return;
    const update = () => setNarrow(mq.matches);
    mq.addEventListener("change", update);
    return () => mq.removeEventListener("change", update);
  }, []);
  return narrow;
}
