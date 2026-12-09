/**
 * 左边的任务列表：每条右边一个「…」，能改名、归档、删除。归档的收在最下面，点开才看。
 * 鼠标放上去才出「…」；手机上没有悬停，选中的那条一直有。
 */
import { AlarmClockIcon, ArchiveIcon, ArchiveRestoreIcon, ChevronDownIcon, ChevronLeftIcon, ClockIcon, EllipsisIcon, FolderInputIcon, PencilIcon, PinIcon, PinOffIcon, Trash2Icon } from "lucide-react";
import { useEffect, useRef, useState } from "react";

import { sessionBadge, type BadgeTone } from "../shared/relay-view";
import { canTidy, deleteWarning } from "../shared/session-admin";
import type { TaskSession } from "../shared/types";
import { SCRATCH_ID, workspaceOf, type Workspace } from "../shared/workspaces";
import { ScheduleForm } from "./Routines";
import { WorkspaceDot } from "./Workspaces";

const TONE: Record<BadgeTone, string> = {
  accent: "text-accent",
  ok: "text-ok",
  warn: "text-warn",
  danger: "text-danger",
  muted: "text-muted",
};

async function call(method: "POST" | "DELETE", path: string, body?: unknown): Promise<{ ok: boolean; message?: string }> {
  try {
    const res = await fetch(path, {
      method,
      ...(body === undefined ? {} : { headers: { "Content-Type": "application/json" }, body: JSON.stringify(body) }),
    });
    const data = (await res.json().catch(() => ({}))) as { ok?: boolean; message?: string };
    return { ...data, ok: res.ok && data.ok !== false };
  } catch {
    return { ok: false, message: "连不上工作台，稍后再试。" };
  }
}

interface RowActions {
  readonly activeId: string | null;
  readonly onSelect: (id: string | null) => void;
  readonly onRefresh: () => Promise<void>;
  /** 工作区清单：菜单里能「挪到…」别的工作区。 */
  readonly workspaces?: ReadonlyArray<Workspace>;
  /** 搜索结果里，不在这个工作区的那几条前面带个色点。 */
  readonly currentWorkspace?: string;
  /** 能不能「定时再做」（手机上不行）。 */
  readonly canSchedule?: boolean;
}

export function TaskGroup(props: RowActions & { readonly label: string; readonly sessions: ReadonlyArray<TaskSession> }) {
  if (props.sessions.length === 0) return null;
  return (
    <section className="mt-2">
      <h2 className="t-caption px-2 pt-1 pb-1 font-medium text-muted">{props.label}</h2>
      <ul className="space-y-0.5">
        {props.sessions.map((s) => (
          <TaskRow key={s.id} session={s} {...props} />
        ))}
      </ul>
    </section>
  );
}

/** 归档：默认收着，只露一行「归档 · N」。 */
export function ArchivedGroup(props: RowActions & { readonly sessions: ReadonlyArray<TaskSession> }) {
  const holdsActive = props.sessions.some((s) => s.id === props.activeId);
  const [open, setOpen] = useState(holdsActive);
  useEffect(() => {
    if (holdsActive) setOpen(true);
  }, [holdsActive]);
  if (props.sessions.length === 0) return null;
  return (
    <section className="mt-3">
      <button
        aria-expanded={open}
        className="press t-caption flex w-full items-center gap-1 rounded-lg px-2 py-1 font-medium text-muted hover:text-ink"
        onClick={() => setOpen((v) => !v)}
        type="button"
      >
        <ChevronDownIcon className={`size-3.5 transition-transform duration-200 ${open ? "" : "-rotate-90"}`} />
        {`归档 · ${props.sessions.length}`}
      </button>
      {open ? (
        <ul className="mt-0.5 space-y-0.5">
          {props.sessions.map((s) => (
            <TaskRow key={s.id} session={s} {...props} />
          ))}
        </ul>
      ) : null}
    </section>
  );
}

function TaskRow(props: RowActions & { readonly session: TaskSession }) {
  const s = props.session;
  const on = s.id === props.activeId;
  const badge = sessionBadge(s);
  const [menu, setMenu] = useState<"closed" | "open" | "confirm-delete" | "move" | "schedule">("closed");
  const [renaming, setRenaming] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const wrap = useRef<HTMLLIElement>(null);

  // 点别处或按 Esc 收起菜单。
  useEffect(() => {
    if (menu === "closed") return;
    const onDown = (e: PointerEvent) => {
      if (!wrap.current?.contains(e.target as Node)) setMenu("closed");
    };
    const onKey = (e: KeyboardEvent) => {
      if (e.key === "Escape") setMenu("closed");
    };
    window.addEventListener("pointerdown", onDown);
    window.addEventListener("keydown", onKey);
    return () => {
      window.removeEventListener("pointerdown", onDown);
      window.removeEventListener("keydown", onKey);
    };
  }, [menu]);

  const act = async (method: "POST" | "DELETE", path: string, body?: unknown) => {
    setError(null);
    const r = await call(method, path, body);
    if (!r.ok) setError(r.message ?? "没成功，再试一次。");
    await props.onRefresh().catch(() => undefined);
    return r.ok;
  };

  const archive = async (archived: boolean) => {
    setMenu("closed");
    const ok = await act("POST", `/api/sessions/${encodeURIComponent(s.id)}/archive`, { archived });
    // 归档了正看着的那条：回首页，免得你还盯着一条「不见了」的任务。
    if (ok && archived && on) props.onSelect(null);
  };

  const remove = async () => {
    setMenu("closed");
    const ok = await act("DELETE", `/api/sessions/${encodeURIComponent(s.id)}`);
    if (ok && on) props.onSelect(null);
  };

  const pin = async (pinned: boolean) => {
    setMenu("closed");
    await act("POST", `/api/sessions/${encodeURIComponent(s.id)}/pin`, { pinned });
  };

  const move = async (workspaceId: string) => {
    setMenu("closed");
    await act("POST", `/api/sessions/${encodeURIComponent(s.id)}/move`, { workspaceId });
  };

  const known = props.workspaces ?? [];
  const home = known.length > 0 ? workspaceOf(s, known) : null;
  const elsewhere = props.currentWorkspace && home && home !== props.currentWorkspace ? known.find((w) => w.id === home) : undefined;
  const moveTargets = known.filter((w) => w.id !== home);

  const tidy = canTidy(s);
  const schedulable = Boolean(props.canSchedule) && s.status !== "running" && s.steps.some((x) => x.kind === "user");
  const showDots = on || menu !== "closed";

  return (
    <li className="group relative" ref={wrap}>
      {renaming ? (
        <RenameField
          initial={s.title}
          onDone={async (title) => {
            setRenaming(false);
            if (title && title !== s.title) await act("POST", `/api/sessions/${encodeURIComponent(s.id)}/rename`, { title });
          }}
        />
      ) : (
        <button
          aria-current={on ? "page" : undefined}
          className={`press flex w-full items-center gap-2 rounded-lg py-1.5 pr-9 pl-2 text-left ${
            on ? "bg-fill text-ink" : "text-ink hover:bg-fill/70"
          }`}
          onClick={() => props.onSelect(s.id)}
          onDoubleClick={() => setRenaming(true)}
          type="button"
        >
          {elsewhere ? (
            elsewhere.id === SCRATCH_ID ? (
              <span aria-label={`在「${elsewhere.name}」`} className="inline-block size-2 shrink-0 rounded-full border border-muted" />
            ) : (
              <span aria-label={`在「${elsewhere.name}」`} className="inline-flex">
                <WorkspaceDot color={elsewhere.color} />
              </span>
            )
          ) : null}
          {s.routineId ? <ClockIcon aria-label="定时做的" className="size-3.5 shrink-0 text-muted" /> : null}
          <span className="min-w-0 flex-1 truncate text-[0.867rem]">{s.title}</span>
          <span
            className={`t-caption shrink-0 ${TONE[badge.tone]} ${showDots ? "invisible" : "group-hover:invisible group-focus-within:invisible"}`}
          >
            {badge.text}
          </span>
        </button>
      )}
      {renaming ? null : (
        <button
          aria-expanded={menu !== "closed"}
          aria-haspopup="menu"
          aria-label={`「${s.title}」的更多操作`}
          className={`press absolute top-1/2 right-1 size-7 -translate-y-1/2 place-items-center rounded-md text-muted hover:bg-fill hover:text-ink ${
            showDots ? "grid" : "hidden group-hover:grid group-focus-within:grid"
          }`}
          onClick={() => setMenu((m) => (m === "closed" ? "open" : "closed"))}
          type="button"
        >
          <EllipsisIcon className="size-4" />
        </button>
      )}
      {menu !== "closed" ? (
        <div className={`wb-menu absolute top-full right-1 z-20 mt-1 rounded-xl p-1 ${menu === "schedule" ? "w-60" : "w-48"}`} role="menu">
          {menu === "open" ? (
            <>
              <MenuItem
                icon={<PencilIcon className="size-4" />}
                label="改个名字"
                onClick={() => {
                  setMenu("closed");
                  setRenaming(true);
                }}
              />
              {s.pinned ? (
                <MenuItem icon={<PinOffIcon className="size-4" />} label="取消置顶" onClick={() => void pin(false)} />
              ) : (
                <MenuItem icon={<PinIcon className="size-4" />} label="置顶" onClick={() => void pin(true)} />
              )}
              {schedulable ? (
                <MenuItem icon={<AlarmClockIcon className="size-4" />} label="定时再做…" onClick={() => setMenu("schedule")} />
              ) : null}
              {moveTargets.length > 0 ? (
                <MenuItem icon={<FolderInputIcon className="size-4" />} label="挪到…" onClick={() => setMenu("move")} />
              ) : null}
              {s.archived ? (
                <MenuItem icon={<ArchiveRestoreIcon className="size-4" />} label="放回列表" onClick={() => void archive(false)} />
              ) : (
                <MenuItem
                  disabled={!tidy}
                  icon={<ArchiveIcon className="size-4" />}
                  label={tidy ? "归档" : "在干活，先停下再归档"}
                  onClick={() => void archive(true)}
                />
              )}
              <MenuItem
                danger
                disabled={!tidy}
                icon={<Trash2Icon className="size-4" />}
                label={tidy ? "删除…" : "在干活，先停下再删"}
                onClick={() => setMenu("confirm-delete")}
              />
            </>
          ) : menu === "schedule" ? (
            <ScheduleForm
              onCancel={() => setMenu("open")}
              onSubmit={async (schedule) => {
                if (await act("POST", "/api/routines", { sessionId: s.id, schedule })) setMenu("closed");
              }}
              submitLabel="定好了"
            />
          ) : menu === "move" ? (
            <>
              <MenuItem icon={<ChevronLeftIcon className="size-4" />} label="挪到哪个工作区" onClick={() => setMenu("open")} />
              <div className="mx-2 my-1 h-px bg-line" />
              {moveTargets.map((w) => (
                <MenuItem
                  icon={
                    w.id === SCRATCH_ID ? (
                      <span className="grid size-4 place-items-center">
                        <span className="inline-block size-2 rounded-full border border-muted" />
                      </span>
                    ) : (
                      <span className="grid size-4 place-items-center">
                        <WorkspaceDot color={w.color} />
                      </span>
                    )
                  }
                  key={w.id}
                  label={w.name}
                  onClick={() => void move(w.id)}
                />
              ))}
            </>
          ) : (
            <div className="p-2">
              <p className="text-[0.8rem] leading-snug text-ink">{`删掉「${s.title}」？`}</p>
              <p className="t-caption mt-1 text-muted">{deleteWarning(s)}</p>
              <div className="mt-2.5 flex gap-1.5">
                <button
                  className="press flex-1 rounded-lg bg-danger/15 px-2 py-1.5 text-[0.8rem] font-semibold text-danger"
                  onClick={() => void remove()}
                  type="button"
                >
                  删除
                </button>
                <button
                  className="press flex-1 rounded-lg bg-fill px-2 py-1.5 text-[0.8rem] text-ink"
                  onClick={() => setMenu("closed")}
                  type="button"
                >
                  算了
                </button>
              </div>
            </div>
          )}
        </div>
      ) : null}
      {error ? <p className="t-caption px-2 pb-1 text-danger">{error}</p> : null}
    </li>
  );
}

function MenuItem(props: {
  readonly icon: React.ReactNode;
  readonly label: string;
  readonly onClick: () => void;
  readonly danger?: boolean;
  readonly disabled?: boolean;
}) {
  return (
    <button
      className={`press flex w-full items-center gap-2 rounded-lg px-2 py-1.5 text-left text-[0.833rem] hover:bg-fill disabled:pointer-events-none disabled:opacity-45 ${
        props.danger ? "text-danger" : "text-ink"
      }`}
      disabled={props.disabled}
      onClick={props.onClick}
      role="menuitem"
      type="button"
    >
      {props.icon}
      {props.label}
    </button>
  );
}

/** 原地改名：回车或点别处保存，Esc 不改。 */
function RenameField(props: { readonly initial: string; readonly onDone: (title: string | null) => void }) {
  const [value, setValue] = useState(props.initial);
  const ref = useRef<HTMLInputElement>(null);
  const done = useRef(false);
  useEffect(() => {
    ref.current?.focus();
    ref.current?.select();
  }, []);
  const finish = (title: string | null) => {
    if (done.current) return;
    done.current = true;
    props.onDone(title);
  };
  return (
    <input
      aria-label="任务的名字"
      className="w-full rounded-lg bg-fill px-2 py-1.5 text-[0.867rem] text-ink outline-none ring-2 ring-accent/50"
      maxLength={40}
      onBlur={() => finish(value.trim() || null)}
      onChange={(e) => setValue(e.target.value)}
      onKeyDown={(e) => {
        if (e.nativeEvent.isComposing) return;
        if (e.key === "Enter") finish(value.trim() || null);
        if (e.key === "Escape") finish(null);
      }}
      ref={ref}
      value={value}
    />
  );
}
