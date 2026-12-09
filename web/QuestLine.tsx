import { questProgress, rankBar } from "../shared/quest";
import type { TaskSession } from "../shared/types";
import { StreakFlame } from "./Play";
import { BoxPip } from "./Wardrobe";
import type { Wardrobe } from "../shared/wardrobe";

/** 侧边栏底部一行：过了几关、现在的称号、连着几天的小火苗、一根细经验条。点一下看徽章和三位的等级。一关没过时不显示。 */
export function QuestLine(props: { readonly sessions: ReadonlyArray<TaskSession>; readonly wardrobe?: Wardrobe; readonly onOpen?: () => void }) {
  const p = questProgress(props.sessions);
  if (p.cleared === 0) return null;
  const bar = rankBar(p.cleared);
  return (
    <button
      className="press mb-2 block w-full rounded-lg px-1 py-1 text-left hover:bg-fill/70"
      onClick={props.onOpen}
      title={bar.nextRank ? `再过 ${bar.toNext} 关升到「${bar.nextRank}」 · 点开看徽章和装扮` : `已经是「${bar.rank}」了 · 点开看徽章和装扮`}
      type="button"
    >
      <span className="t-caption flex items-baseline gap-1.5 text-muted">
        <span className="font-semibold text-ink tabular-nums">{`第 ${p.cleared} 关`}</span>
        <span className="text-accent">{bar.rank}</span>
        <span className="ml-auto flex items-center gap-2">
          {p.thisWeek > 0 ? <span className="tabular-nums">{`这周 ${p.thisWeek} 关`}</span> : null}
          <BoxPip sessions={props.sessions} wardrobe={props.wardrobe} />
          <StreakFlame sessions={props.sessions} />
        </span>
      </span>
      <span aria-hidden="true" className="wb-xp mt-1 block" style={{ height: 4 }}>
        <span className="block h-full rounded-full bg-accent" style={{ width: `${Math.round(bar.progress * 100)}%` }} />
      </span>
    </button>
  );
}
