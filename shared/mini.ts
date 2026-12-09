/**
 * 桌面小面板：一条浮在桌面上的小胶囊，平时就是一个输入框，随手派活。
 * 有活在干时显示一行进度；有成果交来时变成礼盒，点一下打开主窗口那条任务。
 * 先说最要紧的：等你拆的礼盒 > 卡住等你的 > 正在干的 > 空着。
 */
import { giftWrapped } from "./reward";
import { relayLine, relaySeats, waitingAnswer, type SeatKey } from "./relay-view";
import type { AgentRole, TaskSession } from "./types";

export type MiniView =
  | { readonly kind: "idle" }
  | { readonly kind: "gift"; readonly id: string; readonly title: string; readonly more: number }
  | { readonly kind: "stuck"; readonly id: string; readonly title: string; readonly text: string; readonly asking: boolean }
  | { readonly kind: "working"; readonly id: string; readonly title: string; readonly text: string; readonly more: number; readonly seat: SeatKey };

export function miniView(
  sessions: ReadonlyArray<TaskSession>,
  roles: ReadonlyArray<AgentRole>,
  now: number,
  gifts: { readonly opened: ReadonlySet<string>; readonly since: number; readonly enabled: boolean },
): MiniView {
  const recent = [...sessions].filter((s) => !s.archived).sort((a, b) => b.updatedAt - a.updatedAt);
  const running = recent.filter((s) => s.status === "running");
  const giftList = gifts.enabled ? recent.filter((s) => giftWrapped(s, gifts.opened, gifts.since)) : [];
  if (giftList[0]) return { kind: "gift", id: giftList[0].id, title: giftList[0].title, more: giftList.length - 1 + running.length };
  const stuck = recent.find((s) => s.status === "paused" || (s.status === "done" && waitingAnswer(s)));
  if (stuck && stuck.updatedAt > now - 24 * 60 * 60 * 1000) {
    return { kind: "stuck", id: stuck.id, title: stuck.title, text: stuck.status === "paused" ? "卡住了，等你说怎么改" : "开工前想先问你一句", asking: stuck.status !== "paused" };
  }
  const first = running[0];
  if (first) {
    const seat = relaySeats({ roles, session: first }).find((s) => s.state === "active")?.key ?? "lead";
    return { kind: "working", id: first.id, title: first.title, text: relayLine(first, sessions, roles, now).text, more: running.length - 1, seat };
  }
  return { kind: "idle" };
}

/** 小面板窗口的大小：胶囊四周留一点地方画阴影。 */
export const MINI_SIZE = { width: 380, height: 76 } as const;

export interface MiniState {
  readonly x?: number;
  readonly y?: number;
  readonly hidden?: boolean;
}

interface Area {
  readonly x: number;
  readonly y: number;
  readonly width: number;
  readonly height: number;
}

/**
 * 小面板放哪：上次拖到的地方（还在某块屏幕里才算数，换了显示器就不会跑到看不见的地方）；
 * 没有就放主屏幕底部正中，离 Dock 留一点空。
 */
export function miniPlacement(saved: MiniState, areas: ReadonlyArray<Area>, primary: Area): { x: number; y: number } {
  const { width, height } = MINI_SIZE;
  if (typeof saved.x === "number" && typeof saved.y === "number") {
    const cx = saved.x + width / 2;
    const cy = saved.y + height / 2;
    const inside = areas.find((a) => cx >= a.x && cx <= a.x + a.width && cy >= a.y && cy <= a.y + a.height);
    if (inside) {
      return {
        x: Math.round(Math.min(Math.max(saved.x, inside.x), inside.x + inside.width - width)),
        y: Math.round(Math.min(Math.max(saved.y, inside.y), inside.y + inside.height - height)),
      };
    }
  }
  return { x: Math.round(primary.x + (primary.width - width) / 2), y: Math.round(primary.y + primary.height - height - 12) };
}
