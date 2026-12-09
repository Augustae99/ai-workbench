/**
 * 把员工的回答拆成「人话」和「技术细节」两种片段：
 * 代码块、`行内代码`、文件路径这些默认收起来，鼠标放上去或点开才看（参考 DeepSeek 的做法）。
 * 纯函数，方便测试；界面在 web/HumanText.tsx。
 */

export type HumanPiece =
  | { readonly kind: "text"; readonly text: string; readonly bold?: boolean }
  | { readonly kind: "tech"; readonly text: string; readonly label: "文件" | "代码" }
  | { readonly kind: "block"; readonly text: string; readonly lang: string; readonly lines: number };

const FILE_RE = /(?:[\w.@-]+\/)+[\w.@-]+\.[A-Za-z]{1,5}\b|\b[\w-]+\.(?:tsx?|jsx?|mjs|json|md|css|html|py|go|rs|sh|ya?ml|toml)\b/g;

function looksLikeFile(s: string): boolean {
  FILE_RE.lastIndex = 0;
  const m = FILE_RE.exec(s);
  return Boolean(m && m[0] === s.trim());
}

function splitFiles(text: string, bold: boolean, out: HumanPiece[]) {
  let last = 0;
  FILE_RE.lastIndex = 0;
  for (let m = FILE_RE.exec(text); m; m = FILE_RE.exec(text)) {
    if (m.index > last) out.push({ kind: "text", text: text.slice(last, m.index), ...(bold ? { bold } : {}) });
    out.push({ kind: "tech", text: m[0], label: "文件" });
    last = m.index + m[0].length;
  }
  if (last < text.length) out.push({ kind: "text", text: text.slice(last), ...(bold ? { bold } : {}) });
}

function splitInline(text: string, out: HumanPiece[]) {
  // `code` 和 **粗体**；标题 # 记号去掉。
  const cleaned = text.replace(/^#{1,6}\s+/gm, "");
  const re = /`([^`\n]+)`|\*\*([^*\n]+)\*\*/g;
  let last = 0;
  for (let m = re.exec(cleaned); m; m = re.exec(cleaned)) {
    if (m.index > last) splitFiles(cleaned.slice(last, m.index), false, out);
    if (m[1] !== undefined) out.push({ kind: "tech", text: m[1], label: looksLikeFile(m[1]) ? "文件" : "代码" });
    else splitFiles(m[2]!, true, out);
    last = m.index + m[0].length;
  }
  if (last < cleaned.length) splitFiles(cleaned.slice(last), false, out);
}

export function humanize(content: string): HumanPiece[] {
  const out: HumanPiece[] = [];
  const re = /```([\w+-]*)\n?([\s\S]*?)```/g;
  let last = 0;
  for (let m = re.exec(content); m; m = re.exec(content)) {
    if (m.index > last) splitInline(content.slice(last, m.index), out);
    const code = m[2]!.replace(/\n$/, "");
    out.push({ kind: "block", text: code, lang: m[1] ?? "", lines: code ? code.split("\n").length : 0 });
    last = m.index + m[0].length;
  }
  if (last < content.length) splitInline(content.slice(last), out);
  // 相邻的文字片段合并，渲染更干净。
  const merged: HumanPiece[] = [];
  for (const p of out) {
    const prev = merged.at(-1);
    if (p.kind === "text" && prev?.kind === "text" && Boolean(prev.bold) === Boolean(p.bold)) {
      merged[merged.length - 1] = { ...prev, text: prev.text + p.text };
    } else merged.push(p);
  }
  return merged.filter((p) => p.kind !== "text" || p.text.length > 0);
}

/** 这段话里有多少技术细节（给「有 3 处代码/文件，已收起」这样的提示用）。 */
export function techCount(pieces: ReadonlyArray<HumanPiece>): number {
  return pieces.filter((p) => p.kind !== "text").length;
}

/** 给「验收汇总」的写法要求：读的人不写代码。 */
export const PLAIN_SUMMARY_RULES =
  "写给不懂编程的人看：只说做成了什么、他能怎么用、还要他做什么，3～6 句。不要写文件名、路径、函数名、代码、英文技术词（比如 .ts、TS、worktree、diff、npm），也不要贴代码。最后单独一行，以「怎么看到：」开头，用一句话告诉他去哪里看、怎么用这次的成果（比如「打开项目文件夹里的说明文档」「重新打开 App 后在首页能看到」）；写作类的活就写「下面这段文字就是成果，可以直接复制」。";
