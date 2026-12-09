import { useMemo, useState } from "react";

import { reviseTargets, type RevisionNote, type ReviseTarget } from "../shared/continue";

/**
 * 「哪里不满意」：点一下结果里的某段话或某个文件，写一句想怎么改，
 * 发回给同一位员工在这一版上接着改。改好了还是等你收下。
 */
export function RevisePanel({
  sessionId,
  resultText,
  files,
  onSent,
  onCancel,
}: {
  readonly sessionId: string;
  readonly resultText: string;
  readonly files: ReadonlyArray<string>;
  readonly onSent: () => void | Promise<void>;
  readonly onCancel: () => void;
}) {
  const targets = useMemo(() => reviseTargets(resultText, files), [resultText, files]);
  const [picked, setPicked] = useState<Record<string, string>>({});
  const [general, setGeneral] = useState("");
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);

  const keyOf = (t: ReviseTarget) => `${t.kind}:${t.value}`;
  const toggle = (t: ReviseTarget) =>
    setPicked((prev) => {
      const next = { ...prev };
      if (keyOf(t) in next) delete next[keyOf(t)];
      else next[keyOf(t)] = "";
      return next;
    });

  const notes: RevisionNote[] = [
    ...targets
      .filter((t) => (picked[keyOf(t)] ?? "").trim())
      .map((t) => ({ target: t.value, note: picked[keyOf(t)]!.trim() })),
    ...(general.trim() ? [{ note: general.trim() }] : []),
  ];

  const send = async () => {
    if (notes.length === 0) return;
    setBusy(true);
    setError(null);
    try {
      const res = await fetch(`/api/sessions/${sessionId}/revise`, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ notes }),
      });
      const data = (await res.json()) as { ok?: boolean; message?: string };
      if (!res.ok || data.ok === false) {
        setError(data.message ?? "没发出去，再试一次。");
        return;
      }
      await onSent();
    } catch {
      setError("连不上工作台，稍后重试。");
    } finally {
      setBusy(false);
    }
  };

  return (
    <section aria-label="哪里不满意" className="mt-4 rounded-2xl border border-line bg-canvas/60 p-4">
      <p className="text-[0.867rem] font-medium text-ink">指一指哪里不对</p>
      <p className="mt-0.5 text-[0.733rem] text-muted">点一下要改的地方，写一句想怎么改。它会在这一版上接着改，不会推翻重来。</p>

      {targets.length > 0 ? (
        <ul className="mt-3 space-y-2">
          {targets.map((t) => {
            const on = keyOf(t) in picked;
            return (
              <li key={keyOf(t)}>
                <button
                  aria-pressed={on}
                  className={`press w-full rounded-xl border px-3 py-2 text-left text-[0.8rem] leading-relaxed ${
                    on ? "border-accent bg-accent/10 text-ink" : "border-line text-muted hover:bg-fill hover:text-ink"
                  }`}
                  onClick={() => toggle(t)}
                  title={t.value}
                  type="button"
                >
                  {t.kind === "file" ? <span className="wb-tech mr-1.5">文件</span> : null}
                  {t.label}
                </button>
                {on ? (
                  <input
                    aria-label={`「${t.label}」想怎么改`}
                    autoFocus
                    className="mt-1.5 w-full rounded-xl border border-line bg-canvas px-3 py-2 text-[0.867rem] text-ink outline-none focus:border-accent"
                    onChange={(e) => setPicked((prev) => ({ ...prev, [keyOf(t)]: e.target.value }))}
                    placeholder="这里想怎么改？比如：再短一点"
                    value={picked[keyOf(t)] ?? ""}
                  />
                ) : null}
              </li>
            );
          })}
        </ul>
      ) : null}

      <textarea
        aria-label="还想说的"
        className="mt-3 min-h-[64px] w-full resize-y rounded-xl border border-line bg-canvas px-3 py-2 text-[0.867rem] text-ink outline-none focus:border-accent"
        onChange={(e) => setGeneral(e.target.value)}
        placeholder={targets.length > 0 ? "还有别的想说的（可以不填）" : "哪里不满意？想怎么改？"}
        value={general}
      />

      <div className="mt-3 flex flex-wrap items-center gap-2">
        <button
          className="press rounded-xl bg-ink px-4 py-2.5 text-[0.867rem] font-semibold text-canvas disabled:opacity-40"
          disabled={busy || notes.length === 0}
          onClick={() => void send()}
          type="button"
        >
          {busy ? "正在发…" : notes.length > 1 ? `发回去改这 ${notes.length} 处` : "发回去接着改"}
        </button>
        <button
          className="press rounded-xl px-3 py-2 text-[0.8rem] text-muted hover:bg-fill hover:text-ink"
          onClick={onCancel}
          type="button"
        >
          算了
        </button>
      </div>
      {error ? <p className="mt-2 text-[0.8rem] text-danger">{error}</p> : null}
    </section>
  );
}
