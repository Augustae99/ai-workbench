import { CheckIcon, ChevronDownIcon, CopyIcon, FolderOpenIcon, XIcon } from "lucide-react";
import { useEffect, useState, type ReactNode } from "react";

import { roleStatus } from "../shared/ai-family";
import { modelMenu } from "../shared/model-catalog";
import { pickCrew } from "../shared/relay";
import type { AgentRole, ApiProviderId, ThemeMode, WorkbenchConfig, WorkbenchSnapshot } from "../shared/types";
import type { ProviderKey } from "../shared/usage";
import { ProviderIcon } from "./BrandIcon";
import { PhonePanel } from "./PhonePanel";
import { SafetyPanel } from "./SafetyPanel";
import type { UiLanguagePref } from "../shared/types";
import { applyLanguagePref, resolvedFor } from "./i18n";

/** 保存设置；没存上就抛出一句能直接给用户看的话。 */
export async function postConfig(payload: Record<string, unknown>): Promise<void> {
  let res: Response;
  try {
    res = await fetch("/api/config", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify(payload),
    });
  } catch {
    throw new Error("设置没保存成功：连不上工作台。请确认它还开着，再试一次。");
  }
  const data = (await res.json().catch(() => null)) as { ok?: boolean; message?: string } | null;
  if (!res.ok || data?.ok === false) {
    throw new Error(`设置没保存成功：${data?.message ?? `错误代码 ${res.status}`}`);
  }
}

interface SeatSpec {
  readonly key: "lead" | "deepseek" | "codex";
  readonly name: string;
  readonly job: string;
  readonly provider: ProviderKey;
  /** 没接上时怎么接（大白话）。 */
  readonly how: string;
  /** 在终端里敲的那一行。 */
  readonly command?: string;
  /** 也可以填 Key 接上。 */
  readonly keyProvider?: ApiProviderId;
  readonly keyHint?: string;
}

const SEATS: ReadonlyArray<SeatSpec> = [
  {
    key: "lead",
    name: "Claude",
    job: "听懂你这句话，拆活、分派",
    provider: "claude",
    how: "装好 Claude Code 后，在「终端」里运行下面这行，按提示用你的 Claude 账号登录。",
    command: "claude auth login",
  },
  {
    key: "deepseek",
    name: "DeepSeek",
    job: "干复杂的活：写东西、推理、调研、页面",
    provider: "deepseek",
    how: "填一个 DeepSeek 的 Key（按次付费，在 platform.deepseek.com 申请）。",
    keyProvider: "deepseek",
    keyHint: "sk-…",
  },
  {
    key: "codex",
    name: "Codex",
    job: "干后端的活：接口、数据、脚本、测试",
    provider: "openai",
    how: "两种接法选一种：你在电脑旁边时，装 Codex 命令行，用 ChatGPT 账号登录；或者填一个 OpenAI 的 Key（按次付费，你不在旁边、用手机远程派的活走这个）。没接上时，后端的活由 DeepSeek 代班。",
    command: "npm install -g @openai/codex && codex login",
    keyProvider: "openai",
    keyHint: "sk-…",
  },
];

const LANGUAGES: ReadonlyArray<readonly [UiLanguagePref, string]> = [
  ["system", "跟随系统"],
  ["zh", "中文"],
  ["en", "English"],
];

const THEMES: ReadonlyArray<readonly [ThemeMode, string]> = [
  ["system", "跟随系统"],
  ["light", "浅色"],
  ["dark", "深色"],
];

/**
 * 设置只有一页：三位 AI 接上没有、项目文件夹、在手机上用。
 * 以前 5 个页签、十几个开关（招员工、模型规则、小面板、侧边栏卡片……）都撤了；不常用的收在最下面「更多」。
 */
export function Settings(props: {
  readonly snapshot: WorkbenchSnapshot;
  readonly focus?: "safety";
  readonly onClose: () => void;
  readonly onRefresh: () => Promise<void>;
}) {
  const { config, roles } = props.snapshot;
  const crew = pickCrew(roles, () => true);
  const [message, setMessage] = useState<string | null>(null);
  const [more, setMore] = useState(false);
  const [safety, setSafety] = useState(props.focus === "safety");

  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if (e.key === "Escape") props.onClose();
    };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, [props.onClose]);

  const save = async (payload: Record<string, unknown>, done?: string) => {
    setMessage(null);
    try {
      await postConfig(payload);
      await props.onRefresh().catch(() => undefined);
      if (done) setMessage(done);
    } catch (error) {
      setMessage(error instanceof Error ? error.message : "没存上，再试一次。");
    }
  };

  const pickFolder = async () => {
    const picked = await window.workbenchDesktop?.pickFolder();
    if (picked) await save({ workspacePath: picked }, "项目文件夹换好了。");
  };

  const roleFor = (key: SeatSpec["key"]): AgentRole | null =>
    key === "lead" ? (crew?.lead ?? null) : key === "deepseek" ? (crew?.deepseek ?? null) : (roles.find((r) => r.runner === "codex-cli" || r.runner === "openai-api") ?? null);

  return (
    <div
      className="fixed inset-0 z-30 grid place-items-center bg-black/45 p-4 backdrop-blur-xs"
      onMouseDown={(e) => {
        if (e.target === e.currentTarget) props.onClose();
      }}
    >
      <section
        aria-label="设置"
        aria-modal="true"
        className="flex max-h-[min(88vh,820px)] w-full max-w-[560px] flex-col overflow-hidden rounded-[22px] bg-elevated shadow-2xl"
        role="dialog"
      >
        <header className="flex shrink-0 items-center justify-between px-6 pt-5 pb-3">
          <h2 className="t-title text-[1.2rem] text-ink">设置</h2>
          <button
            aria-label="关闭"
            className="press grid size-8 place-items-center rounded-full text-muted hover:bg-fill hover:text-ink"
            onClick={props.onClose}
            type="button"
          >
            <XIcon className="size-4" />
          </button>
        </header>

        <div className="min-h-0 flex-1 overflow-y-auto px-6 pb-6">
          <Group title="三位 AI">
            {SEATS.map((seat) => (
              <SeatRow config={config} key={seat.key} onSave={save} role={roleFor(seat.key)} seat={seat} />
            ))}
          </Group>

          <Group title="项目文件夹">
            <p className="text-[0.867rem] text-muted">AI 只在这个文件夹里干活；改文件先在一份副本里改，你点「收下」前不会动它。</p>
            <div className="mt-2 flex items-center gap-2">
              <p className="min-w-0 flex-1 truncate rounded-xl bg-fill px-3 py-2 font-mono text-[0.8rem] text-ink" title={config.workspacePath}>
                {config.workspacePath}
              </p>
              {window.workbenchDesktop?.pickFolder ? (
                <button
                  className="press inline-flex shrink-0 items-center gap-1.5 rounded-xl border border-line px-3 py-2 text-[0.8rem] text-ink hover:bg-fill"
                  onClick={() => void pickFolder()}
                  type="button"
                >
                  <FolderOpenIcon className="size-3.5" />
                  换一个
                </button>
              ) : null}
            </div>
            <button
              aria-expanded={safety}
              className="press mt-2 inline-flex items-center gap-1 text-[0.8rem] text-muted hover:text-ink"
              onClick={() => setSafety((v) => !v)}
              type="button"
            >
              <ChevronDownIcon className={`size-3.5 transition-transform ${safety ? "" : "-rotate-90"}`} />
              安全检查
            </button>
            {safety ? (
              <div className="mt-2">
                <SafetyPanel onPickFolder={() => void pickFolder()} />
              </div>
            ) : null}
          </Group>

          <Group title="在手机上用">
            <PhonePanel />
          </Group>

          <div className="mt-6">
            <Row label="语言">
              <div className="flex gap-1 rounded-xl bg-fill p-1">
                {LANGUAGES.map(([value, label]) => (
                  <button
                    aria-pressed={(config.language ?? "system") === value}
                    className="press rounded-lg px-3 py-1 text-[0.8rem] text-muted aria-pressed:bg-elevated aria-pressed:font-medium aria-pressed:text-ink aria-pressed:shadow-sm"
                    key={value}
                    onClick={() => {
                      void save({ language: value, replyLanguage: resolvedFor(value) }).then(() => applyLanguagePref(value));
                    }}
                    type="button"
                  >
                    {label}
                  </button>
                ))}
              </div>
            </Row>
          </div>
          <button
            aria-expanded={more}
            className="press mt-4 inline-flex items-center gap-1 text-[0.8rem] text-muted hover:text-ink"
            onClick={() => setMore((v) => !v)}
            type="button"
          >
            <ChevronDownIcon className={`size-3.5 transition-transform ${more ? "" : "-rotate-90"}`} />
            更多
          </button>
          {more ? (
            <div className="mt-3 space-y-4">
              <Row label="外观">
                <div className="flex gap-1 rounded-xl bg-fill p-1">
                  {THEMES.map(([value, label]) => (
                    <button
                      aria-pressed={config.appearance.theme === value}
                      className="press rounded-lg px-3 py-1 text-[0.8rem] text-muted aria-pressed:bg-elevated aria-pressed:font-medium aria-pressed:text-ink aria-pressed:shadow-sm"
                      key={value}
                      onClick={() => void save({ appearance: { ...config.appearance, theme: value } })}
                      type="button"
                    >
                      {label}
                    </button>
                  ))}
                </div>
              </Row>
              <Toggle
                checked={config.rewardHints !== false}
                hint="礼盒、连着几天的小火苗、徽章、AI 等级、每周战报。关掉就都不出现。"
                label="礼盒和通关提示"
                onChange={(v) => void save({ rewardHints: v })}
              />
              <Toggle checked={config.rewardSound !== false} label="音效" onChange={(v) => void save({ rewardSound: v })} />
              <Toggle
                checked={config.demoMode}
                hint="不连 AI、不花钱，只看看流程长什么样。"
                label="演练模式"
                onChange={(v) => void save({ demoMode: v })}
              />
            </div>
          ) : null}
          {message ? (
            <p className="mt-4 text-[0.8rem] text-muted" role="status">
              {message}
            </p>
          ) : null}
        </div>
      </section>
    </div>
  );
}

function Group(props: { readonly title: string; readonly children: ReactNode }) {
  return (
    <section className="mt-5 first:mt-1">
      <h3 className="t-section mb-2 text-ink">{props.title}</h3>
      {props.children}
    </section>
  );
}

function Row(props: { readonly label: string; readonly children: ReactNode }) {
  return (
    <div className="flex items-center justify-between gap-3">
      <span className="text-[0.867rem] text-ink">{props.label}</span>
      {props.children}
    </div>
  );
}

function Toggle(props: { readonly label: string; readonly hint?: string; readonly checked: boolean; readonly onChange: (v: boolean) => void }) {
  return (
    <label className="flex cursor-pointer items-start justify-between gap-3">
      <span>
        <span className="block text-[0.867rem] text-ink">{props.label}</span>
        {props.hint ? <span className="t-caption block text-muted">{props.hint}</span> : null}
      </span>
      <input
        checked={props.checked}
        className="wb-switch mt-0.5 shrink-0"
        onChange={(e) => props.onChange(e.target.checked)}
        role="switch"
        type="checkbox"
      />
    </label>
  );
}

function SeatRow(props: {
  readonly seat: SeatSpec;
  readonly role: AgentRole | null;
  readonly config: WorkbenchConfig;
  readonly onSave: (payload: Record<string, unknown>, done?: string) => Promise<void>;
}) {
  const { seat, role, config } = props;
  const status = role ? roleStatus(role, { ...config, demoMode: false }) : { state: "missing" as const, label: "没接上" };
  const ok = status.state === "ready";
  const [open, setOpen] = useState(!ok);
  const [key, setKey] = useState("");
  const [copied, setCopied] = useState(false);
  const [modelNote, setModelNote] = useState<string | null>(null);
  const menu = role ? modelMenu(role.runner) : null;
  const models = menu ? [...menu.latest, ...menu.older] : [];

  const saveModel = async (model: string) => {
    if (!role) return;
    setModelNote(null);
    try {
      const res = await fetch("/api/roles", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ ...role, model }),
      });
      const data = (await res.json().catch(() => ({}))) as { ok?: boolean; message?: string };
      setModelNote(res.ok && data.ok !== false ? "换好了，下一件活开始用。" : (data.message ?? "没换成，再试一次。"));
    } catch {
      setModelNote("连不上工作台，稍后再试。");
    }
  };

  return (
    <div className="border-b border-line/70 py-3 last:border-b-0">
      <button className="press flex w-full items-center gap-3 text-left" onClick={() => setOpen((v) => !v)} type="button">
        <ProviderIcon provider={seat.provider} size="sm" />
        <span className="min-w-0 flex-1">
          <span className="block text-[0.933rem] font-medium text-ink">{seat.name}</span>
          <span className="t-caption block text-muted">{seat.job}</span>
        </span>
        <span className={`t-caption shrink-0 ${ok ? "text-ok" : status.state === "expired" ? "text-warn" : "text-muted"}`}>
          {ok ? "接上了" : seat.key === "codex" && !ok ? "没接上 · DeepSeek 代班" : status.label}
        </span>
        <ChevronDownIcon className={`size-4 shrink-0 text-muted transition-transform ${open ? "" : "-rotate-90"}`} />
      </button>
      {open ? (
        <div className="mt-3 space-y-3 pl-[52px]">
          {!ok ? <p className="text-[0.8rem] leading-relaxed text-muted">{seat.how}</p> : null}
          {!ok && seat.command ? (
            <div className="flex items-center gap-2">
              <code className="min-w-0 flex-1 truncate rounded-lg bg-fill px-2.5 py-1.5 font-mono text-[0.75rem] text-ink">{seat.command}</code>
              <button
                aria-label="复制这行"
                className="press grid size-8 shrink-0 place-items-center rounded-lg text-muted hover:bg-fill hover:text-ink"
                onClick={() =>
                  void navigator.clipboard.writeText(seat.command!).then(() => {
                    setCopied(true);
                    window.setTimeout(() => setCopied(false), 1500);
                  })
                }
                type="button"
              >
                {copied ? <CheckIcon className="size-3.5" /> : <CopyIcon className="size-3.5" />}
              </button>
            </div>
          ) : null}
          {seat.keyProvider ? (
            <form
              className="flex items-center gap-2"
              onSubmit={(e) => {
                e.preventDefault();
                if (!key.trim()) return;
                void props.onSave({ keys: { [seat.keyProvider!]: key.trim() } }, `${seat.name} 的 Key 存好了。`).then(() => setKey(""));
              }}
            >
              <input
                aria-label={`${seat.name} 的 Key`}
                autoComplete="off"
                className="wb-field min-w-0 flex-1 px-2.5 py-1.5 font-mono text-[0.8rem] outline-none focus:ring-2 focus:ring-accent/30"
                onChange={(e) => setKey(e.target.value)}
                placeholder={config.apiKeyStatus[seat.keyProvider] ? "已经填过，填新的会替换" : seat.keyHint}
                type="password"
                value={key}
              />
              <button
                className="press shrink-0 rounded-lg bg-ink px-3 py-1.5 text-[0.8rem] font-medium text-canvas disabled:opacity-40"
                disabled={!key.trim()}
                type="submit"
              >
                存上
              </button>
            </form>
          ) : null}
          {role && models.length > 0 ? (
            <label className="flex items-center justify-between gap-3">
              <span className="text-[0.8rem] text-muted">用哪个模型</span>
              <select
                className="wb-field max-w-[60%] px-2 py-1 text-[0.8rem]"
                onChange={(e) => void saveModel(e.target.value)}
                value={models.some((m) => m.id === role.model) ? role.model : ""}
              >
                {models.some((m) => m.id === role.model) ? null : <option value="">{role.model || "默认"}</option>}
                {models.map((m) => (
                  <option key={m.id} value={m.id}>
                    {m.label}
                  </option>
                ))}
              </select>
            </label>
          ) : null}
          {modelNote ? <p className="t-caption text-muted">{modelNote}</p> : null}
        </div>
      ) : null}
    </div>
  );
}
