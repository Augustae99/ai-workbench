/**
 * 把写出来的东西排成一页文档：标题、段落、列表、引用分开摆，读起来像成品，而不是一坨字。
 * 只认最常见的几种写法；代码块原样留在段落里，交给 HumanText 收起来。纯函数，方便测试。
 */

export type DocBlock =
  | { readonly kind: "heading"; readonly level: 1 | 2 | 3; readonly text: string }
  | { readonly kind: "para"; readonly text: string }
  | { readonly kind: "list"; readonly ordered: boolean; readonly items: ReadonlyArray<string> }
  | { readonly kind: "quote"; readonly text: string }
  | { readonly kind: "rule" };

const HEADING = /^(#{1,6})\s+(.+?)\s*#*\s*$/;
const BULLET = /^\s*[-*•]\s+(.+)$/;
const ORDERED = /^\s*\d+[.、)]\s+(.+)$/;
const QUOTE = /^\s*>\s?(.*)$/;
const RULE = /^\s*(-{3,}|\*{3,}|_{3,})\s*$/;

export function docBlocks(text: string): DocBlock[] {
  const out: DocBlock[] = [];
  const lines = text.replace(/\r\n/g, "\n").split("\n");
  let para: string[] = [];
  let fence = false;
  const flush = () => {
    const t = para.join("\n").trim();
    if (t) out.push({ kind: "para", text: t });
    para = [];
  };
  for (const line of lines) {
    if (/^\s*```/.test(line)) fence = !fence;
    if (fence || /^\s*```/.test(line)) {
      para.push(line);
      continue;
    }
    const h = HEADING.exec(line);
    const b = BULLET.exec(line);
    const o = ORDERED.exec(line);
    const q = QUOTE.exec(line);
    if (!line.trim()) {
      flush();
    } else if (RULE.test(line)) {
      flush();
      out.push({ kind: "rule" });
    } else if (h) {
      flush();
      out.push({ kind: "heading", level: Math.min(3, h[1]!.length) as 1 | 2 | 3, text: h[2]! });
    } else if (b || o) {
      flush();
      const ordered = !b;
      const item = (b ?? o)![1]!;
      const prev = out.at(-1);
      if (prev?.kind === "list" && prev.ordered === ordered) out[out.length - 1] = { ...prev, items: [...prev.items, item] };
      else out.push({ kind: "list", ordered, items: [item] });
    } else if (q) {
      flush();
      const prev = out.at(-1);
      if (prev?.kind === "quote") out[out.length - 1] = { kind: "quote", text: `${prev.text}\n${q[1]}` };
      else out.push({ kind: "quote", text: q[1]! });
    } else {
      para.push(line);
    }
  }
  flush();
  // 末尾的分隔线没意义。
  while (out.at(-1)?.kind === "rule") out.pop();
  return out;
}

/** 导出时的文件名：用任务标题，去掉文件名里不能用的字符。 */
export function exportName(title: string): string {
  const base = title.replace(/[\\/:*?"<>|\n\r]+/g, " ").trim().slice(0, 40) || "成果";
  return `${base}.md`;
}
