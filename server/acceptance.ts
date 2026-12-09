import type { AcceptanceResult } from "../shared/types";

const UNVERIFIABLE_CRITERION = /(worktree|工作目录|绝对路径|git\s*status|porcelain|主工作区|主仓库|截图|人工汇报|汇报.*路径)/i;
const CONTENT_FILE_CRITERION = /(README|\.md\b|文件|写入|存在.*小节|diff|git\s|改动)/i;

function extractJsonObjects(text: string): unknown[] {
  const objects: unknown[] = [];
  for (let start = text.indexOf("{"); start >= 0; start = text.indexOf("{", start + 1)) {
    let depth = 0;
    let inString = false;
    let escaped = false;
    for (let i = start; i < text.length; i += 1) {
      const char = text[i];
      if (inString) {
        if (escaped) escaped = false;
        else if (char === "\\") escaped = true;
        else if (char === '"') inString = false;
        continue;
      }
      if (char === '"') {
        inString = true;
        continue;
      }
      if (char === "{") depth += 1;
      else if (char === "}") {
        depth -= 1;
        if (depth === 0) {
          try {
            objects.push(JSON.parse(text.slice(start, i + 1)));
          } catch {
            // Ignore non-JSON braces in prose.
          }
          break;
        }
      }
    }
  }
  return objects;
}

export function defaultAcceptanceCriteria(
  prompt: string,
  contentOnly: boolean,
  gateCommand: string,
): string[] {
  const short = prompt.trim().replace(/\s+/g, " ").slice(0, 50) || "完成用户要求";
  if (contentOnly) {
    return [
      `完整覆盖需求：${short}`,
      "事实准确，不编造用户没有提供的信息",
      "符合用户要求的范围和语气",
    ];
  }
  return [
    `完成用户要求：${short}`,
    `机器门禁通过（${gateCommand || "已配置检查"}）`,
    "没有删除/改测试来作弊，没有越界改动或泄露密钥",
  ];
}

/** Parse the optional JSON contract written by the lead; fall back to safe defaults. */
export function parseAcceptanceCriteria(
  rawText: string,
  prompt: string,
  contentOnly: boolean,
  gateCommand: string,
): string[] {
  const objects = extractJsonObjects(rawText);
  for (const object of [...objects].reverse()) {
    if (!object || typeof object !== "object") continue;
    const criteria = (object as { criteria?: unknown }).criteria;
    if (!Array.isArray(criteria)) continue;
    const cleaned = criteria
      .filter((item): item is string => typeof item === "string")
      .map((item) => item.trim())
      .filter((item) => item.length >= 4 && item.length <= 160)
      // The reviewer only sees the diff, tests and gate output. Criteria that
      // demand worktree paths, main-repo status, screenshots or a human report
      // are not verifiable by it and must not turn a good change into a reject.
      .filter((item) => !UNVERIFIABLE_CRITERION.test(item))
      // Content tasks are judged from the output text only; a criterion that
      // demands a file exists/changed contradicts "只输出正文，不要改文件".
      .filter((item) => !(contentOnly && CONTENT_FILE_CRITERION.test(item)));
    const unique = [...new Set(cleaned)].slice(0, 4);
    if (unique.length >= 2) return unique;
    const fallback = defaultAcceptanceCriteria(prompt, contentOnly, gateCommand);
    return [...new Set([...unique, ...fallback])].slice(0, 3);
  }
  return defaultAcceptanceCriteria(prompt, contentOnly, gateCommand);
}

/**
 * Parse per-criterion results from the reviewer's JSON. If the reviewer did not
 * give per-item results, return null statuses: the UI must not pretend it checked.
 */
export function parseAcceptanceResults(
  rawText: string,
  criteria: ReadonlyArray<string>,
): AcceptanceResult[] {
  const objects = extractJsonObjects(rawText);
  for (const object of [...objects].reverse()) {
    if (!object || typeof object !== "object") continue;
    const results = (object as { criteria?: unknown }).criteria;
    if (!Array.isArray(results)) continue;
    const parsed: AcceptanceResult[] = [];
    for (const item of results) {
      if (!item || typeof item !== "object") continue;
      const record = item as { text?: unknown; pass?: unknown; note?: unknown; passed?: unknown };
      const text = typeof record.text === "string" ? record.text.trim() : "";
      if (!text) continue;
      const value = record.pass ?? record.passed;
      const passed = typeof value === "boolean" ? value : null;
      parsed.push({
        text,
        passed,
        ...(typeof record.note === "string" && record.note.trim()
          ? { note: record.note.trim() }
          : {}),
      });
    }
    if (parsed.length > 0) {
      const byText = new Map(parsed.map((item) => [item.text, item]));
      return criteria.map((text) => byText.get(text) ?? { text, passed: null, note: "质检未逐条给出结论" });
    }
  }
  return criteria.map((text) => ({
    text,
    passed: null,
    note: "质检未逐条给出结论，以整体 PASS/REJECT 为准",
  }));
}
