import { useEffect, useRef, useState } from "react";

import { isRemoteHost } from "../shared/lan";
import type { TaskSession, WorkbenchSnapshot } from "../shared/types";
import { applyAppearanceToDom, saveCachedAppearance, setActiveSkin } from "./appearance";
import { setChimeVoice } from "./chime";
import { SKIN_BY_ID } from "../shared/wardrobe";
import { skinIconPng } from "./Wardrobe";
import { SuitMascot } from "./SuitMascot";
import { ClearBanner } from "./ClearBanner";
import { PlayToasts } from "./Play";
import { Mini } from "./Mini";
import { useSyncIconPrefs } from "./icon-prefs";
import { Settings } from "./Settings";
import { Workbench } from "./Workbench";
import { applyLanguagePref, cachedLanguagePref, resolvedFor } from "./i18n";

/** 手机扫码连进来：只当遥控器（派活、看进度、收下、再改改），设置都在电脑上改。 */
const ON_PHONE = isRemoteHost(window.location.hostname);
/** 桌面小面板那个窗口：同一套页面，只画一条胶囊。 */
const IS_MINI = window.location.hash === "#mini";

declare global {
  interface Window {
    workbenchDesktop?: {
      readonly isDesktop: boolean;
      pickFolder(): Promise<string | null>;
      /** 打开项目文件夹（null）或在访达里选中项目里的某个文件。 */
      showInProject?(rel: string | null, sessionId?: string): Promise<boolean>;
      openResult?(rel: string, copyPath: string | null, sessionId?: string): Promise<boolean>;
      notify(title: string, body: string, sessionId?: string): void;
      setBadge(count: number): void;
      setDockIcon?(pngDataUrl: string | null): void;
      onFocusSession(listener: (sessionId: string) => void): () => void;
      onQuickAsk(listener: () => void): () => void;
      /** 桌面小面板里用：打开主窗口（到某条任务）、收起小面板。 */
      mini?: { openMain(sessionId?: string): void; hide(): void };
    };
  }
}

export function App() {
  const [snap, setSnap] = useState<WorkbenchSnapshot | null>(null);
  useSyncIconPrefs(snap?.config);
  const [activeId, setActiveId] = useState<string | null>(null);
  const [settings, setSettings] = useState<"main" | "safety" | null>(null);

  const loadSnapshot = async () => {
    const res = await fetch("/api/snapshot");
    if (res.ok) setSnap((await res.json()) as WorkbenchSnapshot);
  };

  useEffect(() => {
    void loadSnapshot();
    const es = new EventSource("/api/events");
    es.addEventListener("snapshot", (event) => setSnap(JSON.parse((event as MessageEvent).data) as WorkbenchSnapshot));
    // 收下后它学到了关于你的事：让「它记得的你」和结果卡刷新。
    es.addEventListener("memory", (event) => window.dispatchEvent(new CustomEvent("wb:memory", { detail: JSON.parse((event as MessageEvent).data) })));
    es.addEventListener("session", (event) => {
      const updated = JSON.parse((event as MessageEvent).data) as TaskSession;
      setSnap((cur) => (cur ? { ...cur, sessions: [updated, ...cur.sessions.filter((s) => s.id !== updated.id)] } : cur));
    });
    // 断线重连（合上盖子再打开、工作台重启）后重新拉一次，别停在旧的样子。
    let first = true;
    es.onopen = () => {
      if (first) first = false;
      else void loadSnapshot().catch(() => undefined);
    };
    const onVisible = () => {
      if (document.visibilityState === "visible") void loadSnapshot().catch(() => undefined);
    };
    document.addEventListener("visibilitychange", onVisible);
    return () => {
      es.close();
      document.removeEventListener("visibilitychange", onVisible);
    };
  }, []);

  // 菜单栏「新任务」、系统通知点进来：打开对应的任务。
  useEffect(() => window.workbenchDesktop?.onQuickAsk(() => setActiveId(null)), []);
  useEffect(
    () =>
      window.workbenchDesktop?.onFocusSession((id) => {
        if (id) setActiveId(id);
      }),
    [],
  );

  // 语言：服务器上存的为准；AI 交给你的东西用界面实际显示的语言写。
  const langPref = snap?.config.language;
  const replyLang = snap?.config.replyLanguage;
  useEffect(() => {
    if (!langPref || IS_MINI) return;
    const want = resolvedFor(langPref);
    if (!ON_PHONE && replyLang !== want) {
      void fetch("/api/config", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ replyLanguage: want }),
      }).catch(() => undefined);
    }
    if (langPref !== cachedLanguagePref()) applyLanguagePref(langPref);
  }, [langPref, replyLang]);

  const appearance = snap?.config.appearance;
  // 穿着的装扮（礼盒和通关提示关掉时，一律回默认样子）。
  const skinId = snap?.config.rewardHints !== false ? snap?.wardrobe?.wearing : undefined;
  useEffect(() => {
    const skin = skinId ? (SKIN_BY_ID.get(skinId) ?? null) : null;
    setActiveSkin(skin);
    setChimeVoice(skin?.pitch, skin?.wave);
    if (appearance) applyAppearanceToDom(appearance);
  }, [skinId, appearance]);
  // ⑧ 程序坞图标跟着主题换（只主窗口管，小面板不管）。
  const dockSkin = useRef<string | undefined>(undefined);
  useEffect(() => {
    if (IS_MINI || !snap || !window.workbenchDesktop?.setDockIcon) return;
    if (dockSkin.current === skinId) return;
    const first = dockSkin.current === undefined && !skinId;
    dockSkin.current = skinId;
    if (first) return;
    const skin = skinId ? SKIN_BY_ID.get(skinId) : undefined;
    window.workbenchDesktop.setDockIcon(skin ? skinIconPng(skin) : null);
  }, [skinId, snap]);
  useEffect(() => {
    if (!appearance) return;
    applyAppearanceToDom(appearance);
    saveCachedAppearance(appearance);
    if (appearance.theme !== "system" || !window.matchMedia) return;
    const mq = window.matchMedia("(prefers-color-scheme: dark)");
    const listener = () => applyAppearanceToDom(appearance);
    mq.addEventListener("change", listener);
    return () => mq.removeEventListener("change", listener);
  }, [appearance]);

  // 做完、卡住：发系统通知；Dock 上的数字是等你看的件数。
  const prevStatus = useRef<Map<string, string> | null>(null);
  useEffect(() => {
    if (!snap || IS_MINI) return;
    const next = new Map(snap.sessions.map((s) => [s.id, s.status] as const));
    const before = prevStatus.current;
    if (before) {
      for (const s of snap.sessions) {
        const was = before.get(s.id);
        if ((was === "running" || was === undefined) && was !== s.status) {
          if (s.status === "waiting_approval") window.workbenchDesktop?.notify("做好了，等你收下", s.title, s.id);
          else if (s.status === "paused") window.workbenchDesktop?.notify("卡住了，等你说怎么改", s.title, s.id);
          else if (s.status === "error") window.workbenchDesktop?.notify("出错停下了", s.title, s.id);
        }
      }
    }
    prevStatus.current = next;
    window.workbenchDesktop?.setBadge(snap.sessions.filter((s) => s.status === "waiting_approval" || s.status === "paused").length);
  }, [snap]);

  const wornSkin = skinId ? SKIN_BY_ID.get(skinId) : undefined;
  if (IS_MINI) return snap ? <Mini snapshot={snap} /> : null;
  if (!snap) {
    return <div className="grid h-full place-items-center text-[0.933rem] text-muted">正在连接工作台…</div>;
  }

  return (
    <>
      <Workbench
        activeId={activeId}
        onOpenSafety={ON_PHONE ? undefined : () => setSettings("safety")}
        onOpenSettings={ON_PHONE ? undefined : () => setSettings("main")}
        onPhone={ON_PHONE}
        onRefresh={loadSnapshot}
        onSelect={setActiveId}
        snapshot={snap}
      />
      <ClearBanner enabled={snap.config.rewardHints !== false} sessions={snap.sessions} sound={snap.config.rewardSound !== false} />
      <PlayToasts enabled={snap.config.rewardHints !== false} roles={snap.roles} sessions={snap.sessions} sound={snap.config.rewardSound !== false} />
      {wornSkin?.mascot && !ON_PHONE ? <SuitMascot sessions={snap.sessions} skin={wornSkin} /> : null}
      {settings && !ON_PHONE ? (
        <Settings
          {...(settings === "safety" ? { focus: "safety" as const } : {})}
          onClose={() => setSettings(null)}
          onRefresh={loadSnapshot}
          snapshot={snap}
        />
      ) : null}
    </>
  );
}
