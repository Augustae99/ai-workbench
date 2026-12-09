/**
 * 品牌套装的吉祥物：穿着小鲸鱼 / 小怪物 / 花结 / 星星套装时，住在页面右下角。
 * 跟着工作台的状态换动作和说的话：
 *   空闲 → 慢慢晃；你在输入框打字 → 探头听；有活在做 → 干活的样子；
 *   刚交来一份结果 → 欢呼、喷彩纸；卡住了 → 摇头。
 * 只是装饰：不挡点、不抢焦点；减少动态效果时静止；窄窗口和手机上不出现。
 */
import { useEffect, useRef, useState } from "react";

import type { TaskSession } from "../shared/types";
import type { MascotLines, Skin } from "../shared/wardrobe";
import { LogoArt } from "./LogoArt";

export type MascotMood = keyof MascotLines;

/** 只看状态能算出来的（打字、刚交来另外算）。 */
export function baseMood(sessions: ReadonlyArray<TaskSession>): MascotMood {
  if (sessions.some((s) => s.status === "running")) return "working";
  const latest = [...sessions].filter((s) => !s.archived).sort((a, b) => b.updatedAt - a.updatedAt)[0];
  if (latest && latest.status === "paused") return "stuck";
  return "idle";
}

const STATE: Record<MascotMood, "idle" | "working" | "waiting" | "error"> = {
  idle: "idle",
  typing: "waiting",
  working: "working",
  done: "idle",
  stuck: "error",
};

export function SuitMascot(props: { readonly skin: Skin; readonly sessions: ReadonlyArray<TaskSession> }) {
  const { skin } = props;
  const base = baseMood(props.sessions);
  const [typing, setTyping] = useState(false);
  const [done, setDone] = useState(false);
  const [bubble, setBubble] = useState<string | null>(null);
  const prev = useRef<Map<string, string> | null>(null);
  const timers = useRef<{ typing?: number; done?: number; bubble?: number }>({});

  // 你在输入框里打字：探头听一会儿。
  useEffect(() => {
    const onInput = (e: Event) => {
      if (!(e.target instanceof HTMLTextAreaElement)) return;
      setTyping(true);
      window.clearTimeout(timers.current.typing);
      timers.current.typing = window.setTimeout(() => setTyping(false), 1800);
    };
    document.addEventListener("input", onInput);
    return () => document.removeEventListener("input", onInput);
  }, []);

  // 有一份结果刚交来（在做 → 等你收下）：欢呼一下。
  useEffect(() => {
    const now = new Map(props.sessions.map((s) => [s.id, s.status] as const));
    const before = prev.current;
    prev.current = now;
    if (!before) return;
    const arrived = props.sessions.some((s) => s.status === "waiting_approval" && before.get(s.id) === "running");
    if (!arrived) return;
    setDone(true);
    window.clearTimeout(timers.current.done);
    timers.current.done = window.setTimeout(() => setDone(false), 4200);
  }, [props.sessions]);

  const mood: MascotMood = done ? "done" : typing ? "typing" : base;

  // 换了动作就说一句，几秒后收起；空闲时不说话（点它才说）。
  useEffect(() => {
    if (mood === "idle") return;
    setBubble(skin.lines?.[mood] ?? null);
    window.clearTimeout(timers.current.bubble);
    timers.current.bubble = window.setTimeout(() => setBubble(null), mood === "typing" ? 2200 : 4500);
  }, [mood, skin]);

  useEffect(
    () => () => {
      const t = timers.current;
      window.clearTimeout(t.typing);
      window.clearTimeout(t.done);
      window.clearTimeout(t.bubble);
    },
    [],
  );

  if (!skin.mascot) return null;
  return (
    <div className="wb-mascot" data-mascot={skin.mascot} data-mood={mood}>
      {bubble ? (
        <p className="wb-mascot-bubble" key={bubble} role="status">
          {bubble}
        </p>
      ) : null}
      <button
        aria-label={`${skin.name}的吉祥物，点一下听它说话`}
        className="wb-mascot-body"
        onClick={() => {
          setBubble(skin.lines?.[mood] ?? null);
          window.clearTimeout(timers.current.bubble);
          timers.current.bubble = window.setTimeout(() => setBubble(null), 3500);
        }}
        type="button"
      >
        <span aria-hidden="true" className="wb-mascot-fx">
          {Array.from({ length: 6 }, (_, i) => (
            <i key={i} style={{ ["--i" as string]: i }} />
          ))}
        </span>
        <LogoArt kind={skin.mascot} px={78} state={STATE[mood]} />
      </button>
    </div>
  );
}
