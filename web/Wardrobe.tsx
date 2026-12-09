/**
 * 装扮盲盒：「你的进度」里的一块（盲盒 + 收集册），和拆盲盒的那一下。
 * 规则在 shared/wardrobe.ts；抽哪套由工作台那边定，这里只负责好看。
 */
import { CheckIcon, GiftIcon, LockIcon, SparklesIcon } from "lucide-react";
import { useEffect, useMemo, useRef, useState } from "react";

import type { TaskSession } from "../shared/types";
import {
  albumOf,
  boxStatus,
  EMPTY_WARDROBE,
  newSkins,
  SKIN_BY_ID,
  SKIN_TIER_NAME,
  SKINS,
  TASKS_PER_BOX,
  type Skin,
  type Wardrobe,
} from "../shared/wardrobe";
import { playChime } from "./chime";

const KNOWN = "wb.wardrobe.known";

async function post(path: string, body: unknown = {}): Promise<{ ok: boolean; message?: string; skin?: string }> {
  try {
    const res = await fetch(path, { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify(body) });
    return (await res.json()) as { ok: boolean; message?: string; skin?: string };
  } catch {
    return { ok: false, message: "没连上工作台，等一下再试。" };
  }
}

function reducedMotion(): boolean {
  return typeof window !== "undefined" && window.matchMedia?.("(prefers-reduced-motion: reduce)").matches === true;
}

/** 这个版本新上、还没在收集册里看过的；看过一次就记下。第一次打开不标（全是新的，没意义）。 */
function useFreshSkins(): ReadonlySet<string> {
  return useMemo(() => {
    let known: string[] = [];
    try {
      known = JSON.parse(localStorage.getItem(KNOWN) ?? "[]") as string[];
    } catch {
      known = [];
    }
    const fresh = new Set(newSkins(Array.isArray(known) ? known : []).map((s) => s.id));
    try {
      localStorage.setItem(KNOWN, JSON.stringify(SKINS.map((s) => s.id)));
    } catch {
      // 记不下就下次再标。
    }
    return fresh;
  }, []);
}

function Swatch(props: { readonly skin: Skin; readonly owned: boolean; readonly size?: number }) {
  const size = props.size ?? 40;
  const { skin } = props;
  return (
    <span
      aria-hidden="true"
      className="wb-skin-swatch grid shrink-0 place-items-center rounded-xl"
      style={{
        width: size,
        height: size,
        fontSize: Math.round(size * 0.42),
        ["--sw-l" as string]: skin.light.accent,
        ["--sw-d" as string]: skin.dark.accent,
        ["--sw-bl" as string]: skin.icon.from,
        ["--sw-bd" as string]: skin.icon.to,
      }}
    >
      {props.owned ? skin.accessory : <LockIcon className="size-3.5 text-muted" />}
    </span>
  );
}

export function WardrobeSection(props: {
  readonly sessions: ReadonlyArray<TaskSession>;
  readonly wardrobe?: Wardrobe;
  readonly sound: boolean;
}) {
  const w = props.wardrobe ?? EMPTY_WARDROBE;
  const st = boxStatus(props.sessions, w);
  const album = albumOf(w);
  const fresh = useFreshSkins();
  const [opening, setOpening] = useState(false);
  const [error, setError] = useState<string | null>(null);

  const wear = async (id: string) => {
    setError(null);
    const r = await post("/api/wardrobe/wear", { id });
    if (!r.ok) setError(r.message ?? "没换成。");
  };

  return (
    <section aria-label="装扮" className="mt-4">
      <h3 className="t-caption mb-1.5 flex items-baseline font-medium text-muted">
        <span>
          {`装扮 · ${w.owned.length}/${SKINS.length}`}
        </span>
        {w.wearing ? (
          <button className="press ml-auto text-accent hover:underline" onClick={() => void wear("")} type="button">
            换回默认
          </button>
        ) : null}
      </h3>

      <div className="flex items-center gap-3 rounded-2xl bg-fill px-4 py-3">
        <span className="wb-blindbox grid size-11 shrink-0 place-items-center rounded-xl">
          <GiftIcon aria-hidden="true" className="size-5" />
        </span>
        <div className="min-w-0 flex-1">
          <p className="text-[0.933rem] font-semibold text-ink">
            {st.boxes > 0 ? `有 ${st.boxes} 个盲盒` : st.left === 0 ? "全都集齐了" : "盲盒"}
          </p>
          <p className="t-caption text-muted">
            {st.left === 0
              ? "下一季上新时，这里会再出盲盒"
              : st.toNext === null
                ? "剩下的都在盒子里了"
                : `每收下 ${TASKS_PER_BOX} 个结果攒一个 · 还差 ${st.toNext} 个`}
          </p>
        </div>
        {st.boxes > 0 ? (
          <button
            className="press shrink-0 rounded-full bg-accent px-3.5 py-1.5 text-[0.867rem] font-semibold text-accent-ink"
            onClick={() => setOpening(true)}
            type="button"
          >
            拆一个
          </button>
        ) : null}
      </div>
      {error ? <p className="t-caption mt-1 text-danger">{error}</p> : null}

      {album.map(({ season, skins }) => (
        <div className="mt-2" key={season.id}>
          <p className="t-caption mb-1 text-muted">{season.name}</p>
          <ul className="grid grid-cols-3 gap-1.5 sm:grid-cols-4">
            {skins.map(({ skin, owned }) => {
              const wearing = w.wearing === skin.id;
              return (
                <li key={skin.id}>
                  <button
                    aria-label={owned ? (wearing ? `${skin.name}，正穿着` : `换上${skin.name}`) : `${skin.name}，还没抽到`}
                    className="wb-skin-cell press flex w-full flex-col items-center rounded-xl px-1 py-2 text-center enabled:hover:bg-fill"
                    data-owned={owned}
                    data-wearing={wearing}
                    disabled={!owned || wearing}
                    onClick={() => void wear(skin.id)}
                    type="button"
                  >
                    <Swatch owned={owned} skin={skin} />
                    <span className={`mt-1 text-[0.8rem] leading-tight font-medium ${owned ? "text-ink" : "text-muted"}`}>
                      {owned ? skin.name : "？？？"}
                    </span>
                    <span className="wb-skin-tier t-caption leading-tight" data-tier={skin.tier}>
                      {wearing ? "穿着" : SKIN_TIER_NAME[skin.tier]}
                      {fresh.has(skin.id) ? " · 新到" : ""}
                    </span>
                  </button>
                </li>
              );
            })}
          </ul>
        </div>
      ))}

      {opening ? <BlindBoxOpen onClose={() => setOpening(false)} previous={w.wearing} sound={props.sound} /> : null}
    </section>
  );
}

/** 拆盲盒：晃一晃 → 弹开 → 亮出抽到的那套（已经顺手换上了）。 */
function BlindBoxOpen(props: { readonly previous?: string; readonly sound: boolean; readonly onClose: () => void }) {
  const [state, setState] = useState<"idle" | "shaking" | "open">("idle");
  // 拆之前穿的那套（拆开后会自动换上新的，这里要记住原来的）。
  const [previous] = useState(props.previous);
  const [skin, setSkin] = useState<Skin | null>(null);
  const [error, setError] = useState<string | null>(null);
  const closeRef = useRef<HTMLButtonElement>(null);

  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if (e.key === "Escape") {
        e.stopPropagation();
        props.onClose();
      }
    };
    window.addEventListener("keydown", onKey, true);
    return () => window.removeEventListener("keydown", onKey, true);
  }, [props]);

  useEffect(() => {
    if (skin) closeRef.current?.focus();
  }, [skin]);

  const open = async () => {
    setError(null);
    setState("shaking");
    const wait = new Promise((r) => setTimeout(r, reducedMotion() ? 0 : 900));
    const [r] = await Promise.all([post("/api/wardrobe/draw"), wait]);
    const got = r.ok && r.skin ? (SKIN_BY_ID.get(r.skin) ?? null) : null;
    if (!got) {
      setState("idle");
      setError(r.message ?? "没拆开，再试一次。");
      return;
    }
    setState("open");
    setTimeout(() => {
      setSkin(got);
      if (props.sound) playChime(got.tier === "legend" ? "rainbow" : got.tier === "rare" ? "gold" : "blindbox");
    }, reducedMotion() ? 0 : 360);
  };

  const undo = async () => {
    await post("/api/wardrobe/wear", { id: previous ?? "" });
    props.onClose();
  };

  return (
    <div className="fixed inset-0 z-[60] grid place-items-center p-4">
      <div aria-hidden="true" className="wb-scrim absolute inset-0" onClick={skin ? props.onClose : undefined} />
      <section aria-label="拆盲盒" aria-modal="true" className="wb-menu relative w-full max-w-[340px] rounded-[22px] px-6 py-7 text-center" role="dialog">
        {skin ? (
          <div className="wb-skin-reveal flex flex-col items-center">
            <span className="wb-skin-tier text-[0.8rem] font-semibold" data-tier={skin.tier}>
              {skin.tier === "normal" ? "抽到了" : `${SKIN_TIER_NAME[skin.tier]}！`}
            </span>
            <span className="mt-3">
              <Swatch owned size={84} skin={skin} />
            </span>
            <h2 className="mt-3 text-[1.25rem] font-semibold text-ink">{skin.name}</h2>
            <p className="t-caption mt-1 text-muted">{skin.line}</p>
            <p className="t-caption mt-3 flex items-center gap-1 text-muted">
              <CheckIcon aria-hidden="true" className="size-3.5 text-ok" />
              已经换上了，看看四周
            </p>
            <button
              className="press mt-5 w-full rounded-xl bg-accent px-3 py-2 text-[0.933rem] font-semibold text-accent-ink"
              onClick={props.onClose}
              ref={closeRef}
              type="button"
            >
              就穿这套
            </button>
            <button className="press mt-1.5 w-full rounded-xl px-3 py-2 text-[0.867rem] text-muted hover:bg-fill hover:text-ink" onClick={() => void undo()} type="button">
              {previous ? "先换回原来的" : "先换回默认"}
            </button>
          </div>
        ) : (
          <div className="flex flex-col items-center">
            <div className="wb-blindbox grid size-24 place-items-center rounded-[22px]" data-state={state === "idle" ? undefined : state}>
              <SparklesIcon aria-hidden="true" className="size-9" />
            </div>
            <h2 className="mt-5 text-[1.1rem] font-semibold text-ink">一个盲盒</h2>
            <p className="t-caption mt-1 text-muted">里面是一套你还没有的装扮</p>
            {error ? <p className="t-caption mt-2 text-danger">{error}</p> : null}
            <button
              className="press mt-5 w-full rounded-xl bg-accent px-3 py-2 text-[0.933rem] font-semibold text-accent-ink disabled:opacity-60"
              disabled={state !== "idle"}
              onClick={() => void open()}
              type="button"
            >
              {state === "idle" ? "拆开" : "拆开中…"}
            </button>
            <button className="press mt-1.5 w-full rounded-xl px-3 py-2 text-[0.867rem] text-muted hover:bg-fill hover:text-ink" disabled={state !== "idle"} onClick={props.onClose} type="button">
              等会儿再拆
            </button>
          </div>
        )}
      </section>
    </div>
  );
}

/** 侧边栏那行上的小标：有盲盒没拆时出现。 */
export function BoxPip(props: { readonly sessions: ReadonlyArray<TaskSession>; readonly wardrobe?: Wardrobe }) {
  const st = boxStatus(props.sessions, props.wardrobe ?? EMPTY_WARDROBE);
  if (st.boxes === 0) return null;
  return (
    <span className="inline-flex items-center gap-0.5 rounded-full bg-accent/12 px-1.5 text-accent tabular-nums" title={`有 ${st.boxes} 个盲盒没拆，点开拆`}>
      <GiftIcon aria-hidden="true" className="size-3" />
      {st.boxes}
    </span>
  );
}

/** 程序坞图标：按 macOS 图标的样子画一个圆角方块，主题的渐变底 + 中间一个字。 */
export function skinIconPng(skin: Skin): string | null {
  try {
    const size = 512;
    const canvas = document.createElement("canvas");
    canvas.width = size;
    canvas.height = size;
    const g = canvas.getContext("2d");
    if (!g) return null;
    const pad = 50;
    const box = size - pad * 2;
    const r = box * 0.225;
    g.shadowColor = "rgba(0,0,0,0.28)";
    g.shadowBlur = 18;
    g.shadowOffsetY = 8;
    const grad = g.createLinearGradient(pad, pad, size - pad, size - pad);
    grad.addColorStop(0, skin.icon.from);
    grad.addColorStop(1, skin.icon.to);
    g.fillStyle = grad;
    g.beginPath();
    g.roundRect(pad, pad, box, box, r);
    g.fill();
    g.shadowColor = "transparent";
    g.fillStyle = skin.icon.fg;
    g.textAlign = "center";
    g.textBaseline = "middle";
    g.font = `600 ${Math.round(box * 0.5)}px ${skin.titleFont}, "Apple Color Emoji"`;
    g.fillText(skin.icon.glyph, size / 2, size / 2 + box * 0.03);
    return canvas.toDataURL("image/png");
  } catch {
    return null;
  }
}
