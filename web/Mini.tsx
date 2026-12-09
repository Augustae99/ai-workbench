/**
 * 桌面小面板：浮在桌面上的一条小胶囊，按住空白处能拖到任何地方。
 * 平时是一个输入框，回车就把活派进你现在选的工作区；在干活时显示一行进度；
 * 有成果交来就变成礼盒，点一下打开主窗口那条任务。
 */
import { ArrowUpIcon, GiftIcon, MessageCircleQuestionIcon, PencilIcon, TriangleAlertIcon, XIcon } from "lucide-react";
import { useEffect, useMemo, useRef, useState } from "react";

import { miniView } from "../shared/mini";
import type { WorkbenchSnapshot } from "../shared/types";
import { allWorkspaces, MAIN_ID, type Workspace } from "../shared/workspaces";
import { ProviderIcon } from "./BrandIcon";
import { playChime } from "./chime";
import { giftSince, openedGifts } from "./gifts";
import { PROVIDER, useNow } from "./RelayBar";
import { WorkspaceDot } from "./Workspaces";

function currentWorkspace(list: ReadonlyArray<Workspace>): Workspace {
  let id = MAIN_ID;
  try {
    id = localStorage.getItem("wb.workspace") || MAIN_ID;
  } catch {
    // 用默认的。
  }
  return list.find((w) => w.id === id) ?? list[0]!;
}

export function Mini(props: { readonly snapshot: WorkbenchSnapshot }) {
  const { snapshot } = props;
  const [spaces, setSpaces] = useState<Workspace[]>(allWorkspaces([]));
  const [typing, setTyping] = useState(false);
  const [text, setText] = useState("");
  const [sending, setSending] = useState(false);
  const [note, setNote] = useState<string | null>(null);
  const inputRef = useRef<HTMLInputElement>(null);
  const anyRunning = snapshot.sessions.some((s) => s.status === "running");
  const now = useNow(anyRunning);
  const rewards = snapshot.config.rewardHints !== false;

  useEffect(() => {
    void fetch("/api/workspaces")
      .then((r) => r.json())
      .then((d: { workspaces?: Workspace[] }) => {
        if (Array.isArray(d.workspaces)) setSpaces(d.workspaces);
      })
      .catch(() => undefined);
  }, []);
  // 透明窗口：页面本身不画底色，只画胶囊。
  useEffect(() => {
    document.documentElement.classList.add("wb-mini-root");
  }, []);

  // 主窗口拆了礼盒、换了工作区（都记在本机 localStorage），这边跟着变。
  const [stored, setStored] = useState(0);
  useEffect(() => {
    const onStorage = () => setStored((n) => n + 1);
    window.addEventListener("storage", onStorage);
    return () => window.removeEventListener("storage", onStorage);
  }, []);

  const view = useMemo(
    () => miniView(snapshot.sessions, snapshot.roles, now, { opened: openedGifts(), since: giftSince(), enabled: rewards }),
    // eslint-disable-next-line react-hooks/exhaustive-deps
    [snapshot.sessions, snapshot.roles, now, rewards, stored],
  );

  // 礼盒刚到：叮一声（打开小面板时已经在的不响）。
  const lastGift = useRef<string | null | undefined>(undefined);
  useEffect(() => {
    const id = view.kind === "gift" ? view.id : null;
    if (id && lastGift.current !== undefined && id !== lastGift.current && snapshot.config.rewardSound !== false) playChime("gift");
    lastGift.current = id;
  }, [view, snapshot.config.rewardSound]);

  const ws = currentWorkspace(spaces);
  const showInput = view.kind === "idle" || typing;
  useEffect(() => {
    if (typing) inputRef.current?.focus();
  }, [typing]);

  const open = (id?: string) => window.workbenchDesktop?.mini?.openMain(id);

  const send = async () => {
    const prompt = text.trim();
    if (!prompt || sending) return;
    setSending(true);
    setNote(null);
    try {
      const res = await fetch("/api/dispatch", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ prompt, workspaceId: currentWorkspace(spaces).id }),
      });
      const data = (await res.json().catch(() => ({}))) as { ok?: boolean; message?: string };
      if (!res.ok || data.ok === false) setNote(data.message ?? "没发出去，再试一次。");
      else {
        setText("");
        setTyping(false);
      }
    } catch {
      setNote("连不上工作台。");
    }
    setSending(false);
  };

  return (
    <div className="wb-mini-stage">
      <div className="wb-mini drag" data-kind={showInput ? "input" : view.kind}>
        {showInput ? (
          <>
            <span className="no-drag grid size-7 shrink-0 place-items-center" title={`派进「${ws.name}」`}>
              {ws.id === "scratch" ? (
                <span className="inline-block size-2 rounded-full border border-muted" />
              ) : (
                <WorkspaceDot color={ws.color} />
              )}
            </span>
            <input
              aria-label="说一句话，交给它们"
              className="no-drag min-w-0 flex-1 bg-transparent text-[0.867rem] text-ink outline-none placeholder:text-muted"
              onBlur={() => {
                if (!text.trim() && view.kind !== "idle") setTyping(false);
              }}
              onChange={(e) => setText(e.target.value)}
              onKeyDown={(e) => {
                if (e.nativeEvent.isComposing) return;
                if (e.key === "Enter") void send();
                if (e.key === "Escape") {
                  setText("");
                  setTyping(false);
                  e.currentTarget.blur();
                }
              }}
              placeholder={note ?? `说一句话，交给它们 · ${ws.name}`}
              ref={inputRef}
              value={text}
            />
            <button
              aria-label="派出去"
              className="press no-drag grid size-7 shrink-0 place-items-center rounded-full bg-accent text-accent-ink disabled:opacity-35"
              disabled={!text.trim() || sending}
              onClick={() => void send()}
              type="button"
            >
              <ArrowUpIcon className="size-4" strokeWidth={2.4} />
            </button>
          </>
        ) : view.kind === "gift" ? (
          <>
            <button className="press no-drag flex min-w-0 flex-1 items-center gap-2.5 text-left" onClick={() => open(view.id)} type="button">
              <span className="wb-gift-box grid size-7 shrink-0 place-items-center rounded-lg bg-accent/15 text-accent">
                <GiftIcon className="size-4" />
              </span>
              <span className="min-w-0 flex-1">
                <span className="block text-[0.8rem] font-semibold text-ink">有一份成果到了</span>
                <span className="block truncate text-[0.733rem] text-muted">{view.title}</span>
              </span>
            </button>
            <NewTaskButton onClick={() => setTyping(true)} />
          </>
        ) : view.kind === "stuck" ? (
          <>
            <button className="press no-drag flex min-w-0 flex-1 items-center gap-2.5 text-left" onClick={() => open(view.id)} type="button">
              {view.asking ? (
                <MessageCircleQuestionIcon className="size-4 shrink-0 text-accent" />
              ) : (
                <TriangleAlertIcon className="size-4 shrink-0 text-warn" />
              )}
              <span className="min-w-0 flex-1">
                <span className="block text-[0.8rem] font-semibold text-ink">{view.text}</span>
                <span className="block truncate text-[0.733rem] text-muted">{view.title}</span>
              </span>
            </button>
            <NewTaskButton onClick={() => setTyping(true)} />
          </>
        ) : view.kind === "working" ? (
          <>
            <button className="press no-drag flex min-w-0 flex-1 items-center gap-2.5 text-left" onClick={() => open(view.id)} type="button">
              <ProviderIcon provider={PROVIDER[view.seat]} size="xs" state="working" />
              <span className="min-w-0 flex-1">
                <span className="block truncate text-[0.8rem] font-medium text-ink">{view.text}</span>
                <span className="block truncate text-[0.733rem] text-muted">
                  {view.title}
                  {view.more > 0 ? ` · 还有 ${view.more} 件在做` : ""}
                </span>
              </span>
            </button>
            <NewTaskButton onClick={() => setTyping(true)} />
          </>
        ) : null}
        <button
          aria-label="收起小面板"
          className="wb-mini-hide press no-drag grid size-6 shrink-0 place-items-center rounded-full text-muted hover:bg-fill hover:text-ink"
          onClick={() => window.workbenchDesktop?.mini?.hide()}
          title="收起（菜单栏图标里能再打开）"
          type="button"
        >
          <XIcon className="size-3.5" />
        </button>
      </div>
    </div>
  );
}

function NewTaskButton(props: { readonly onClick: () => void }) {
  return (
    <button
      aria-label="再派一个活"
      className="press no-drag grid size-7 shrink-0 place-items-center rounded-full text-muted hover:bg-fill hover:text-ink"
      onClick={props.onClick}
      title="再派一个活"
      type="button"
    >
      <PencilIcon className="size-3.5" />
    </button>
  );
}
