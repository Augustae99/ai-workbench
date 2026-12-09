/**
 * 额度和花销。
 * - 左下角一行：小圆环 + 「DeepSeek ¥137 · Claude 剩 41%」，快用完时变橙色。
 * - 点开一页：上面「还剩多少」学 LimitRing 用圆环（外圈 5 小时、内圈本周，够用绿、一半黄、快没了红）；
 *   下面「花了多少」今天/这周/这个月/一共，按每家颜色分，列出最花钱的几件。
 * 颜色只用在圆环、进度条和色块上，字一律用正文颜色（纸面黑白）。
 */
import { ExternalLinkIcon, RefreshCwIcon, XIcon } from "lucide-react";
import { useCallback, useEffect, useState } from "react";

import type { ProviderQuota, QuotaWindow } from "../shared/quota";
import { effectiveUsed, QUOTA_PAGE, quotaAge } from "../shared/quota";
import {
  balanceRing,
  costlyTasks,
  leftLevel,
  PERIOD_LABEL,
  providerColor,
  quotaStrip,
  resetLine,
  runwayText,
  yuan,
  type LeftLevel,
  type SpendPeriodKey,
  type SpendReport,
} from "../shared/spend";
import type { TaskSession } from "../shared/types";
import type { ProviderBalance } from "../shared/usage";
import { ProviderIcon } from "./BrandIcon";

const DEEPSEEK_TOP_UP = "https://platform.deepseek.com/top_up";

/** 拿一次额度和花销；打开时、每 5 分钟、任务数变了各拿一次。 */
export function useSpend(sessionCount: number) {
  const [report, setReport] = useState<SpendReport | null>(null);
  const load = useCallback(async (refresh = false) => {
    try {
      const res = await fetch(`/api/spend?balance=1${refresh ? "&refresh=1" : ""}`);
      if (res.ok) setReport((await res.json()) as SpendReport);
    } catch {
      /* 连不上就先不显示 */
    }
  }, []);
  useEffect(() => {
    void load();
    const t = window.setInterval(() => void load(), 5 * 60_000);
    return () => window.clearInterval(t);
  }, [load, sessionCount]);
  return { report, reload: load };
}

/** 一个圆环（可以套两圈）。 */
function Ring(props: {
  readonly size: number;
  readonly rings: ReadonlyArray<{ readonly fill: number; readonly level: LeftLevel }>;
  readonly stroke?: number;
  readonly children?: React.ReactNode;
}) {
  const stroke = props.stroke ?? Math.max(2, Math.round(props.size / 11));
  const gap = Math.max(1, Math.round(stroke / 2));
  return (
    <span className="wb-dial relative inline-grid shrink-0 place-items-center" style={{ width: props.size, height: props.size }}>
      <svg aria-hidden="true" className="absolute inset-0 -rotate-90" height={props.size} viewBox={`0 0 ${props.size} ${props.size}`} width={props.size}>
        {props.rings.map((r, i) => {
          const radius = props.size / 2 - stroke / 2 - i * (stroke + gap);
          const c = 2 * Math.PI * radius;
          return (
            <g key={i}>
              <circle className="wb-dial-track" cx={props.size / 2} cy={props.size / 2} fill="none" r={radius} strokeWidth={stroke} />
              <circle
                className="wb-dial-fill"
                cx={props.size / 2}
                cy={props.size / 2}
                data-level={r.level}
                fill="none"
                r={radius}
                strokeDasharray={`${Math.max(0, Math.min(1, r.fill)) * c} ${c}`}
                strokeLinecap="round"
                strokeWidth={stroke}
              />
            </g>
          );
        })}
      </svg>
      {props.children ? <span className="relative">{props.children}</span> : null}
    </span>
  );
}

function windowRing(w: QuotaWindow, now: number) {
  const left = 100 - effectiveUsed(w, now);
  return { fill: left / 100, level: leftLevel(left) };
}

/** 左下角那一行。 */
export function SpendLine(props: { readonly report: SpendReport | null; readonly onOpen: () => void }) {
  const r = props.report;
  if (!r) return null;
  const rows = quotaStrip(r.quotas, r.balances, r.now);
  const warn = rows.some((x) => x.warn);
  const claude = r.quotas.find((q) => q.provider === "claude");
  const ds = r.balances.find((b): b is Extract<ProviderBalance, { ok: true }> => b.ok && b.provider === "deepseek");
  return (
    <button
      className="press flex w-full items-center gap-2 rounded-lg px-1.5 py-1.5 text-[0.8rem] text-muted hover:bg-fill hover:text-ink"
      data-warn={warn}
      onClick={props.onOpen}
      title="额度和花销"
      type="button"
    >
      <span className="flex -space-x-1">
        {claude ? <Ring rings={claude.windows.slice(0, 2).map((w) => windowRing(w, r.now))} size={16} stroke={2} /> : null}
        {ds ? <Ring rings={[balanceRing(ds.total, r.totals.week.paid, r.now)]} size={16} stroke={2.4} /> : null}
        {!claude && !ds ? <Ring rings={[{ fill: 0, level: "ok" }]} size={16} stroke={2} /> : null}
      </span>
      <span className={`min-w-0 flex-1 truncate text-left ${warn ? "font-medium text-warn" : ""}`}>
        {rows.length > 0 ? rows.map((x) => x.text).join(" · ") : `额度 · 这周花了 ${yuan(r.totals.week.paid)}`}
      </span>
    </button>
  );
}

function useEscape(onClose: () => void) {
  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if (e.key === "Escape") onClose();
    };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, [onClose]);
}

/*
 * 下面这一页照 LimitRing 额度窗口的比例做（它的截图是 680pt 宽的窗口）：
 * 服务名 15px 半粗、说明 11.5px 灰、每档一行 13px「5 小时 … 剩余 82%」、条 5px 通栏、重置时间 11.5px 灰，
 * 卡片内边距 12px、圆角 10px。字号用 px，不跟设置里的字号放大。
 */
const T = { title: 17, name: 15, row: 13, small: 11.5 } as const;

/** 一档额度：一行字 + 一条带颜色的条 + 什么时候重新算。 */
function MeterRow(props: { readonly label: string; readonly right: string; readonly fill: number; readonly level: LeftLevel; readonly note?: string }) {
  return (
    <div className="mt-2.5">
      <div className="flex items-baseline justify-between text-ink" style={{ fontSize: T.row }}>
        <span>{props.label}</span>
        <span className="tabular-nums">{props.right}</span>
      </div>
      <div className="wb-meter mt-1">
        <span data-level={props.level} style={{ width: `${Math.max(0, Math.min(1, props.fill)) * 100}%` }} />
      </div>
      {props.note ? (
        <p className="mt-1 text-muted" style={{ fontSize: T.small }}>
          {props.note}
        </p>
      ) : null}
    </div>
  );
}

function CardHead(props: { readonly provider: "claude" | "openai" | "deepseek"; readonly name: string; readonly tag: string; readonly sub: string; readonly link?: { readonly href: string; readonly text: string } }) {
  return (
    <header>
      <div className="flex items-center gap-1.5">
        <ProviderIcon provider={props.provider} size="mini" />
        <h3 className="font-semibold text-ink" style={{ fontSize: T.name }}>
          {props.name}
        </h3>
        <span className="wb-tag rounded-md px-1.5 py-px font-medium" style={{ fontSize: T.small }}>
          {props.tag}
        </span>
        <span className="flex-1" />
        {props.link ? (
          <a className="inline-flex items-center gap-1 text-muted hover:text-ink" href={props.link.href} rel="noreferrer" style={{ fontSize: T.small }} target="_blank">
            {props.link.text} <ExternalLinkIcon className="size-3" />
          </a>
        ) : null}
      </div>
      <p className="mt-1 text-muted" style={{ fontSize: T.small }}>
        {props.sub}
      </p>
    </header>
  );
}

/** 卡片底下一排小数：「今天 / 这周 / 这个月」。 */
function StatRow(props: { readonly items: ReadonlyArray<{ readonly label: string; readonly value: string }> }) {
  return (
    <div className="mt-3 grid grid-cols-3 gap-2 border-t border-line pt-2.5">
      {props.items.map((it) => (
        <div key={it.label}>
          <p className="text-muted" style={{ fontSize: T.small }}>
            {it.label}
          </p>
          <p className="font-semibold text-ink tabular-nums" style={{ fontSize: T.row }}>
            {it.value}
          </p>
        </div>
      ))}
    </div>
  );
}

function slice(totals: SpendReport["totals"], key: SpendPeriodKey, provider: string) {
  const p = totals[key].byProvider.find((x) => x.provider === provider);
  return p ? (p.paid > 0 ? yuan(p.paid) : p.subValue > 0 ? `相当于 ${yuan(p.subValue)}` : "¥0") : "¥0";
}

function QuotaCard(props: { readonly q: ProviderQuota; readonly r: SpendReport }) {
  const { q, r } = props;
  const now = r.now;
  const provider = q.provider === "codex" ? "openai" : "claude";
  return (
    <article className="wb-card wb-quota-card px-3 py-3">
      <CardHead
        link={{ href: QUOTA_PAGE[q.provider], text: "官方用量页" }}
        name={q.provider === "codex" ? "Codex" : "Claude"}
        provider={provider}
        sub={`${q.provider === "codex" ? "Codex 命令行" : "Claude Code"} · ${quotaAge(q, now)}记下的`}
        tag={q.plan ?? "包月"}
      />
      {q.windows.map((w) => {
        const left = 100 - effectiveUsed(w, now);
        return <MeterRow fill={left / 100} key={w.label} label={w.label} level={leftLevel(left)} note={resetLine(w.resetsAt, now)} right={`剩余 ${left}%`} />;
      })}
      <StatRow
        items={(["today", "week", "month"] as const).map((k) => ({ label: PERIOD_LABEL[k], value: slice(r.totals, k, provider) }))}
      />
    </article>
  );
}

function BalanceCard(props: { readonly b: Extract<ProviderBalance, { ok: true }>; readonly r: SpendReport }) {
  const { b, r } = props;
  const ring = balanceRing(b.total, r.totals.week.paid, r.now);
  const runway = runwayText(b.total, r.totals.week.paid, r.now);
  return (
    <article className="wb-card wb-quota-card px-3 py-3">
      <CardHead
        link={{ href: DEEPSEEK_TOP_UP, text: "去充值" }}
        name="DeepSeek"
        provider="deepseek"
        sub={`官方接口 · ${quotaAge({ provider: "claude", windows: [], updatedAt: b.checkedAt }, r.now)}查的`}
        tag="按量"
      />
      <MeterRow
        fill={ring.fill}
        label="余额"
        level={ring.level}
        note={b.available ? (runway ?? "这周还没花钱") : "余额不够了，DeepSeek 暂时用不了"}
        right={yuan(b.total)}
      />
      <StatRow items={(["today", "week", "month"] as const).map((k) => ({ label: PERIOD_LABEL[k], value: slice(r.totals, k, "deepseek") }))} />
    </article>
  );
}

export function SpendPanel(props: {
  readonly report: SpendReport | null;
  readonly sessions: ReadonlyArray<TaskSession>;
  readonly onReload: (refresh?: boolean) => Promise<void>;
  readonly onClose: () => void;
  readonly onOpenTask: (id: string) => void;
}) {
  useEscape(props.onClose);
  const [periodKey, setPeriod] = useState<SpendPeriodKey>("week");
  const [busy, setBusy] = useState(false);
  const r = props.report;
  const top = costlyTasks(props.sessions, 5);
  const ds = r?.balances.find((b): b is Extract<ProviderBalance, { ok: true }> => b.ok && b.provider === "deepseek");
  const noKey = r?.balances.find((b) => !b.ok && b.reason === "no-key");
  const period = r?.totals[periodKey];
  const total = period ? period.paid : 0;

  return (
    <div className="fixed inset-0 z-50 grid place-items-center p-4">
      <div aria-hidden="true" className="wb-scrim absolute inset-0" onClick={props.onClose} />
      <section aria-label="额度和花销" aria-modal="true" className="wb-menu relative flex max-h-[88vh] w-full max-w-[560px] flex-col rounded-[16px]" role="dialog">
        <header className="flex items-start gap-2 px-4 pt-4 pb-1">
          <div className="min-w-0 flex-1">
            <h2 className="font-semibold text-ink" style={{ fontSize: T.title }}>
              额度和花销
            </h2>
            <p className="mt-0.5 text-muted" style={{ fontSize: T.row }}>
              余额问的是官方，花销是这台电脑记的账。
            </p>
          </div>
          <button
            aria-label="刷新"
            className="press grid size-7 place-items-center rounded-lg text-muted hover:bg-fill hover:text-ink disabled:opacity-50"
            disabled={busy}
            onClick={async () => {
              setBusy(true);
              await props.onReload(true);
              setBusy(false);
            }}
            type="button"
          >
            <RefreshCwIcon className={`size-3.5 ${busy ? "animate-spin" : ""}`} />
          </button>
          <button aria-label="关掉" className="press grid size-7 place-items-center rounded-lg text-muted hover:bg-fill hover:text-ink" onClick={props.onClose} type="button">
            <XIcon className="size-3.5" />
          </button>
        </header>
        <div className="min-h-0 flex-1 overflow-y-auto px-4 pt-2 pb-4">
          {!r ? (
            <p className="py-10 text-center text-muted" style={{ fontSize: T.row }}>
              正在查…
            </p>
          ) : (
            <div className="grid gap-2.5">
              {r.quotas.map((q) => (
                <QuotaCard key={q.provider} q={q} r={r} />
              ))}
              {ds ? <BalanceCard b={ds} r={r} /> : null}
              {noKey ? (
                <p className="px-1 text-muted" style={{ fontSize: T.small }}>
                  DeepSeek 没填 Key，看不到余额。
                </p>
              ) : null}

              {period ? (
                <article className="wb-card wb-quota-card px-3 py-3">
                  <header className="flex items-center gap-2">
                    <h3 className="flex-1 font-semibold text-ink" style={{ fontSize: T.name }}>
                      花销
                    </h3>
                    <div aria-label="看哪段时间" className="flex rounded-md bg-fill p-0.5" role="tablist">
                      {(Object.keys(PERIOD_LABEL) as SpendPeriodKey[]).map((k) => (
                        <button
                          aria-selected={k === periodKey}
                          className={`press rounded-[5px] px-2 py-0.5 ${k === periodKey ? "wb-ws-on font-medium text-ink" : "text-muted hover:text-ink"}`}
                          key={k}
                          onClick={() => setPeriod(k)}
                          role="tab"
                          style={{ fontSize: T.small }}
                          type="button"
                        >
                          {PERIOD_LABEL[k]}
                        </button>
                      ))}
                    </div>
                  </header>
                  <div className="mt-2.5 flex items-baseline justify-between text-ink" style={{ fontSize: T.row }}>
                    <span>{`${PERIOD_LABEL[periodKey]}花出去`}</span>
                    <span className="font-semibold tabular-nums">{yuan(total)}</span>
                  </div>
                  {period.byProvider.length > 0 ? (
                    <>
                      <div aria-hidden="true" className="wb-stack mt-1">
                        {period.byProvider.map((p) => {
                          const sum = total + period.subValue;
                          const v = p.paid + p.subValue;
                          return v > 0 ? <span data-sub={p.paid === 0} key={p.provider} style={{ flexGrow: v / sum, background: providerColor(p.provider) }} /> : null;
                        })}
                      </div>
                      <ul className="mt-2 grid gap-1">
                        {period.byProvider.map((p) => (
                          <li className="flex items-center gap-1.5" key={p.provider} style={{ fontSize: T.small }}>
                            <span aria-hidden="true" className="size-2 shrink-0 rounded-full" style={{ background: providerColor(p.provider) }} />
                            <span className="flex-1 text-ink">{p.label}</span>
                            <span className="text-ink tabular-nums">
                              {p.paid > 0 ? yuan(p.paid) : `包月 · 相当于 ${yuan(p.subValue)}`}
                              {p.subValue > 0 && p.paid > 0 ? <span className="text-muted">{` · 另有包月相当于 ${yuan(p.subValue)}`}</span> : null}
                            </span>
                          </li>
                        ))}
                      </ul>
                      {period.subValue > 0 ? (
                        <p className="mt-1.5 text-muted" style={{ fontSize: T.small }}>
                          斜纹是包月里的活，不另花钱。
                        </p>
                      ) : null}
                    </>
                  ) : (
                    <p className="mt-1 text-muted" style={{ fontSize: T.small }}>
                      {`${PERIOD_LABEL[periodKey]}还没花钱。`}
                    </p>
                  )}
                  {top.length > 0 ? (
                    <div className="mt-3 border-t border-line pt-2">
                      <p className="text-muted" style={{ fontSize: T.small }}>
                        最花钱的几件（点开那条任务）
                      </p>
                      <ul className="mt-1">
                        {top.map((t) => (
                          <li key={t.id}>
                            <button
                              className="press -mx-1.5 flex w-[calc(100%+0.75rem)] items-center gap-3 rounded-md px-1.5 py-1 text-left hover:bg-fill"
                              onClick={() => {
                                props.onClose();
                                props.onOpenTask(t.id);
                              }}
                              style={{ fontSize: T.row }}
                              type="button"
                            >
                              <span className="min-w-0 flex-1 truncate text-ink">{t.title}</span>
                              <span className="shrink-0 text-ink tabular-nums">{t.paid > 0 ? yuan(t.paid) : <span className="text-muted">{`相当于 ${yuan(t.subValue)}`}</span>}</span>
                            </button>
                          </li>
                        ))}
                      </ul>
                    </div>
                  ) : null}
                </article>
              ) : null}
            </div>
          )}
        </div>
      </section>
    </div>
  );
}
