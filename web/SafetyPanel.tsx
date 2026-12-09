import { CircleAlertIcon, ShieldAlertIcon, ShieldCheckIcon } from "lucide-react";
import { useCallback, useEffect, useState } from "react";

import type { SafetyFix, SafetyItem } from "../shared/safety";

/**
 * 设置 →「安全」：学 Claude Code 的做法，把「AI 能碰什么、不能碰什么」摊开说清楚。
 * 全是一句话一条；不安全的那条带一个按钮，点一下帮你弄好。
 */
export function SafetyPanel(props: { readonly onPickFolder: () => void }) {
  const [items, setItems] = useState<SafetyItem[] | null>(null);
  const [busy, setBusy] = useState<SafetyFix | null>(null);
  const [message, setMessage] = useState<string | null>(null);

  const load = useCallback(async () => {
    try {
      const res = await fetch("/api/safety");
      const data = (await res.json()) as { items?: SafetyItem[] };
      if (data.items) setItems(data.items);
    } catch {
      setMessage("连不上工作台，稍后再看。");
    }
  }, []);

  useEffect(() => {
    void load();
  }, [load]);

  const fix = async (what: SafetyFix) => {
    if (what === "pick-folder") {
      props.onPickFolder();
      return;
    }
    setBusy(what);
    setMessage(null);
    try {
      const res = await fetch("/api/safety/fix", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ fix: what }),
      });
      const data = (await res.json()) as { message?: string; items?: SafetyItem[] };
      if (data.items) setItems(data.items);
      setMessage(data.message ?? null);
    } catch {
      setMessage("连不上工作台，稍后再试。");
    } finally {
      setBusy(null);
    }
  };

  if (!items) return <p className="text-[0.8rem] text-muted">正在检查…</p>;
  const problems = items.filter((i) => i.state !== "ok").length;

  return (
    <div className="space-y-3">
      <p className="text-[0.867rem] text-ink">
        {problems === 0 ? "都安全，AI 只能碰你允许它碰的东西。" : `有 ${problems} 处可以更安全，点按钮就能弄好。`}
      </p>
      <ul className="divide-y divide-line rounded-2xl bg-side">
        {items.map((item) => (
          <li className="flex items-start gap-3 px-3.5 py-3" key={item.id}>
            {item.state === "ok" ? (
              <ShieldCheckIcon aria-label="安全" className="mt-0.5 size-4 shrink-0 text-ok" />
            ) : item.state === "warn" ? (
              <CircleAlertIcon aria-label="提醒" className="mt-0.5 size-4 shrink-0 text-warn" />
            ) : (
              <ShieldAlertIcon aria-label="要处理" className="mt-0.5 size-4 shrink-0 text-danger" />
            )}
            <div className="min-w-0 flex-1">
              <p className="text-[0.867rem] font-medium text-ink">{item.title}</p>
              <p className="mt-0.5 text-[0.8rem] leading-relaxed text-muted">{item.detail}</p>
              {item.fix && item.fixLabel ? (
                <button
                  className="press mt-2 rounded-xl bg-ink px-3 py-1.5 text-[0.8rem] font-medium text-canvas disabled:opacity-50"
                  disabled={busy !== null}
                  onClick={() => void fix(item.fix!)}
                  type="button"
                >
                  {busy === item.fix ? "正在弄…" : item.fixLabel}
                </button>
              ) : null}
            </div>
          </li>
        ))}
      </ul>
      {message ? <p className="text-[0.8rem] text-muted">{message}</p> : null}
    </div>
  );
}
