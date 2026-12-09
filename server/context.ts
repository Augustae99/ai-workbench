import type { TaskSession } from "../shared/types";

/**
 * Turn a completed task into a compact, continue-able brief for the compressor
 * model. This is intentionally deterministic and bounded: the model only sees
 * the facts we choose, not an unbounded session dump.
 */
export function buildCompressionInput(session: TaskSession, maxChars = 14_000): string {
  const parts: string[] = [
    `任务：${session.title}`,
    `类别：${session.category}；状态：${session.status}`,
  ];
  if (session.contextSummary) {
    parts.push(`上一次压缩：\n${session.contextSummary.slice(0, 2000)}`);
  }
  const steps = session.steps.filter((step) => step.kind !== "context");
  for (const step of steps) {
    const role = step.roleName ? `（${step.roleName}）` : "";
    const label = `${step.kind}${role}`;
    if (step.kind === "handoff" && step.handoff) {
      const h = step.handoff;
      parts.push(
        [
          `【交接单 ${label}】`,
          `本来要干什么：${h.goal}`,
          `做了哪些决定：${h.decisions}`,
          `没干完/卡在哪：${h.remaining || "无"}`,
          `下一个人先干什么：${h.nextStep}`,
          `机器核实改动：${h.diffSummary}`,
          h.changedFiles.length > 0 ? `改动文件：${h.changedFiles.join("、")}` : "",
        ]
          .filter(Boolean)
          .join("\n"),
      );
      continue;
    }
    if (step.kind === "receipt" && step.receipt) {
      parts.push(
        [
          `【交付验收单】`,
          `改动文件：${step.receipt.changedFiles.join("、") || "无"}`,
          `质检：${step.receipt.reviewerName} · ${step.receipt.reviewVerdict}`,
          `质检意见：${step.receipt.reviewNote}`,
        ].join("\n"),
      );
      continue;
    }
    if (step.kind === "bill") continue;
    const content = (step.content || "").trim().slice(0, 1600);
    if (content) parts.push(`【${label}】${step.title}\n${content}`);
  }
  const text = parts.join("\n\n");
  return text.length > maxChars ? text.slice(0, maxChars) : text;
}
