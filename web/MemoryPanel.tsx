/**
 * 「它记得的你」：一页大白话，派活时都会带上。
 * 每一句都能改、能删；「带进来」把 Claude 里的对话、笔记贴进来或拖文件进来，AI 先挑要点给你过目，你点「记下」才存。
 */
import { CheckIcon, CopyIcon, FileUpIcon, MessagesSquareIcon, PlusIcon, XIcon } from "lucide-react";
import { useCallback, useEffect, useRef, useState } from "react";

import { exportChunks, exportCoverage, MAX_CHUNKS, mergePicks, SOURCE_NAME, type ChatExport } from "../shared/chat-export";
import { tr } from "./i18n";
import { ASK_CLAUDE_PROMPT, IMPORT_MAX_INPUT, SOURCE_LABEL, type MemoryNote } from "../shared/memory";
import { readImportFile } from "./import-files";

async function call<T>(method: "GET" | "POST" | "DELETE", path: string, body?: unknown): Promise<T & { ok: boolean; message?: string }> {
  try {
    const res = await fetch(path, {
      method,
      ...(body === undefined ? {} : { headers: { "Content-Type": "application/json" }, body: JSON.stringify(body) }),
    });
    const data = (await res.json().catch(() => ({}))) as T & { ok?: boolean; message?: string };
    return { ...data, ok: res.ok && data.ok !== false };
  } catch {
    return { ok: false, message: "连不上工作台，稍后再试。" } as T & { ok: boolean; message?: string };
  }
}

/** 记得的那几句；收下后学到新的会自己刷新。 */
export function useMemory() {
  const [notes, setNotes] = useState<MemoryNote[]>([]);
  const reload = useCallback(async () => {
    const r = await call<{ notes?: MemoryNote[] }>("GET", "/api/memory");
    if (r.ok && Array.isArray(r.notes)) setNotes(r.notes);
  }, []);
  useEffect(() => {
    void reload();
    const on = () => void reload();
    window.addEventListener("wb:memory", on);
    return () => window.removeEventListener("wb:memory", on);
  }, [reload]);
  return { notes, setNotes, reload };
}

/** 结果卡底下：「记住了：…」，不对就点掉。 */
export function LearnedLine(props: {
  readonly sessionId: string;
  readonly notes: ReadonlyArray<MemoryNote>;
  readonly onChanged: (notes: MemoryNote[]) => void;
}) {
  const learned = props.notes.filter((n) => n.fromSession === props.sessionId);
  if (learned.length === 0) return null;
  return (
    <div className="wb-reveal mt-3 rounded-xl bg-accent/8 px-3.5 py-2.5 text-[0.8rem]">
      {learned.map((n) => (
        <p className="flex items-start gap-2 text-ink" key={n.id}>
          <span className="shrink-0 font-semibold text-accent">记住了</span>
          <span className="min-w-0 flex-1">{n.text}</span>
          <button
            aria-label={`忘掉「${n.text}」`}
            className="press shrink-0 rounded-md px-1.5 text-muted hover:bg-fill hover:text-ink"
            onClick={async () => {
              const r = await call<{ notes?: MemoryNote[] }>("DELETE", `/api/memory/${encodeURIComponent(n.id)}`);
              if (r.ok && r.notes) props.onChanged(r.notes);
            }}
            title="不对，忘掉"
            type="button"
          >
            <XIcon className="size-3.5" />
          </button>
        </p>
      ))}
    </div>
  );
}

export function MemoryPanel(props: {
  readonly notes: ReadonlyArray<MemoryNote>;
  readonly onChanged: (notes: MemoryNote[]) => void;
  readonly onClose: () => void;
  /** 打开时直接到「带进来」。 */
  readonly startImport?: boolean;
}) {
  const [adding, setAdding] = useState("");
  const [error, setError] = useState<string | null>(null);
  const [editing, setEditing] = useState<string | null>(null);
  const importRef = useRef<HTMLTextAreaElement>(null);

  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if (e.key === "Escape" && !editing) props.onClose();
    };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, [props, editing]);
  useEffect(() => {
    if (props.startImport) window.setTimeout(() => importRef.current?.focus(), 60);
  }, [props.startImport]);

  const add = async () => {
    if (!adding.trim()) return;
    setError(null);
    const r = await call<{ notes?: MemoryNote[] }>("POST", "/api/memory", { text: adding });
    if (!r.ok || !r.notes) setError(r.message ?? "没记上，再试一次。");
    else {
      setAdding("");
      props.onChanged(r.notes);
    }
  };

  const sorted = [...props.notes].sort((a, b) => b.at - a.at);

  return (
    <div className="fixed inset-0 z-50 grid place-items-center p-4">
      <div aria-hidden="true" className="wb-scrim absolute inset-0" onClick={props.onClose} />
      <section
        aria-label="它记得的你"
        aria-modal="true"
        className="wb-menu relative flex max-h-[86vh] w-full max-w-[560px] flex-col rounded-[20px]"
        role="dialog"
      >
        <header className="flex items-start gap-3 px-5 pt-5 pb-3">
          <div className="min-w-0 flex-1">
            <h2 className="text-[1.05rem] font-semibold text-ink">它记得的你</h2>
            <p className="t-caption mt-0.5 text-muted">每次派活都会带上这些。每一句都能改、能删，只存在你电脑上。</p>
          </div>
          <button aria-label="关掉" className="press grid size-8 place-items-center rounded-lg text-muted hover:bg-fill hover:text-ink" onClick={props.onClose} type="button">
            <XIcon className="size-4" />
          </button>
        </header>

        <div className="min-h-0 flex-1 overflow-y-auto px-5 pb-5">
          {sorted.length === 0 ? (
            <p className="rounded-xl bg-fill px-3.5 py-3 text-[0.867rem] text-muted">
              还不认识你。写一句关于你的事，或者从下面把 Claude 里的东西带进来。你每收下一个活，它也会自己记一两句。
            </p>
          ) : (
            <ul className="space-y-1">
              {sorted.map((n) => (
                <NoteRow editing={editing === n.id} key={n.id} note={n} onChanged={props.onChanged} onEdit={(on) => setEditing(on ? n.id : null)} />
              ))}
            </ul>
          )}

          <div className="mt-3 flex items-center gap-2">
            <input
              aria-label="加一句关于你的事"
              className="wb-field min-w-0 flex-1 px-3 py-2 text-[0.867rem] outline-none focus-visible:ring-2 focus-visible:ring-accent/50"
              maxLength={80}
              onChange={(e) => setAdding(e.target.value)}
              onKeyDown={(e) => {
                if (e.key === "Enter" && !e.nativeEvent.isComposing) void add();
              }}
              placeholder="加一句，比如：我写东西喜欢短句，别用英文词"
              value={adding}
            />
            <button
              aria-label="记下这句"
              className="press grid size-9 shrink-0 place-items-center rounded-xl bg-fill text-ink hover:bg-line disabled:opacity-40"
              disabled={!adding.trim()}
              onClick={() => void add()}
              type="button"
            >
              <PlusIcon className="size-4" />
            </button>
          </div>
          {error ? <p className="t-caption mt-1.5 text-danger">{error}</p> : null}

          <ImportBox inputRef={importRef} onSaved={props.onChanged} />
        </div>
      </section>
    </div>
  );
}

function NoteRow(props: {
  readonly note: MemoryNote;
  readonly editing: boolean;
  readonly onEdit: (on: boolean) => void;
  readonly onChanged: (notes: MemoryNote[]) => void;
}) {
  const n = props.note;
  const [value, setValue] = useState(n.text);
  const save = async () => {
    props.onEdit(false);
    if (!value.trim() || value.trim() === n.text) {
      setValue(n.text);
      return;
    }
    const r = await call<{ notes?: MemoryNote[] }>("POST", `/api/memory/${encodeURIComponent(n.id)}`, { text: value });
    if (r.ok && r.notes) props.onChanged(r.notes);
    else setValue(n.text);
  };
  return (
    <li className="group flex items-center gap-2 rounded-lg px-2 py-1.5 hover:bg-fill/70">
      {props.editing ? (
        <input
          aria-label="改这一句"
          autoFocus
          className="min-w-0 flex-1 rounded-md bg-fill px-2 py-1 text-[0.867rem] text-ink outline-none ring-2 ring-accent/50"
          maxLength={80}
          onBlur={() => void save()}
          onChange={(e) => setValue(e.target.value)}
          onKeyDown={(e) => {
            if (e.nativeEvent.isComposing) return;
            if (e.key === "Enter") void save();
            if (e.key === "Escape") {
              setValue(n.text);
              props.onEdit(false);
            }
          }}
          value={value}
        />
      ) : (
        <button className="min-w-0 flex-1 text-left text-[0.867rem] text-ink" onClick={() => props.onEdit(true)} title="点一下改" type="button">
          {n.text}
        </button>
      )}
      <span className="t-caption shrink-0 text-muted">{SOURCE_LABEL[n.source]}</span>
      <button
        aria-label={`忘掉「${n.text}」`}
        className="press grid size-7 shrink-0 place-items-center rounded-md text-muted opacity-0 group-hover:opacity-100 group-focus-within:opacity-100 hover:bg-fill hover:text-danger focus-visible:opacity-100"
        onClick={async () => {
          const r = await call<{ notes?: MemoryNote[] }>("DELETE", `/api/memory/${encodeURIComponent(n.id)}`);
          if (r.ok && r.notes) props.onChanged(r.notes);
        }}
        type="button"
      >
        <XIcon className="size-3.5" />
      </button>
    </li>
  );
}


/** 带进来：贴、拖文件、或者复制一句去问 Claude。先挑要点给你看，勾好了点「记下」。 */
function ImportBox(props: { readonly inputRef: React.RefObject<HTMLTextAreaElement | null>; readonly onSaved: (notes: MemoryNote[]) => void }) {
  const [text, setText] = useState("");
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [picked, setPicked] = useState<{ readonly text: string; readonly on: boolean }[] | null>(null);
  const [copied, setCopied] = useState(false);
  const [over, setOver] = useState(false);
  const [saved, setSaved] = useState<number | null>(null);

  // 导出的聊天记录：在这个窗口里读好、分好段，点「挑出要点」才一段段交给 AI。
  const [bundle, setBundle] = useState<{ readonly name: string; readonly data: ChatExport; readonly chunks: string[] } | null>(null);
  const [progress, setProgress] = useState<{ readonly done: number; readonly total: number } | null>(null);
  const [reading, setReading] = useState(false);

  const readFiles = async (files: FileList | null) => {
    if (!files || files.length === 0) return;
    setError(null);
    setSaved(null);
    setReading(true);
    const parts: string[] = [];
    const skipped: string[] = [];
    for (const f of Array.from(files)) {
      const got = await readImportFile(f);
      if (got.kind === "export") {
        setBundle({ name: got.name, data: got.data, chunks: exportChunks(got.data) });
      } else if (got.kind === "text") {
        if (got.text.trim()) parts.push(got.text.trim());
        else skipped.push(`「${got.name}」里没有字`);
      } else skipped.push(`「${got.name}」${got.reason}`);
    }
    setReading(false);
    if (parts.length > 0) setText((t) => [t, ...parts].filter(Boolean).join("\n\n").slice(0, IMPORT_MAX_INPUT));
    if (skipped.length > 0) setError(`${skipped[0]}。`);
  };

  const digest = async () => {
    setBusy(true);
    setError(null);
    setSaved(null);
    if (bundle) {
      const lists: string[][] = [];
      let failed: string | null = null;
      for (let i = 0; i < bundle.chunks.length; i += 1) {
        setProgress({ done: i, total: bundle.chunks.length });
        const r = await call<{ notes?: string[] }>("POST", "/api/memory/digest", { text: bundle.chunks[i], kind: "chats" });
        if (r.ok && r.notes) lists.push(r.notes);
        else failed = r.message ?? "有一段没读出来。";
      }
      setProgress(null);
      setBusy(false);
      const merged = mergePicks(lists);
      if (merged.length > 0) setPicked(merged.map((t) => ({ text: t, on: true })));
      else setError(failed ?? "没从聊天记录里找到关于你的事。");
      return;
    }
    const r = await call<{ notes?: string[] }>("POST", "/api/memory/digest", { text });
    setBusy(false);
    if (!r.ok || !r.notes) setError(r.message ?? "这次没挑出来，再试一次。");
    else if (r.notes.length === 0) setError("没从里面找到关于你的事。换一段贴进来试试。");
    else setPicked(r.notes.map((t) => ({ text: t, on: true })));
  };

  const save = async () => {
    const chosen = (picked ?? []).filter((p) => p.on).map((p) => p.text);
    if (chosen.length === 0) {
      setPicked(null);
      return;
    }
    const r = await call<{ notes?: MemoryNote[]; added?: MemoryNote[] }>("POST", "/api/memory", { notes: chosen, source: "import" });
    if (!r.ok || !r.notes) {
      setError(r.message ?? "没记上，再试一次。");
      return;
    }
    props.onSaved(r.notes);
    setSaved(r.added?.length ?? chosen.length);
    setPicked(null);
    setText("");
    setBundle(null);
  };

  return (
    <section aria-label="带进来" className="mt-6 border-t border-line pt-4">
      <h3 className="text-[0.933rem] font-semibold text-ink">带进来</h3>
      <p className="t-caption mt-0.5 text-muted">
        把你在 ChatGPT、Claude 里的聊天记录搬过来：导出的压缩包直接拖进来。也能贴一段文字，或拖 Word、PDF、文本文件。它先挑出关于你的要点给你看，你勾好了才记下。
      </p>
      <details className="mt-2 text-[0.8rem] text-ink">
        <summary className="cursor-pointer text-accent">怎么导出聊天记录？</summary>
        <ol className="mt-1.5 list-decimal space-y-1 pl-5 text-muted">
          <li>
            <span className="text-ink">ChatGPT</span>：网页上 设置 → 数据控制 → 导出数据，邮件里会收到一个压缩包。
          </li>
          <li>
            <span className="text-ink">Claude</span>：网页或电脑版里 设置 → 隐私 → 导出数据，邮件里的下载链接 24 小时内有效。
          </li>
          <li>下载好的压缩包不用解开，直接拖到下面。只在你电脑上读，只看你自己说过的话。</li>
        </ol>
      </details>

      <div className="mt-2.5 flex items-center gap-2 rounded-xl bg-fill px-3 py-2 text-[0.8rem] text-ink">
        <span className="min-w-0 flex-1">
          不知道贴什么？复制这句，去 Claude 里发，再把它的回答贴回来。
        </span>
        <button
          className="press inline-flex shrink-0 items-center gap-1 rounded-lg bg-canvas px-2.5 py-1 text-[0.8rem] font-medium text-ink hover:bg-line"
          onClick={() => {
            void navigator.clipboard.writeText(tr(ASK_CLAUDE_PROMPT)).then(() => {
              setCopied(true);
              window.setTimeout(() => setCopied(false), 1800);
            });
          }}
          title={ASK_CLAUDE_PROMPT}
          type="button"
        >
          {copied ? <CheckIcon className="size-3.5" /> : <CopyIcon className="size-3.5" />}
          {copied ? "复制好了" : "复制这句"}
        </button>
      </div>

      {picked ? (
        <div className="wb-reveal mt-3">
          <p className="t-caption text-muted">{`挑出了 ${picked.length} 条，不想记的点掉：`}</p>
          <ul className="mt-1.5 space-y-1">
            {picked.map((p, i) => (
              <li key={i}>
                <label className="flex cursor-pointer items-start gap-2 rounded-lg px-2 py-1.5 text-[0.867rem] hover:bg-fill/70">
                  <input
                    checked={p.on}
                    className="mt-1 accent-[var(--color-accent)]"
                    onChange={() => setPicked((list) => list!.map((x, j) => (j === i ? { ...x, on: !x.on } : x)))}
                    type="checkbox"
                  />
                  <span className={p.on ? "text-ink" : "text-muted line-through"}>{p.text}</span>
                </label>
              </li>
            ))}
          </ul>
          <div className="mt-2.5 flex justify-end gap-2">
            <button className="press rounded-lg px-3 py-1.5 text-[0.8rem] text-muted hover:bg-fill hover:text-ink" onClick={() => setPicked(null)} type="button">
              算了
            </button>
            <button className="press rounded-lg bg-ink px-3.5 py-1.5 text-[0.8rem] font-semibold text-canvas" onClick={() => void save()} type="button">
              {`记下这 ${picked.filter((p) => p.on).length} 条`}
            </button>
          </div>
        </div>
      ) : (
        <>
          {bundle ? (
            <div className="mt-3 rounded-xl border border-line px-3 py-2.5">
              <div className="flex items-center gap-2">
                <MessagesSquareIcon className="size-4 shrink-0 text-accent" />
                <span className="min-w-0 flex-1 truncate text-[0.867rem] font-medium text-ink">
                  {`${SOURCE_NAME[bundle.data.source]} 的聊天记录`}
                  {bundle.data.conversations > 0 ? ` · ${bundle.data.conversations} 段对话` : ""}
                  {bundle.data.mine.length > 0 ? ` · 你说过 ${bundle.data.mine.length.toLocaleString()} 句` : ""}
                </span>
                <button
                  className="press shrink-0 rounded-md px-1.5 py-0.5 text-[0.8rem] text-muted hover:bg-fill hover:text-ink disabled:opacity-40"
                  disabled={busy}
                  onClick={() => setBundle(null)}
                  type="button"
                >
                  换一个
                </button>
              </div>
              <p className="t-caption mt-1 leading-snug text-muted">{bundleNote(bundle.data, bundle.chunks)}</p>
            </div>
          ) : null}
          <label
            className={`mt-3 ${bundle ? "hidden" : "block"} rounded-xl border border-dashed px-3 py-2 transition-colors ${over ? "border-accent bg-accent/8" : "border-line"}`}
            onDragLeave={() => setOver(false)}
            onDragOver={(e) => {
              e.preventDefault();
              setOver(true);
            }}
            onDrop={(e) => {
              e.preventDefault();
              setOver(false);
              void readFiles(e.dataTransfer.files);
            }}
          >
            <textarea
              aria-label="贴进来的东西"
              className="block h-28 w-full resize-none bg-transparent text-[0.867rem] leading-relaxed text-ink outline-none placeholder:text-muted"
              maxLength={IMPORT_MAX_INPUT}
              onChange={(e) => setText(e.target.value)}
              placeholder="把导出的压缩包拖到这里，或者贴一段文字、拖 Word / PDF 进来"
              ref={props.inputRef}
              value={text}
            />
          </label>
          <div className="mt-2 flex items-center gap-2">
            <label className="press inline-flex cursor-pointer items-center gap-1.5 rounded-lg px-2 py-1.5 text-[0.8rem] text-muted hover:bg-fill hover:text-ink">
              <FileUpIcon className="size-3.5" />
              选文件
              <input
                accept=".zip,.json,.docx,.pdf,.txt,.md,.markdown,.csv,.html,.htm,.log,.rtf,text/*,application/zip,application/pdf"
                className="sr-only"
                multiple
                onChange={(e) => {
                  void readFiles(e.target.files);
                  e.target.value = "";
                }}
                type="file"
              />
            </label>
            <span className="flex-1" />
            {saved !== null ? <span className="t-caption text-ok">{`记下了 ${saved} 条`}</span> : null}
            <button
              className="press rounded-lg bg-ink px-3.5 py-1.5 text-[0.8rem] font-semibold text-canvas disabled:opacity-40"
              disabled={busy || reading || (!bundle && !text.trim())}
              onClick={() => void digest()}
              type="button"
            >
              {reading ? "正在读文件…" : progress ? `在读第 ${progress.done + 1} / ${progress.total} 段…` : busy ? "正在挑…" : "挑出要点"}
            </button>
          </div>
        </>
      )}
      {error ? <p className="t-caption mt-1.5 text-danger">{error}</p> : null}
    </section>
  );
}

/** 聊天记录读多少：最近 N 句、从哪天起；大概要多久。 */
function bundleNote(data: ChatExport, chunks: ReadonlyArray<string>): string {
  const { lines, since } = exportCoverage(data, chunks);
  const parts: string[] = [];
  if (data.memories.length > 0) parts.push(`它原来记得的 ${data.memories.length} 条`);
  if (lines > 0) {
    const all = chunks.length < MAX_CHUNKS;
    const from = since > 0 ? `（${new Date(since).getFullYear()} 年 ${new Date(since).getMonth() + 1} 月起）` : "";
    parts.push(all ? `你说过的 ${lines} 句` : `你最近说的 ${lines} 句${from}`);
  }
  return `会读${parts.join("和")}，${chunks.length > 1 ? `分 ${chunks.length} 段` : ""}交给 AI 挑要点，大概${chunks.length > 1 ? "一两分钟" : "十几秒"}、花几分钱。`;
}
