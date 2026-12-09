/**
 * 让人想接着派活的几样小东西（都能在设置里关掉）：
 * - 连着几天的小火苗（侧边栏底部那行，点开看全部）
 * - 徽章墙：平时藏着，拿到一枚时从底下弹一下
 * - 三位 AI 的等级
 * - 每周一的上周战报，能存成图片
 * 数字一律是真的：收下几个、真用时、真花费，不估「省了多少」。
 */
import {
  BrainIcon,
  ClockIcon,
  FlagIcon,
  FlameIcon,
  GemIcon,
  LayersIcon,
  MoonIcon,
  SparklesIcon,
  SunIcon,
  TrophyIcon,
  XIcon,
  ZapIcon,
  type LucideIcon,
} from "lucide-react";
import { useEffect, useMemo, useRef, useState } from "react";

import { BADGES, earnedBadges, seatLevels, streakOf, weeklyReport, type Badge, type SeatLevel, type WeeklyReport } from "../shared/play";
import type { SeatKey } from "../shared/relay-view";
import type { AgentRole, TaskSession } from "../shared/types";
import { ProviderIcon } from "./BrandIcon";
import { playChime } from "./chime";
import { PROVIDER } from "./RelayBar";
import { WardrobeSection } from "./Wardrobe";
import type { Wardrobe } from "../shared/wardrobe";

export const BADGE_ICON: Record<Badge["icon"], LucideIcon> = {
  flag: FlagIcon,
  flame: FlameIcon,
  sparkles: SparklesIcon,
  gem: GemIcon,
  trophy: TrophyIcon,
  clock: ClockIcon,
  moon: MoonIcon,
  sun: SunIcon,
  layers: LayersIcon,
  zap: ZapIcon,
  brain: BrainIcon,
};

export const SEAT_NAME: Record<SeatKey, string> = { lead: "Claude", deepseek: "DeepSeek", codex: "Codex" };

/** 「2 小时 5 分」「12 分钟」「40 秒」 */
export function spanText(ms: number): string {
  const min = Math.round(ms / 60_000);
  if (ms < 60_000) return `${Math.max(1, Math.round(ms / 1000))} 秒`;
  if (min < 60) return `${min} 分钟`;
  const h = Math.floor(min / 60);
  return min % 60 ? `${h} 小时 ${min % 60} 分` : `${h} 小时`;
}

/** 侧边栏底部那行里的小火苗：今天收下过就亮，没收下就灰着（这串还在，今天收下一个就接上）。 */
export function StreakFlame(props: { readonly sessions: ReadonlyArray<TaskSession> }) {
  const s = streakOf(props.sessions);
  if (s.days === 0) return null;
  return (
    <span
      className="wb-flame inline-flex items-center gap-0.5 tabular-nums"
      data-today={s.today}
      title={s.today ? `连着 ${s.days} 天都收下过活` : `连着 ${s.days} 天了，今天收下一个就接上`}
    >
      <FlameIcon aria-hidden="true" className="size-3.5" fill={s.today ? "currentColor" : "none"} />
      {s.days}
    </span>
  );
}

/** 点侧边栏那行打开：火苗、三位的等级、徽章墙、看上周战报。 */
export function PlayPanel(props: {
  readonly sessions: ReadonlyArray<TaskSession>;
  readonly roles: ReadonlyArray<AgentRole>;
  readonly onClose: () => void;
  readonly onOpenReport: (report: WeeklyReport) => void;
  readonly wardrobe?: Wardrobe;
  readonly sound?: boolean;
  /** 接上了 Codex 才摆它的等级。 */
  readonly hasCodex?: boolean;
}) {
  const streak = streakOf(props.sessions);
  const levels = seatLevels(props.sessions, props.roles);
  const earned = earnedBadges(props.sessions, props.roles);
  const report = weeklyReport(props.sessions, props.roles);
  useEscape(props.onClose);

  return (
    <div className="fixed inset-0 z-50 grid place-items-center p-4">
      <div aria-hidden="true" className="wb-scrim absolute inset-0" onClick={props.onClose} />
      <section aria-label="你的进度" aria-modal="true" className="wb-menu relative flex max-h-[86vh] w-full max-w-[520px] flex-col rounded-[20px]" role="dialog">
        <header className="flex items-start gap-3 px-5 pt-5 pb-2">
          <div className="min-w-0 flex-1">
            <h2 className="text-[1.05rem] font-semibold text-ink">你的进度</h2>
            <p className="t-caption mt-0.5 text-muted">都是真数：你收下的活、它们真干的时间。收下的越多，盲盒越多。</p>
          </div>
          <button aria-label="关掉" className="press grid size-8 place-items-center rounded-lg text-muted hover:bg-fill hover:text-ink" onClick={props.onClose} type="button">
            <XIcon className="size-4" />
          </button>
        </header>
        <div className="min-h-0 flex-1 overflow-y-auto px-5 pb-5">
          <div className="flex items-center gap-3 rounded-2xl bg-fill px-4 py-3">
            <span className="wb-flame grid size-10 place-items-center rounded-full bg-elevated" data-today={streak.today}>
              <FlameIcon aria-hidden="true" className="size-5" fill={streak.days > 0 && streak.today ? "currentColor" : "none"} />
            </span>
            <div className="min-w-0 flex-1">
              <p className="text-[0.933rem] font-semibold text-ink tabular-nums">
                {streak.days > 0 ? `连着 ${streak.days} 天` : "今天还没开张"}
              </p>
              <p className="t-caption text-muted">
                {streak.days === 0 ? "收下一个活，小火苗就点起来" : streak.today ? "今天收下过了" : "今天收下一个就接上"}
                {streak.best > 1 ? ` · 最长 ${streak.best} 天` : ""}
              </p>
            </div>
          </div>

          <WardrobeSection sessions={props.sessions} sound={props.sound !== false} wardrobe={props.wardrobe} />

          <h3 className="t-caption mt-4 mb-1.5 font-medium text-muted">它们的等级</h3>
          <ul className="space-y-1.5">
            {(Object.keys(SEAT_NAME) as SeatKey[]).filter((k) => k !== "codex" || props.hasCodex || levels.codex.done > 0).map((k) => (
              <SeatRow key={k} level={levels[k]} seat={k} />
            ))}
          </ul>

          <h3 className="t-caption mt-4 mb-1.5 font-medium text-muted">
            {`徽章 · ${earned.size}/${BADGES.length}`}
          </h3>
          <ul className="grid grid-cols-4 gap-1.5 sm:grid-cols-4">
            {BADGES.map((b) => {
              const Icon = BADGE_ICON[b.icon];
              const got = earned.has(b.id);
              return (
                <li className="wb-badge" data-got={got} key={b.id} title={got ? `${b.name}：${b.how}` : `还没拿到：${b.how}`}>
                  <span className="wb-badge-icon">
                    <Icon aria-hidden="true" className="size-4" />
                  </span>
                  <span className="mt-1 text-[0.733rem] leading-tight font-medium">{b.name}</span>
                  <span className="t-caption mt-0.5 leading-tight text-muted">{got ? "拿到了" : b.how}</span>
                </li>
              );
            })}
          </ul>

          {report ? (
            <button
              className="press mt-4 w-full rounded-xl bg-accent px-3 py-2 text-[0.867rem] font-semibold text-accent-ink"
              onClick={() => props.onOpenReport(report)}
              type="button"
            >
              看上周战报
            </button>
          ) : null}
        </div>
      </section>
    </div>
  );
}

function SeatRow(props: { readonly seat: SeatKey; readonly level: SeatLevel }) {
  const l = props.level;
  return (
    <li className="flex items-center gap-3 rounded-xl px-1 py-1">
      <span className="wb-seat-avatar relative grid size-9 place-items-center" data-level={l.level}>
        <ProviderIcon provider={PROVIDER[props.seat]} size="xs" />
      </span>
      <div className="min-w-0 flex-1">
        <p className="flex items-baseline gap-1.5 text-[0.867rem] text-ink">
          <span className="font-semibold">{SEAT_NAME[props.seat]}</span>
          <span className="wb-lv">Lv.{l.level}</span>
          <span className="text-muted">{l.title}</span>
          <span className="t-caption ml-auto tabular-nums text-muted">{`干完 ${l.done} 块`}</span>
        </p>
        <div aria-hidden="true" className="wb-xp mt-1" style={{ height: 4 }}>
          <span className="block h-full rounded-full bg-accent" style={{ width: `${Math.round(l.progress * 100)}%` }} />
        </div>
        <p className="t-caption mt-0.5 text-muted">{l.toNext ? `再干 ${l.toNext} 块升级` : "满级了"}</p>
      </div>
    </li>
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

/* ---------------- 拿到徽章、AI 升级时弹一下 ---------------- */

interface Toast {
  readonly key: string;
  readonly kicker: string;
  readonly title: string;
  readonly sub: string;
  readonly icon: React.ReactNode;
}

const BADGES_SEEN = "wb.badges.seen";
const LEVELS_SEEN = "wb.levels.seen";

function readJson<T>(key: string): T | null {
  try {
    const raw = window.localStorage.getItem(key);
    return raw ? (JSON.parse(raw) as T) : null;
  } catch {
    return null;
  }
}

/**
 * 和上次看到的比：多了的徽章、升了级的 AI 一个个从底下弹出来。
 * 第一次（装好这版）只把现在的记下来，不一口气弹一堆。
 */
export function PlayToasts(props: {
  readonly sessions: ReadonlyArray<TaskSession>;
  readonly roles: ReadonlyArray<AgentRole>;
  readonly enabled: boolean;
  readonly sound: boolean;
}) {
  const [queue, setQueue] = useState<Toast[]>([]);
  const earned = useMemo(() => [...earnedBadges(props.sessions, props.roles)].sort(), [props.sessions, props.roles]);
  const levels = useMemo(() => seatLevels(props.sessions, props.roles), [props.sessions, props.roles]);
  const timer = useRef<number | undefined>(undefined);

  useEffect(() => {
    if (!props.enabled) return;
    const seenBadges = readJson<string[]>(BADGES_SEEN);
    const seenLevels = readJson<Partial<Record<SeatKey, number>>>(LEVELS_SEEN);
    const nowLevels = Object.fromEntries((Object.keys(levels) as SeatKey[]).map((k) => [k, levels[k].level]));
    const fresh: Toast[] = [];
    if (seenBadges) {
      for (const id of earned) {
        if (seenBadges.includes(id)) continue;
        const b = BADGES.find((x) => x.id === id);
        if (!b) continue;
        const Icon = BADGE_ICON[b.icon];
        fresh.push({ key: `b-${id}`, kicker: "拿到一枚徽章", title: b.name, sub: b.how, icon: <Icon className="size-5" /> });
      }
    }
    if (seenLevels) {
      for (const k of Object.keys(levels) as SeatKey[]) {
        const before = seenLevels[k] ?? 1;
        if (levels[k].level > before) {
          fresh.push({
            key: `l-${k}-${levels[k].level}`,
            kicker: `${SEAT_NAME[k]} 升级了`,
            title: `Lv.${levels[k].level} ${levels[k].title}`,
            sub: `一共干完 ${levels[k].done} 块活`,
            icon: <ProviderIcon provider={PROVIDER[k]} size="xs" />,
          });
        }
      }
    }
    try {
      window.localStorage.setItem(BADGES_SEEN, JSON.stringify(earned));
      window.localStorage.setItem(LEVELS_SEEN, JSON.stringify(nowLevels));
    } catch {
      // 存不了就下次再弹。
    }
    if (fresh.length > 0) setQueue((q) => [...q, ...fresh.filter((f) => !q.some((x) => x.key === f.key))]);
  }, [earned, levels, props.enabled]);

  const current = queue[0] ?? null;
  useEffect(() => {
    if (!current) return;
    if (props.sound) playChime("badge");
    timer.current = window.setTimeout(() => setQueue((q) => q.slice(1)), 3600);
    return () => window.clearTimeout(timer.current);
  }, [current?.key]); // eslint-disable-line react-hooks/exhaustive-deps

  if (!current || !props.enabled) return null;
  return (
    <div aria-live="polite" className="wb-toast-wrap" role="status">
      <button className="wb-toast" key={current.key} onClick={() => setQueue((q) => q.slice(1))} type="button">
        <span className="wb-badge-icon" data-got="true">
          {current.icon}
        </span>
        <span className="min-w-0 flex-1 text-left">
          <span className="block text-[0.733rem] font-medium text-accent">{current.kicker}</span>
          <span className="block text-[0.933rem] font-semibold text-ink">{current.title}</span>
          <span className="t-caption block text-muted">{current.sub}</span>
        </span>
      </button>
    </div>
  );
}

/* ---------------- 每周一的上周战报 ---------------- */

const REPORT_SEEN = "wb.report.seen";

/** 每周第一次打开时自动出来一次（上周收下过活才有）。 */
export function useWeeklyReport(
  sessions: ReadonlyArray<TaskSession>,
  roles: ReadonlyArray<AgentRole>,
  enabled: boolean,
): [WeeklyReport | null, (r: WeeklyReport | null) => void] {
  const [shown, setShown] = useState<WeeklyReport | null>(null);
  const checked = useRef(false);
  useEffect(() => {
    if (!enabled || checked.current || sessions.length === 0) return;
    checked.current = true;
    const r = weeklyReport(sessions, roles);
    if (!r) return;
    let seen: string | null = null;
    try {
      seen = window.localStorage.getItem(REPORT_SEEN);
    } catch {
      // 读不到就当没看过。
    }
    if (seen === String(r.weekStart)) return;
    setShown(r);
  }, [sessions, roles, enabled]);
  const set = (r: WeeklyReport | null) => {
    if (!r && shown) {
      try {
        window.localStorage.setItem(REPORT_SEEN, String(shown.weekStart));
      } catch {
        // 存不了下次再出来一次，也没关系。
      }
    }
    setShown(r);
  };
  return [shown, set];
}

export interface ReportLine {
  readonly label: string;
  readonly value: string;
}

/** 战报上那几格：收下几个、替你干了多久、花了多少、一次过、稀有礼盒。 */
export function reportLines(r: WeeklyReport): ReportLine[] {
  const lines: ReportLine[] = [
    { label: "收下", value: `${r.cleared} 个` },
    { label: "它们替你干了", value: spanText(r.workMs) },
    { label: "花了", value: r.costCny > 0 ? `¥${r.costCny < 1 ? r.costCny.toFixed(2) : r.costCny.toFixed(1)}` : "包月内" },
    { label: "一次过", value: `${r.perfect} 个` },
  ];
  if (r.gold + r.rainbow > 0) lines.push({ label: "稀有礼盒", value: [r.rainbow ? `彩虹 ${r.rainbow}` : "", r.gold ? `金色 ${r.gold}` : ""].filter(Boolean).join(" · ") });
  if (r.streak > 1) lines.push({ label: "连着", value: `${r.streak} 天` });
  return lines;
}

export function WeeklyReportCard(props: {
  readonly report: WeeklyReport;
  readonly onClose: () => void;
  readonly onOpenTask?: (id: string) => void;
}) {
  const r = props.report;
  const lines = reportLines(r);
  const [saved, setSaved] = useState<string | null>(null);
  useEscape(props.onClose);

  return (
    <div className="fixed inset-0 z-50 grid place-items-center p-4">
      <div aria-hidden="true" className="wb-scrim absolute inset-0" onClick={props.onClose} />
      <section aria-label="上周战报" aria-modal="true" className="wb-report relative w-full max-w-[400px] rounded-[24px] p-5" role="dialog">
        <button aria-label="关掉" className="press absolute top-3 right-3 grid size-8 place-items-center rounded-lg text-muted hover:bg-fill hover:text-ink" onClick={props.onClose} type="button">
          <XIcon className="size-4" />
        </button>
        <p className="text-[0.8rem] font-medium text-accent">上周战报</p>
        <h2 className="mt-0.5 text-[1.333rem] font-bold text-ink">{r.range}</h2>
        <dl className="mt-4 grid grid-cols-2 gap-2">
          {lines.map((l) => (
            <div className="rounded-2xl bg-fill px-3 py-2.5" key={l.label}>
              <dt className="t-caption text-muted">{l.label}</dt>
              <dd className="mt-0.5 text-[1.05rem] font-semibold text-ink tabular-nums">{l.value}</dd>
            </div>
          ))}
        </dl>
        {r.mvp ? (
          <div className="mt-3 flex items-center gap-3 rounded-2xl bg-fill px-3 py-2.5">
            <ProviderIcon provider={PROVIDER[r.mvp.seat]} size="xs" />
            <div className="min-w-0 flex-1">
              <p className="t-caption text-muted">本周最忙</p>
              <p className="text-[0.933rem] font-semibold text-ink">
                {`${SEAT_NAME[r.mvp.seat]} · 干了 ${r.mvp.pieces} 块`}
              </p>
            </div>
          </div>
        ) : null}
        {r.best ? (
          <button
            className="press mt-2 flex w-full items-center gap-3 rounded-2xl bg-fill px-3 py-2.5 text-left"
            disabled={!props.onOpenTask}
            onClick={() => {
              props.onOpenTask?.(r.best!.id);
              props.onClose();
            }}
            type="button"
          >
            <TrophyIcon aria-hidden="true" className="size-5 shrink-0 text-[#d39400]" />
            <div className="min-w-0 flex-1">
              <p className="t-caption text-muted">{`最好的一件 · ${r.best.why}`}</p>
              <p className="truncate text-[0.933rem] font-semibold text-ink">{r.best.title}</p>
            </div>
          </button>
        ) : null}
        <div className="mt-4 flex gap-2">
          <button
            className="press flex-1 rounded-xl bg-fill px-3 py-2 text-[0.867rem] font-medium text-ink"
            onClick={async () => {
              const ok = await saveReportImage(r);
              setSaved(ok ? "存好了" : "没存成，再试一次");
            }}
            type="button"
          >
            {saved ?? "存成图片"}
          </button>
          <button className="press flex-1 rounded-xl bg-accent px-3 py-2 text-[0.867rem] font-semibold text-accent-ink" onClick={props.onClose} type="button">
            知道了
          </button>
        </div>
      </section>
    </div>
  );
}

/** 画一张 1080×1350 的战报图片，下载下来好发朋友圈、小红书。 */
async function saveReportImage(r: WeeklyReport): Promise<boolean> {
  try {
    const W = 1080;
    const H = 1350;
    const canvas = document.createElement("canvas");
    canvas.width = W;
    canvas.height = H;
    const g = canvas.getContext("2d");
    if (!g) return false;
    const font = `-apple-system, "PingFang SC", "Helvetica Neue", sans-serif`;
    const bg = g.createLinearGradient(0, 0, W, H);
    bg.addColorStop(0, "#1b1f3b");
    bg.addColorStop(0.55, "#2b1d4f");
    bg.addColorStop(1, "#4a2366");
    g.fillStyle = bg;
    g.fillRect(0, 0, W, H);
    // 几颗星点
    for (let i = 0; i < 40; i += 1) {
      g.fillStyle = `rgba(255,255,255,${0.15 + ((i * 37) % 10) / 30})`;
      g.beginPath();
      g.arc((i * 263) % W, (i * 151) % 520, 2 + (i % 3), 0, Math.PI * 2);
      g.fill();
    }
    g.fillStyle = "#ffcc4d";
    g.font = `600 40px ${font}`;
    g.fillText("AI 工作台 · 上周战报", 90, 150);
    g.fillStyle = "#ffffff";
    g.font = `700 76px ${font}`;
    g.fillText(r.range, 90, 250);

    const lines = reportLines(r);
    const cellW = (W - 180 - 30) / 2;
    lines.forEach((l, i) => {
      const x = 90 + (i % 2) * (cellW + 30);
      const y = 320 + Math.floor(i / 2) * 190;
      g.fillStyle = "rgba(255,255,255,0.09)";
      roundRect(g, x, y, cellW, 160, 32);
      g.fill();
      g.fillStyle = "rgba(255,255,255,0.7)";
      g.font = `500 34px ${font}`;
      g.fillText(l.label, x + 36, y + 60);
      g.fillStyle = "#ffffff";
      g.font = `700 56px ${font}`;
      g.fillText(l.value, x + 36, y + 128);
    });
    let y = 320 + Math.ceil(lines.length / 2) * 190 + 20;
    if (r.mvp) {
      g.fillStyle = "rgba(255,255,255,0.7)";
      g.font = `500 34px ${font}`;
      g.fillText("本周最忙", 90, y + 30);
      g.fillStyle = "#ffffff";
      g.font = `700 50px ${font}`;
      g.fillText(`${SEAT_NAME[r.mvp.seat]} · 干了 ${r.mvp.pieces} 块`, 90, y + 95);
      y += 140;
    }
    if (r.best && y < H - 200) {
      g.fillStyle = "rgba(255,255,255,0.7)";
      g.font = `500 34px ${font}`;
      g.fillText(`最好的一件 · ${r.best.why}`, 90, y + 30);
      g.fillStyle = "#ffcc4d";
      g.font = `700 46px ${font}`;
      g.fillText(clip(g, r.best.title, W - 180), 90, y + 92);
    }
    g.fillStyle = "rgba(255,255,255,0.5)";
    g.font = `500 30px ${font}`;
    g.fillText("一句话，三位 AI 接力把它做出来", 90, H - 90);

    const blob = await new Promise<Blob | null>((res) => canvas.toBlob(res, "image/png"));
    if (!blob) return false;
    const url = URL.createObjectURL(blob);
    const a = document.createElement("a");
    a.href = url;
    a.download = `AI 工作台战报 ${r.range.replace(/\s/g, "")}.png`;
    document.body.appendChild(a);
    a.click();
    a.remove();
    window.setTimeout(() => URL.revokeObjectURL(url), 4000);
    return true;
  } catch {
    return false;
  }
}

function roundRect(g: CanvasRenderingContext2D, x: number, y: number, w: number, h: number, r: number) {
  g.beginPath();
  g.moveTo(x + r, y);
  g.arcTo(x + w, y, x + w, y + h, r);
  g.arcTo(x + w, y + h, x, y + h, r);
  g.arcTo(x, y + h, x, y, r);
  g.arcTo(x, y, x + w, y, r);
  g.closePath();
}

function clip(g: CanvasRenderingContext2D, text: string, max: number): string {
  if (g.measureText(text).width <= max) return text;
  let t = text;
  while (t.length > 1 && g.measureText(`${t}…`).width > max) t = t.slice(0, -1);
  return `${t}…`;
}
