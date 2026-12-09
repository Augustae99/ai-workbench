import { CheckIcon, ChevronRightIcon, CrownIcon } from "lucide-react";
import { useEffect, useState } from "react";

import type { SeatLevel } from "../shared/play";
import { relayLine, type SeatKey, type SeatView } from "../shared/relay-view";
import type { AgentRole, TaskSession } from "../shared/types";
import type { ProviderKey } from "../shared/usage";
import { ProviderIcon, type BrandState } from "./BrandIcon";

export const PROVIDER: Record<SeatView["key"], ProviderKey> = { lead: "claude", deepseek: "deepseek", codex: "openai" };

const BRAND_STATE: Record<SeatView["state"], BrandState> = {
  idle: "idle",
  active: "working",
  done: "idle",
  stuck: "error",
  off: "idle",
};

/** 每秒走一下的时钟；任务不在干时不走。 */
export function useNow(ticking: boolean): number {
  const [now, setNow] = useState(() => Date.now());
  useEffect(() => {
    if (!ticking) return;
    const timer = window.setInterval(() => setNow(Date.now()), 1000);
    return () => window.clearInterval(timer);
  }, [ticking]);
  return now;
}

/**
 * 接力条：Claude → DeepSeek → Codex 三个头像排一行，谁在干谁亮。
 * 底下一句话说现在在干嘛、大概还要多久。
 */
export function RelayBar(props: {
  readonly seats: ReadonlyArray<SeatView>;
  readonly session?: TaskSession | null;
  readonly sessions?: ReadonlyArray<TaskSession>;
  readonly roles?: ReadonlyArray<AgentRole>;
  /** 首页：头像下面写这位负责什么。 */
  readonly showJobs?: boolean;
  /** 三位各自的等级：头像外面一圈随等级变，5 级以上戴皇冠。 */
  readonly levels?: Record<SeatKey, SeatLevel>;
}) {
  const running = props.session?.status === "running";
  const now = useNow(running);
  // 做完、卡住的状态由下面的结果卡来说，这里只在干活时说一句。
  const line =
    running && props.session && props.sessions && props.roles ? relayLine(props.session, props.sessions, props.roles, now) : null;

  return (
    <div className="wb-relay" data-live={props.session ? "true" : "false"}>
      <ol aria-label="三位 AI 的接力" className="flex items-start justify-center gap-1 sm:gap-2">
        {props.seats.map((seat, i) => (
          <li className="flex items-start gap-1 sm:gap-2" key={seat.key}>
            {i > 0 ? (
              <ChevronRightIcon
                aria-hidden="true"
                className={`mt-[14px] size-4 shrink-0 ${seat.state === "off" ? "text-line" : "text-muted"}`}
              />
            ) : null}
            <div className="wb-seat flex w-[84px] flex-col items-center text-center sm:w-[96px]" data-seat={seat.key} data-state={seat.state}>
              <span
                className="wb-seat-avatar relative"
                data-level={props.levels && !seat.absent ? props.levels[seat.key].level : undefined}
                title={props.levels && !seat.absent ? levelTip(seat.name, props.levels[seat.key]) : undefined}
              >
                <ProviderIcon provider={PROVIDER[seat.key]} size="md" state={BRAND_STATE[seat.state]} />
                {props.levels && !seat.absent && props.levels[seat.key].level >= 5 ? (
                  <CrownIcon aria-hidden="true" className="wb-seat-crown absolute -top-2.5 left-1/2 size-3.5 -translate-x-1/2" strokeWidth={2.4} />
                ) : null}
                {seat.state === "done" ? (
                  <span className="wb-seat-check absolute -right-0.5 -bottom-0.5 grid size-4 place-items-center rounded-full bg-ok text-canvas">
                    <CheckIcon aria-label="做完了" className="size-3" strokeWidth={3} />
                  </span>
                ) : null}
              </span>
              <span className="mt-1.5 text-[0.8rem] font-medium text-ink">
                {seat.name}
                {props.levels && props.showJobs && !seat.absent ? (
                  <span className="wb-lv ml-1 tabular-nums">Lv.{props.levels[seat.key].level}</span>
                ) : null}
              </span>
              <span className="t-caption text-muted">
                {seat.absent ? "还没接上" : seat.standIn ? "代班后端" : props.showJobs || !props.session
                    ? seat.job
                    : seat.state === "done" && running
                      ? "这步好了"
                      : SEAT_STATE[seat.state]}
              </span>
            </div>
          </li>
        ))}
      </ol>
      {line ? (
        <p aria-live="polite" className="mt-3 text-center text-[0.867rem] text-ink">
          {line.text}
          {line.eta ? (
            <span className={`ml-1.5 tabular-nums ${line.slow ? "text-warn" : "text-muted"}`}>· {line.eta}</span>
          ) : null}
        </p>
      ) : null}
    </div>
  );
}

const SEAT_STATE: Record<SeatView["state"], string> = {
  idle: "等着",
  active: "在干",
  done: "完成",
  stuck: "卡在这",
  off: "这次没上场",
};

function levelTip(name: string, l: SeatLevel): string {
  return l.toNext === null
    ? `${name} · Lv.${l.level} ${l.title} · 已经干了 ${l.done} 次，满级了`
    : `${name} · Lv.${l.level} ${l.title} · 干了 ${l.done} 次，再 ${l.toNext} 次升级`;
}
