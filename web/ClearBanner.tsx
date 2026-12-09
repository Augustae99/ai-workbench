import { CheckIcon } from "lucide-react";
import { useEffect, useRef, useState } from "react";

import { levelOf, rankBar } from "../shared/quest";
import type { TaskSession } from "../shared/types";
import { playChime } from "./chime";

interface Shown {
  readonly level: number;
  readonly title: string | null;
  readonly rank: string;
  readonly nextRank: string | null;
  readonly before: number;
  readonly after: number;
  readonly toNext: number | null;
}

const SHOW_MS = 3200;

/**
 * 「任务完成」横幅：收下成功的那一刻从上面落下来，经验条往前走一截，
 * 碰上里程碑就是「升级」并撒一小把彩纸。点一下就收起；减少动态效果时只淡入淡出。
 */
export function ClearBanner(props: {
  readonly sessions: ReadonlyArray<TaskSession>;
  readonly enabled: boolean;
  readonly sound: boolean;
}) {
  const [pending, setPending] = useState<string | null>(null);
  const [shown, setShown] = useState<Shown | null>(null);
  const timer = useRef<number | undefined>(undefined);

  useEffect(() => {
    const onCleared = (e: Event) => setPending((e as CustomEvent<string>).detail);
    window.addEventListener("wb:cleared", onCleared);
    return () => window.removeEventListener("wb:cleared", onCleared);
  }, []);

  // 等列表刷新到「已收下」才放横幅；收下没成功（比如撞车停下）就不放。
  useEffect(() => {
    if (!pending || !props.enabled) return;
    const s = props.sessions.find((x) => x.id === pending);
    if (!s || s.status !== "done") return;
    setPending(null);
    const p = levelOf(props.sessions, s.id);
    if (!p) return;
    const before = rankBar(p.cleared - 1);
    const after = rankBar(p.cleared);
    setShown({
      level: p.cleared,
      title: p.title,
      rank: after.rank,
      nextRank: after.nextRank,
      before: p.title ? 0 : before.progress,
      after: p.title ? 1 : after.progress,
      toNext: after.toNext,
    });
    if (props.sound) playChime(p.title ? "levelup" : "clear");
    window.clearTimeout(timer.current);
    timer.current = window.setTimeout(() => setShown(null), p.title ? SHOW_MS + 1500 : SHOW_MS);
  }, [pending, props.sessions, props.enabled, props.sound]);

  useEffect(() => () => window.clearTimeout(timer.current), []);

  if (!shown) return null;
  const levelUp = Boolean(shown.title);
  return (
    <div aria-live="polite" className="wb-clear-wrap" onClick={() => setShown(null)} role="status">
      <div className="wb-clear" data-levelup={levelUp}>
        {levelUp ? (
          <div aria-hidden="true" className="wb-confetti">
            {Array.from({ length: 14 }, (_, i) => (
              <i key={i} style={{ ["--i" as string]: i }} />
            ))}
          </div>
        ) : null}
        <span className="wb-clear-check">
          <CheckIcon className="size-5" strokeWidth={3} />
        </span>
        <div className="min-w-0 flex-1">
          <p className="wb-clear-kicker">{levelUp ? "升级了" : "任务完成"}</p>
          <p className="wb-clear-title">
            {`第 ${shown.level} 关通过`}
            {levelUp ? <span className="wb-clear-rank">{`解锁「${shown.title}」`}</span> : null}
          </p>
          <div aria-hidden="true" className="wb-xp">
            <span className="wb-xp-fill" style={{ ["--from" as string]: shown.before, ["--to" as string]: shown.after }} />
          </div>
          <p className="wb-clear-sub">
            {shown.nextRank ? `再过 ${shown.toNext} 关升到「${shown.nextRank}」` : `已经是「${shown.rank}」了`}
          </p>
        </div>
      </div>
    </div>
  );
}
