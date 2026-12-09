/**
 * 「带进来」拖进来的文件：在你电脑上（这个窗口里）读，不上传。
 * - ChatGPT / Claude 导出的压缩包（或里面的 conversations.json）→ 聊天记录
 * - Word（.docx）、PDF → 取出文字
 * - 文本文件 → 原样
 */
import { docxText, parseChatExport, wantedExportFile, type ChatExport } from "../shared/chat-export";
import { isZip, zipEntries, zipText } from "../shared/zip";

export type ImportedFile =
  | { readonly kind: "export"; readonly name: string; readonly data: ChatExport }
  | { readonly kind: "text"; readonly name: string; readonly text: string }
  | { readonly kind: "skip"; readonly name: string; readonly reason: string };

const TEXT_FILE = /\.(txt|md|markdown|csv|html?|log|rtf)$/i;
/** 太大的文件不读（压缩包可以大一点，聊天记录多的有几百 MB）。 */
const MAX_ZIP = 1024 * 1024 * 1024;
const MAX_DOC = 50 * 1024 * 1024;

async function pdfText(file: File): Promise<string> {
  const pdfjs = await import("pdfjs-dist");
  const worker = (await import("pdfjs-dist/build/pdf.worker.min.mjs?url")).default;
  pdfjs.GlobalWorkerOptions.workerSrc = worker;
  const task = pdfjs.getDocument({ data: new Uint8Array(await file.arrayBuffer()) });
  const doc = await task.promise;
  const pages: string[] = [];
  for (let i = 1; i <= Math.min(doc.numPages, 60); i += 1) {
    const page = await doc.getPage(i);
    const content = await page.getTextContent();
    pages.push(
      content.items
        .map((it) => ("str" in it ? `${it.str}${it.hasEOL ? "\n" : ""}` : ""))
        .join("")
        .trim(),
    );
  }
  await task.destroy();
  return pages.filter(Boolean).join("\n\n");
}

export async function readImportFile(file: File): Promise<ImportedFile> {
  const name = file.name;
  try {
    if (/\.zip$/i.test(name) || file.type === "application/zip") {
      if (file.size > MAX_ZIP) return { kind: "skip", name, reason: "压缩包太大了（超过 1GB）" };
      const bytes = new Uint8Array(await file.arrayBuffer());
      if (!isZip(bytes)) return { kind: "skip", name, reason: "不是一个能打开的压缩包" };
      const entries = zipEntries(bytes).filter((e) => wantedExportFile(e.name));
      const files = [];
      for (const e of entries) files.push({ name: e.name, text: await zipText(bytes, e) });
      const data = parseChatExport(files);
      if (data.mine.length === 0 && data.memories.length === 0) {
        return { kind: "skip", name, reason: "里面没找到 ChatGPT 或 Claude 的聊天记录" };
      }
      return { kind: "export", name, data };
    }
    if (/\.json$/i.test(name)) {
      const text = await file.text();
      const data = parseChatExport([{ name, text }]);
      if (data.mine.length > 0 || data.memories.length > 0) return { kind: "export", name, data };
      return { kind: "text", name, text };
    }
    if (file.size > MAX_DOC) return { kind: "skip", name, reason: "文件太大了" };
    if (/\.docx$/i.test(name)) {
      const bytes = new Uint8Array(await file.arrayBuffer());
      const doc = zipEntries(bytes).find((e) => e.name === "word/document.xml");
      if (!doc) return { kind: "skip", name, reason: "这个 Word 文件打不开" };
      return { kind: "text", name, text: docxText(await zipText(bytes, doc)) };
    }
    if (/\.doc$/i.test(name)) return { kind: "skip", name, reason: "老的 .doc 打不开，用 Word 另存成 .docx 再拖进来" };
    if (/\.pdf$/i.test(name) || file.type === "application/pdf") {
      const text = await pdfText(file);
      if (!text.trim()) return { kind: "skip", name, reason: "这个 PDF 是扫描的图片，读不出字" };
      return { kind: "text", name, text };
    }
    if (TEXT_FILE.test(name) || file.type.startsWith("text/")) return { kind: "text", name, text: await file.text() };
    return { kind: "skip", name, reason: "这种文件读不了" };
  } catch {
    return { kind: "skip", name, reason: "读的时候出错了" };
  }
}
