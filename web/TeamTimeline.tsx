import { CheckIcon, CpuIcon, ReceiptTextIcon, Undo2Icon } from "lucide-react";
import { useEffect, useState } from "react";

import { billLines, billTotalLine, lastBill, teamTimeline } from "../shared/timeline";
import type { AgentRole, TaskSession } from "../shared/types";
import { RoleBadge } from "./BrandIcon";

/** 每秒走一下的时钟；任务不在干时不走。 */
function useNow(ticking: boolean): number {
  const [now, setNow] = useState(() => Date.now());
  useEffect(() => {
    if (!ticking) return;
    const timer = window.setInterval(() => setNow(Date.now()), 1000);
    return () => window.clearInterval(timer);
  }, [ticking]);
  return now;
}

/**
 * 团队时间线：一条竖线，从上往下是这次谁干了什么。
 * 在干的那格写干到哪、大概还要多久；卡住的那格变色，第一句说要你做什么；
 * 还没轮到的人灰着摆在后面，让人知道还剩几步。
 */
export function TeamTimeline(props: {
  readonly session: TaskSession;
  readonly sessions: ReadonlyArray<TaskSession>;
  readonly roles: ReadonlyArray<AgentRole>;
  /** 首页小卡片里只放正在干的那一格。 */
  readonly compact?: boolean;
}) {
  const running = props.session.status === "running";
  const now = useNow(running);
  const rows = teamTimeline(props.session, props.sessions, props.roles, now);
  if (rows.length === 0) return null;
  const shown = props.compact ? rows.filter((r) => r.state === "working" || r.state === "stuck").slice(-1) : rows;
  if (shown.length === 0) return null;

  return (
    <ol aria-label="这次谁干了什么" className={`wb-timeline ${props.compact ? "is-compact" : ""}`}>
      {shown.map((row) => {
        const role = props.roles.find((r) => r.id === row.roleId);
        return (
          <li className="wb-timeline-row" data-state={row.slow ? "slow" : row.state} key={row.key}>
            <span className="wb-timeline-mark" aria-hidden="true">
              {role ? (
                <RoleBadge
                  role={role}
                  size="xs"
                  state={row.state === "working" ? "working" : row.state === "stuck" ? "error" : "idle"}
                />
              ) : (
                <span className="wb-relay-machine">
                  <CpuIcon className="size-3.5" />
                </span>
              )}
            </span>
            <div className="min-w-0 flex-1">
              <p className="flex flex-wrap items-baseline gap-x-1.5 text-[0.867rem] leading-snug">
                <span className="font-medium text-ink">{row.who}</span>
                <span className={row.state === "next" ? "text-muted" : "text-ink"}>{row.doing}</span>
                {row.state === "done" ? (
                  row.bounced ? (
                    <Undo2Icon aria-label="打回去重做" className="size-3.5 self-center text-warn" />
                  ) : (
                    <CheckIcon aria-label="完成" className="size-3.5 self-center text-ok" />
                  )
                ) : null}
              </p>
              {row.time || row.eta ? (
                <p className="t-caption mt-0.5 tabular-nums text-muted">
                  {row.time}
                  {row.eta ? (
                    <>
                      {row.time ? " · " : ""}
                      <span className={row.slow ? "text-warn" : "text-ink"}>{row.eta}</span>
                    </>
                  ) : null}
                </p>
              ) : null}
              {row.note ? (
                <p
                  className={`mt-0.5 truncate text-[0.8rem] ${row.state === "stuck" ? "font-medium text-ink" : "text-muted"}`}
                  title={row.note}
                >
                  {row.note}
                </p>
              ) : null}
            </div>
          </li>
        );
      })}
    </ol>
  );
}

/** 事后账单：做完后成果卡下面的一张小票。 */
export function BillSlip(props: { readonly session: TaskSession }) {
  const bill = lastBill(props.session);
  if (!bill) return null;
  const lines = billLines(bill, props.session);
  const total = billTotalLine(bill);
  return (
    <section aria-label="这次的账单" className="wb-slip mt-3">
      <p className="flex items-center gap-1.5 text-[0.8rem] font-medium text-ink">
        <ReceiptTextIcon aria-hidden className="size-3.5 text-muted" />
        这次的账单
      </p>
      <dl className="mt-2 space-y-1">
        {lines.map((line) => (
          <div className="flex items-baseline justify-between gap-3 text-[0.8rem]" key={line.label}>
            <dt className="shrink-0 text-muted">{line.label}</dt>
            <dd className="min-w-0 text-right text-ink tabular-nums">{line.value}</dd>
          </div>
        ))}
      </dl>
      {total ? <p className="t-caption mt-2 border-t border-dashed border-line pt-2 text-muted">{total}</p> : null}
    </section>
  );
}
