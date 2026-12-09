/**
 * 定时任务的界面：任务「…」里的「定时再做…」用的时间选择，和左边列表里的「定时」一堆。
 * 平时不占地方：没有定时任务就什么都不显示。
 */
import { ClockIcon, PauseIcon, PlayIcon, Trash2Icon, ZapIcon } from "lucide-react";
import { useEffect, useRef, useState } from "react";

import {
  missedSlot,
  nextRunLabel,
  slotLabel,
  REPEAT_LABEL,
  scheduleLabel,
  WEEKDAY_LABEL,
  type Routine,
  type RoutineRepeat,
  type RoutineSchedule,
} from "../shared/routines";

export async function routineCall(
  method: "POST" | "DELETE",
  path: string,
  body?: unknown,
): Promise<{ ok: boolean; message?: string; sessionId?: string }> {
  try {
    const res = await fetch(path, {
      method,
      ...(body === undefined ? {} : { headers: { "Content-Type": "application/json" }, body: JSON.stringify(body) }),
    });
    const data = (await res.json().catch(() => ({}))) as { ok?: boolean; message?: string; sessionId?: string };
    return { ...data, ok: res.ok && data.ok !== false };
  } catch {
    return { ok: false, message: "连不上工作台，稍后再试。" };
  }
}

/** 选时间：每天 / 工作日 / 每周几，几点。 */
export function ScheduleForm(props: {
  readonly initial?: RoutineSchedule;
  readonly submitLabel: string;
  readonly onSubmit: (schedule: RoutineSchedule) => Promise<void> | void;
  readonly onCancel: () => void;
}) {
  const [repeat, setRepeat] = useState<RoutineRepeat>(props.initial?.repeat ?? "weekday");
  const [time, setTime] = useState(props.initial?.time ?? "09:00");
  const [weekday, setWeekday] = useState(props.initial?.weekday ?? 1);
  const [busy, setBusy] = useState(false);
  const schedule: RoutineSchedule = repeat === "week" ? { repeat, time, weekday } : { repeat, time };
  const valid = /^([01]\d|2[0-3]):[0-5]\d$/.test(time);

  return (
    <div className="p-2">
      <div className="flex gap-1 rounded-lg bg-fill p-0.5" role="radiogroup" aria-label="多久做一次">
        {(Object.keys(REPEAT_LABEL) as RoutineRepeat[]).map((r) => (
          <button
            aria-checked={repeat === r}
            className={`press flex-1 rounded-md px-1.5 py-1 text-[0.8rem] ${repeat === r ? "bg-elevated font-semibold text-ink shadow-sm" : "text-muted"}`}
            key={r}
            onClick={() => setRepeat(r)}
            role="radio"
            type="button"
          >
            {REPEAT_LABEL[r]}
          </button>
        ))}
      </div>
      {repeat === "week" ? (
        <div className="mt-1.5 flex justify-between" role="radiogroup" aria-label="周几">
          {WEEKDAY_LABEL.map((d, i) => (
            <button
              aria-checked={weekday === i}
              aria-label={`周${d}`}
              className={`press grid size-6 place-items-center rounded-full text-[0.733rem] ${weekday === i ? "bg-accent text-accent-ink" : "text-muted hover:bg-fill"}`}
              key={d}
              onClick={() => setWeekday(i)}
              role="radio"
              type="button"
            >
              {d}
            </button>
          ))}
        </div>
      ) : null}
      <label className="mt-2 flex items-center justify-between gap-2 text-[0.8rem] text-ink">
        几点
        <input
          className="wb-field rounded-md px-2 py-1 text-[0.8rem] text-ink"
          onChange={(e) => setTime(e.target.value)}
          type="time"
          value={time}
        />
      </label>
      <p className="t-caption mt-2 leading-snug text-muted">
        到点用 DeepSeek 接口再做一遍，只写出来不改文件，放进「等你看」。工作台开着才会做，错过了当天打开补一次。
      </p>
      <div className="mt-2.5 flex gap-1.5">
        <button
          className="press flex-1 rounded-lg bg-accent px-2 py-1.5 text-[0.8rem] font-semibold text-accent-ink disabled:opacity-45"
          disabled={!valid || busy}
          onClick={async () => {
            setBusy(true);
            await props.onSubmit(schedule);
            setBusy(false);
          }}
          type="button"
        >
          {props.submitLabel}
        </button>
        <button className="press flex-1 rounded-lg bg-fill px-2 py-1.5 text-[0.8rem] text-ink" onClick={props.onCancel} type="button">
          算了
        </button>
      </div>
    </div>
  );
}

/** 左边列表里的「定时」：每条写什么时候做，点开能现在做一次、暂停、改时间、删掉。 */
export function RoutineGroup(props: {
  readonly routines: ReadonlyArray<Routine>;
  readonly canEdit: boolean;
  readonly onRefresh: () => Promise<void>;
  readonly onSelect: (id: string | null) => void;
}) {
  if (props.routines.length === 0) return null;
  return (
    <section className="mt-2">
      <h2 className="t-caption px-2 pt-1 pb-1 font-medium text-muted">定时</h2>
      <ul className="space-y-0.5">
        {props.routines.map((r) => (
          <RoutineRow key={r.id} routine={r} {...props} />
        ))}
      </ul>
    </section>
  );
}

function RoutineRow(props: {
  readonly routine: Routine;
  readonly canEdit: boolean;
  readonly onRefresh: () => Promise<void>;
  readonly onSelect: (id: string | null) => void;
}) {
  const r = props.routine;
  const [menu, setMenu] = useState<"closed" | "open" | "edit" | "confirm-delete">("closed");
  const [error, setError] = useState<string | null>(null);
  const wrap = useRef<HTMLLIElement>(null);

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
    const res = await routineCall(method, path, body);
    if (!res.ok) setError(res.message ?? "没成功，再试一次。");
    await props.onRefresh().catch(() => undefined);
    return res;
  };
  const base = `/api/routines/${encodeURIComponent(r.id)}`;
  const when = r.enabled ? scheduleLabel(r.schedule) : "暂停了";
  const next = r.enabled ? nextRunLabel(r.schedule, Date.now()) : "";
  const missed = missedSlot(r, Date.now());

  return (
    <li className="relative" ref={wrap}>
      <button
        aria-expanded={menu !== "closed"}
        aria-haspopup="menu"
        className="press flex w-full items-center gap-2 rounded-lg py-1.5 pr-2 pl-2 text-left text-ink hover:bg-fill/70"
        onClick={() => setMenu((m) => (m === "closed" ? "open" : "closed"))}
        type="button"
      >
        <ClockIcon aria-hidden="true" className={`size-3.5 shrink-0 ${r.enabled ? "text-accent" : "text-muted"}`} />
        <span className={`min-w-0 flex-1 truncate text-[0.867rem] ${r.enabled ? "" : "text-muted"}`}>{r.title}</span>
        {missed ? (
          <span className="t-caption shrink-0 text-warn">{`${slotLabel(missed, Date.now())} 没做`}</span>
        ) : (
          <span className="t-caption shrink-0 text-muted">{when}</span>
        )}
      </button>
      {menu !== "closed" ? (
        <div className="wb-menu absolute top-full right-1 z-20 mt-1 w-56 rounded-xl p-1" role="menu">
          {menu === "open" ? (
            <>
              <p className="t-caption px-2 pt-1.5 pb-1 leading-snug text-muted">
                {missed
                  ? `${slotLabel(missed, Date.now())} 那次电脑没开，没做。点「现在做一次」补上。`
                  : r.enabled
                    ? `下一次：${next}`
                    : "暂停了，到点不会做"}
              </p>
              {r.lastSessionId ? (
                <Item
                  icon={<ClockIcon className="size-4" />}
                  label="看上一次做的"
                  onClick={() => {
                    setMenu("closed");
                    props.onSelect(r.lastSessionId!);
                  }}
                />
              ) : null}
              {props.canEdit ? (
                <>
                  <Item
                    icon={<ZapIcon className="size-4" />}
                    label="现在做一次"
                    onClick={async () => {
                      setMenu("closed");
                      const res = await act("POST", `${base}/run`);
                      if (res.ok && res.sessionId) props.onSelect(res.sessionId);
                    }}
                  />
                  <Item icon={<ClockIcon className="size-4" />} label="改时间…" onClick={() => setMenu("edit")} />
                  <Item
                    icon={r.enabled ? <PauseIcon className="size-4" /> : <PlayIcon className="size-4" />}
                    label={r.enabled ? "暂停" : "接着定时做"}
                    onClick={() => {
                      setMenu("closed");
                      void act("POST", base, { enabled: !r.enabled });
                    }}
                  />
                  <Item danger icon={<Trash2Icon className="size-4" />} label="不再定时做…" onClick={() => setMenu("confirm-delete")} />
                </>
              ) : null}
            </>
          ) : menu === "edit" ? (
            <ScheduleForm
              initial={r.schedule}
              onCancel={() => setMenu("open")}
              onSubmit={async (schedule) => {
                const res = await act("POST", base, { schedule, enabled: true });
                if (res.ok) setMenu("closed");
              }}
              submitLabel="改好了"
            />
          ) : (
            <div className="p-2">
              <p className="text-[0.8rem] leading-snug text-ink">{`不再定时做「${r.title}」？`}</p>
              <p className="t-caption mt-1 text-muted">以前做出来的都还在。</p>
              <div className="mt-2.5 flex gap-1.5">
                <button
                  className="press flex-1 rounded-lg bg-danger/15 px-2 py-1.5 text-[0.8rem] font-semibold text-danger"
                  onClick={() => {
                    setMenu("closed");
                    void act("DELETE", base);
                  }}
                  type="button"
                >
                  不做了
                </button>
                <button className="press flex-1 rounded-lg bg-fill px-2 py-1.5 text-[0.8rem] text-ink" onClick={() => setMenu("closed")} type="button">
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

function Item(props: {
  readonly icon: React.ReactNode;
  readonly label: string;
  readonly onClick: () => void;
  readonly danger?: boolean;
}) {
  return (
    <button
      className={`press flex w-full items-center gap-2 rounded-lg px-2 py-1.5 text-left text-[0.833rem] hover:bg-fill ${props.danger ? "text-danger" : "text-ink"}`}
      onClick={props.onClick}
      role="menuitem"
      type="button"
    >
      {props.icon}
      {props.label}
    </button>
  );
}
