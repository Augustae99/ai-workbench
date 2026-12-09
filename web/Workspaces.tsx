/**
 * 左边最上面一排工作区：点一下切过去；再点一下选中的那格（或「＋」）改名字、颜色、文件夹。
 * 「临时」是自带的一格，放随手问的活：不改文件，7 天后自己收进归档。
 */
import { CheckIcon, FolderIcon, PlusIcon, Trash2Icon } from "lucide-react";
import { useCallback, useEffect, useRef, useState } from "react";

import {
  MAIN_DEFAULT,
  MAIN_ID,
  SCRATCH,
  SCRATCH_ID,
  WORKSPACE_COLORS,
  nextColor,
  type Workspace,
  type WorkspaceColor,
} from "../shared/workspaces";

/** 色点用的颜色：只当小圆点，不拿来写字。 */
export const WS_COLOR: Record<WorkspaceColor, string> = {
  blue: "#5b8def",
  amber: "#e0a030",
  green: "#3fb67a",
  pink: "#e36fa5",
  purple: "#9b7bea",
  teal: "#3bb3b8",
};
const COLOR_NAME: Record<WorkspaceColor, string> = {
  blue: "蓝",
  amber: "橙",
  green: "绿",
  pink: "粉",
  purple: "紫",
  teal: "青",
};

const STORE_KEY = "wb.workspace";

function folderName(path: string): string {
  return path.replace(/\/+$/, "").split("/").pop() || path;
}

/** 工作区清单 + 你现在切在哪个（记在这台设备上）。 */
export function useWorkspaces() {
  const [list, setList] = useState<Workspace[]>([MAIN_DEFAULT, SCRATCH]);
  const [current, setCurrentRaw] = useState<string>(() => {
    try {
      return localStorage.getItem(STORE_KEY) || MAIN_ID;
    } catch {
      return MAIN_ID;
    }
  });
  const reload = useCallback(async () => {
    try {
      const res = await fetch("/api/workspaces");
      const data = (await res.json()) as { workspaces?: Workspace[] };
      if (Array.isArray(data.workspaces)) setList(data.workspaces);
    } catch {
      // 连不上就先用自带的两格。
    }
  }, []);
  useEffect(() => {
    void reload();
  }, [reload]);
  const setCurrent = useCallback((id: string) => {
    setCurrentRaw(id);
    try {
      localStorage.setItem(STORE_KEY, id);
    } catch {
      // 记不住也没关系。
    }
  }, []);
  // 切着的那个被删了：回到「工作」。
  const resolved = list.some((w) => w.id === current) ? current : MAIN_ID;
  return { list, current: resolved, setCurrent, setList, reload };
}

export function WorkspaceDot(props: { readonly color: WorkspaceColor; readonly className?: string }) {
  return (
    <span
      aria-hidden="true"
      className={`inline-block size-2 shrink-0 rounded-full ${props.className ?? ""}`}
      style={{ background: WS_COLOR[props.color] }}
    />
  );
}

export function WorkspaceBar(props: {
  readonly list: ReadonlyArray<Workspace>;
  readonly current: string;
  readonly waiting: Readonly<Record<string, number>>;
  readonly onSwitch: (id: string) => void;
  readonly onChanged: (list: Workspace[], select?: string) => void;
  /** 手机上只能切，不能建和改。 */
  readonly canEdit: boolean;
  readonly counts: Readonly<Record<string, number>>;
}) {
  const [editing, setEditing] = useState<string | "new" | null>(null);
  const wrap = useRef<HTMLDivElement>(null);

  useEffect(() => {
    if (!editing) return;
    const onDown = (e: PointerEvent) => {
      if (!wrap.current?.contains(e.target as Node)) setEditing(null);
    };
    const onKey = (e: KeyboardEvent) => {
      if (e.key === "Escape") setEditing(null);
    };
    window.addEventListener("pointerdown", onDown);
    window.addEventListener("keydown", onKey);
    return () => {
      window.removeEventListener("pointerdown", onDown);
      window.removeEventListener("keydown", onKey);
    };
  }, [editing]);

  const target = editing && editing !== "new" ? props.list.find((w) => w.id === editing) : undefined;

  return (
    <div className="relative px-2 pb-2" ref={wrap}>
      <div aria-label="工作区" className="flex flex-wrap gap-1" role="tablist">
        {props.list.map((w) => {
          const on = w.id === props.current;
          const waiting = !on && (props.waiting[w.id] ?? 0) > 0;
          return (
            <button
              aria-selected={on}
              className={`press relative inline-flex h-7 max-w-[9.5rem] items-center gap-1.5 rounded-full px-2.5 text-[0.8rem] ${
                on ? "wb-ws-on font-medium text-ink" : "text-muted hover:bg-fill hover:text-ink"
              }`}
              key={w.id}
              onClick={() => {
                if (on && props.canEdit && w.id !== SCRATCH_ID) setEditing((e) => (e === w.id ? null : w.id));
                else {
                  setEditing(null);
                  props.onSwitch(w.id);
                }
              }}
              role="tab"
              title={
                w.id === SCRATCH_ID
                  ? "随手问的放这里：只回答和写东西，不改文件"
                  : on && props.canEdit
                    ? "再点一下改名字、颜色、文件夹"
                    : w.folder
                      ? `在「${folderName(w.folder)}」文件夹里干活`
                      : undefined
              }
              type="button"
            >
              {w.id === SCRATCH_ID ? (
                <span aria-hidden="true" className="inline-block size-2 shrink-0 rounded-full border border-muted" />
              ) : (
                <WorkspaceDot color={w.color} />
              )}
              <span className="truncate">{w.name}</span>
              {waiting ? (
                <span
                  aria-label={`${props.waiting[w.id]} 件等你收下`}
                  className="absolute -top-0.5 -right-0.5 size-2 rounded-full bg-accent ring-2 ring-[var(--color-sidebar,var(--color-canvas))]"
                />
              ) : null}
            </button>
          );
        })}
        {props.canEdit ? (
          <button
            aria-label="新建工作区"
            className="press grid size-7 place-items-center rounded-full text-muted hover:bg-fill hover:text-ink"
            onClick={() => setEditing((e) => (e === "new" ? null : "new"))}
            title="新建工作区"
            type="button"
          >
            <PlusIcon className="size-4" />
          </button>
        ) : null}
      </div>
      {editing ? (
        <WorkspaceEditor
          count={target ? (props.counts[target.id] ?? 0) : 0}
          key={editing}
          list={props.list}
          onClose={() => setEditing(null)}
          onSaved={(list, select) => {
            setEditing(null);
            props.onChanged(list, select);
          }}
          workspace={target}
        />
      ) : null}
    </div>
  );
}

function WorkspaceEditor(props: {
  readonly workspace: Workspace | undefined;
  readonly list: ReadonlyArray<Workspace>;
  readonly count: number;
  readonly onClose: () => void;
  readonly onSaved: (list: Workspace[], select?: string) => void;
}) {
  const w = props.workspace;
  const [name, setName] = useState(w?.name ?? "");
  const [color, setColor] = useState<WorkspaceColor>(w?.color ?? nextColor(props.list));
  const [folder, setFolder] = useState<string | null>(w?.folder ?? null);
  const [confirmDelete, setConfirmDelete] = useState(false);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const nameRef = useRef<HTMLInputElement>(null);
  const desktop = window.workbenchDesktop;

  useEffect(() => {
    nameRef.current?.focus();
    if (w) nameRef.current?.select();
  }, [w]);

  const send = async (method: "POST" | "DELETE", body?: unknown) => {
    setBusy(true);
    setError(null);
    try {
      const res = await fetch(w ? `/api/workspaces/${encodeURIComponent(w.id)}` : "/api/workspaces", {
        method,
        ...(body === undefined ? {} : { headers: { "Content-Type": "application/json" }, body: JSON.stringify(body) }),
      });
      const data = (await res.json().catch(() => ({}))) as {
        ok?: boolean;
        message?: string;
        workspace?: Workspace;
        workspaces?: Workspace[];
      };
      if (!res.ok || data.ok === false || !data.workspaces) {
        setError(data.message ?? "没成功，再试一次。");
        return;
      }
      props.onSaved(data.workspaces, method === "DELETE" ? MAIN_ID : data.workspace?.id);
    } catch {
      setError("连不上工作台，稍后再试。");
    } finally {
      setBusy(false);
    }
  };

  const save = () => void send("POST", { name, color, folder });

  return (
    <div className="wb-menu absolute top-full right-2 left-2 z-30 mt-1 rounded-xl p-3 text-left" role="dialog" aria-label={w ? `改「${w.name}」` : "新建工作区"}>
      {confirmDelete && w ? (
        <div>
          <p className="text-[0.833rem] leading-snug text-ink">{`删掉「${w.name}」？`}</p>
          <p className="t-caption mt-1 text-muted">
            {props.count > 0 ? `里面的 ${props.count} 条任务挪回「工作」，` : ""}文件夹里的东西一点不动。
          </p>
          <div className="mt-3 flex gap-1.5">
            <button
              className="press flex-1 rounded-lg bg-danger/15 px-2 py-1.5 text-[0.8rem] font-semibold text-danger"
              disabled={busy}
              onClick={() => void send("DELETE")}
              type="button"
            >
              删除
            </button>
            <button className="press flex-1 rounded-lg bg-fill px-2 py-1.5 text-[0.8rem] text-ink" onClick={() => setConfirmDelete(false)} type="button">
              算了
            </button>
          </div>
        </div>
      ) : (
        <>
          <p className="t-caption font-medium text-muted">{w ? "改工作区" : "新建工作区"}</p>
          <input
            aria-label="工作区的名字"
            className="wb-field mt-1.5 w-full px-2.5 py-1.5 text-[0.867rem] outline-none focus-visible:ring-2 focus-visible:ring-accent/50"
            maxLength={12}
            onChange={(e) => setName(e.target.value)}
            onKeyDown={(e) => {
              if (e.key === "Enter" && !e.nativeEvent.isComposing && name.trim()) save();
            }}
            placeholder="比如：读书会"
            ref={nameRef}
            value={name}
          />
          <div aria-label="颜色" className="mt-2.5 flex gap-1.5" role="radiogroup">
            {WORKSPACE_COLORS.map((c) => (
              <button
                aria-checked={color === c}
                aria-label={COLOR_NAME[c]}
                className="press grid size-6 place-items-center rounded-full"
                key={c}
                onClick={() => setColor(c)}
                role="radio"
                style={{ background: WS_COLOR[c] }}
                type="button"
              >
                {color === c ? <CheckIcon className="size-3.5 text-white" strokeWidth={3} /> : null}
              </button>
            ))}
          </div>
          <div className="mt-3">
            <p className="t-caption text-muted">在哪个文件夹干活</p>
            <div className="mt-1 flex items-center gap-1.5">
              <span className="flex min-w-0 flex-1 items-center gap-1.5 text-[0.8rem] text-ink" title={folder ?? undefined}>
                <FolderIcon className="size-3.5 shrink-0 text-muted" />
                <span className="truncate">{folder ? folderName(folder) : "跟设置里的一样"}</span>
              </span>
              {desktop?.pickFolder ? (
                <button
                  className="press shrink-0 rounded-md px-1.5 py-0.5 text-[0.8rem] text-accent hover:bg-fill"
                  onClick={async () => {
                    const picked = await desktop.pickFolder();
                    if (picked) setFolder(picked);
                  }}
                  type="button"
                >
                  换一个
                </button>
              ) : null}
              {folder ? (
                <button className="press shrink-0 rounded-md px-1.5 py-0.5 text-[0.8rem] text-muted hover:bg-fill" onClick={() => setFolder(null)} type="button">
                  用默认的
                </button>
              ) : null}
            </div>
          </div>
          {error ? <p className="t-caption mt-2 text-danger">{error}</p> : null}
          <div className="mt-3 flex items-center gap-1.5">
            {w && w.id !== MAIN_ID ? (
              <button
                aria-label={`删掉「${w.name}」`}
                className="press grid size-8 place-items-center rounded-lg text-danger hover:bg-danger/10"
                onClick={() => setConfirmDelete(true)}
                type="button"
              >
                <Trash2Icon className="size-4" />
              </button>
            ) : null}
            <span className="flex-1" />
            <button className="press rounded-lg px-3 py-1.5 text-[0.8rem] text-muted hover:bg-fill hover:text-ink" onClick={props.onClose} type="button">
              算了
            </button>
            <button
              className="press rounded-lg bg-ink px-3 py-1.5 text-[0.8rem] font-semibold text-canvas disabled:opacity-40"
              disabled={busy || !name.trim()}
              onClick={save}
              type="button"
            >
              {w ? "好了" : "建好"}
            </button>
          </div>
        </>
      )}
    </div>
  );
}
