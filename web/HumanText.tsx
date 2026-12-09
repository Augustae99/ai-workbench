import { useMemo } from "react";

import { humanize } from "../shared/human-text";

/**
 * 员工回答的显示方式：默认只看人话；文件名、代码收成一个小标签，
 * 鼠标放上去（手机上点一下）才显示原文；整段代码收成「看代码」。
 */
export function HumanText(props: { readonly text: string; readonly className?: string; readonly inline?: boolean }) {
  const pieces = useMemo(() => humanize(props.text), [props.text]);
  const Tag = props.inline ? "span" : "div";
  return (
    <Tag className={props.className ?? (props.inline ? undefined : "whitespace-pre-wrap")}>
      {pieces.map((p, i) => {
        if (p.kind === "text") return p.bold ? <strong key={i}>{p.text}</strong> : <span key={i}>{p.text}</span>;
        if (p.kind === "tech") {
          return (
            <span aria-label={`${p.label}：${p.text}`} className="wb-tech" key={i} tabIndex={0} title={p.text}>
              <span aria-hidden className="wb-tech-label">
                {p.label}
              </span>
              <span aria-hidden className="wb-tech-real">
                {p.text}
              </span>
            </span>
          );
        }
        return (
          <details className="wb-codeblock" key={i}>
            <summary>{p.lang === "log" ? "看技术详情" : `看代码 · ${p.lines} 行`}</summary>
            <pre>
              <code>{p.text}</code>
            </pre>
          </details>
        );
      })}
    </Tag>
  );
}
