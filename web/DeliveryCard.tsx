import { CopyIcon, FolderOpenIcon, PackageCheckIcon } from "lucide-react";
import { useState } from "react";

import { deliveryFor, deliveryLine, mainFile } from "../shared/delivery";
import type { TaskSession, WorkbenchConfig } from "../shared/types";

function baseName(rel: string): string {
  return rel.split("/").pop() || rel;
}

/**
 * 成果卡：做完以后第一眼看到的东西。放在任务页最上面，说清楚三件事：
 * 成果在哪、怎么看到、一个最大的按钮直接打开它（写东西的活就是「复制全文」）。
 * 还没收下时也能先打开副本里的那份看看。
 */
export function DeliveryCard(props: {
  readonly session: TaskSession;
  readonly config: WorkbenchConfig;
  /** 写东西的活：成果全文，用来复制。 */
  readonly text?: string;
}) {
  const d = deliveryFor(props.session, { selfUpdate: props.config.workspaceIsWorkbench === true });
  const [copied, setCopied] = useState(false);
  const [showFiles, setShowFiles] = useState(false);
  const [openFailed, setOpenFailed] = useState(false);
  const desktop = window.workbenchDesktop;
  // 每个工作区可以有自己的文件夹：只要这条任务记着它在哪个文件夹干的，就能打开。
  const sameProject = Boolean(d.folder);
  // 收下了打开项目里的；没收下打开副本里的（副本还在时）。
  const copyPath = d.placed ? null : (props.session.worktreePath ?? null);
  const canOpenFiles = Boolean(desktop?.openResult) && sameProject && (d.placed || Boolean(copyPath));
  const main = d.kind === "files" ? mainFile(d.files) : null;
  if (d.kind === "none" && !d.howTo) return null;

  const open = async (rel: string) => {
    setOpenFailed(false);
    const ok = await desktop?.openResult?.(rel, copyPath, props.session.id);
    if (!ok) setOpenFailed(true);
  };

  // 收下了，打开成果就是最要紧的事；还没收下时「收下」才是主按钮，这里退一步。
  const btn = d.placed
    ? "press inline-flex items-center gap-1.5 rounded-xl bg-ink px-4 py-2.5 text-[0.867rem] font-semibold text-canvas"
    : "press inline-flex items-center gap-1.5 rounded-xl bg-fill px-3.5 py-2 text-[0.8rem] font-medium text-ink";
  const primary =
    d.kind === "text" && props.text ? (
      <button
        className={btn}
        onClick={() => {
          void navigator.clipboard.writeText(props.text!).then(() => {
            setCopied(true);
            window.setTimeout(() => setCopied(false), 1600);
          });
        }}
        type="button"
      >
        <CopyIcon className="size-4" />
        {copied ? "已复制" : "复制全文"}
      </button>
    ) : main && canOpenFiles ? (
      <button
        className={`max-w-full ${btn}`}
        onClick={() => void open(main)}
        title={main}
        type="button"
      >
        <FolderOpenIcon className="size-4 shrink-0" />
        <span className="truncate">{d.placed ? `打开「${baseName(main)}」` : `先打开「${baseName(main)}」看看`}</span>
      </button>
    ) : d.kind === "files" && d.placed && sameProject && desktop?.showInProject ? (
      <button
        className={btn}
        onClick={() => void desktop.showInProject!(null, props.session.id)}
        type="button"
      >
        <FolderOpenIcon className="size-4" />
        打开项目文件夹
      </button>
    ) : null;

  return (
    <section aria-label="成果" className="mt-3 rounded-2xl border border-accent/30 bg-accent/5 p-4">
      <p className="flex items-center gap-2 text-[0.933rem] font-semibold text-ink">
        <PackageCheckIcon aria-hidden className="size-4 shrink-0 text-accent" />
        成果
      </p>
      <p className="mt-1.5 text-[0.867rem] leading-relaxed text-ink">{deliveryLine(d)}</p>
      {d.howTo ? (
        <p className="mt-1.5 text-[0.867rem] leading-relaxed text-ink">
          <span className="font-medium">怎么看到：</span>
          {d.howTo}
        </p>
      ) : null}

      {primary || d.files.length > 0 ? (
        <div className="mt-3 flex flex-wrap items-center gap-2">
          {primary}
          {d.kind === "files" && d.files.length > 0 ? (
            <button
              aria-expanded={showFiles}
              className="press rounded-xl px-2.5 py-2 text-[0.8rem] text-muted hover:bg-fill hover:text-ink"
              onClick={() => setShowFiles((v) => !v)}
              type="button"
            >
              {showFiles ? "收起" : `改了哪些文件（${d.files.length}）`}
            </button>
          ) : null}
        </div>
      ) : null}
      {openFailed ? (
        <p className="mt-2 text-[0.8rem] text-warn">没打开。文件可能被挪走了，或者这个任务属于别的项目。</p>
      ) : null}

      {showFiles ? (
        <ul className="mt-2 space-y-1">
          {d.files.map((f) => (
            <li className="flex items-center gap-2 text-[0.8rem]" key={f}>
              <span className="min-w-0 flex-1 truncate text-muted" title={f}>
                {baseName(f)}
              </span>
              {canOpenFiles ? (
                <button
                  className="press shrink-0 rounded-lg px-2 py-0.5 text-[0.733rem] text-accent hover:bg-fill"
                  onClick={() => void open(f)}
                  type="button"
                >
                  打开
                </button>
              ) : null}
            </li>
          ))}
        </ul>
      ) : null}
    </section>
  );
}
