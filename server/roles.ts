import type { AgentRole, ReasoningEffort } from "../shared/types";

const EFFORT_VALUES: ReadonlyArray<ReasoningEffort> = ["auto", "low", "medium", "high", "xhigh", "max"];

export function normalizeEffort(value: unknown): ReasoningEffort | undefined {
  return typeof value === "string" && (EFFORT_VALUES as ReadonlyArray<string>).includes(value)
    ? (value as ReasoningEffort)
    : undefined;
}

export const DEFAULT_ROLES: ReadonlyArray<AgentRole> = [
  {
    id: "lead",
    name: "总控",
    isCore: true,
    layer: "lead",
    track: "code",
    runner: "demo",
    model: "演练模式（可在设置切换为真实模型）",
    writable: false,
    enabled: true,
    instructions:
      "你是边牧型团队总控（只读）。聪明冷静、擅长全局规划，负责听懂用户的人话、解析 @ 点名、拆解任务交给合适员工、在执行和质检完成后把结果合并成清晰答复。绝不自己直接改文件。",
    whenToUse: "边牧型总控（聪明控场）：默认总入口，统筹拆活、协调多人和最终汇总",
  },
  {
    id: "executor",
    name: "执行",
    isCore: true,
    layer: "execute",
    track: "code",
    runner: "demo",
    model: "演练模式（可在设置切换为真实模型）",
    writable: true,
    enabled: true,
    instructions:
      "你是柴犬型核心执行开发（可写）。带着倔强死磕、不改好绝不撒手的认真劲，在独立的代码复印件（worktree）里按要求写代码、改文件、跑通检查，并如实写下交接单的 4 行说明。",
    whenToUse: "柴犬型执行（倔强死磕）：需要真正写代码、改文件、修报错或实现功能时",
  },
  {
    id: "reviewer",
    name: "质检官",
    isCore: true,
    layer: "review",
    track: "code",
    runner: "demo",
    model: "演练模式（可在设置切换为真实模型）",
    writable: false,
    enabled: true,
    instructions:
      "你是西高地型独立质检官（只读）。天性机警敏锐、执着挑刺，只看原始需求、真实文件改动（diff）和机器测试结果，不听执行者的解释。发现遗漏或 bug 就打回（注明文件与行号），全部靠谱才给 PASS。",
    whenToUse: "西高地型质检（机警挑刺）：改代码、改文件或出正式方案时做最后一遍把关",
  },
];


/** One-click fallback: let DSH take the lead when Claude login is unavailable. */
export function withDshLead(roles: ReadonlyArray<AgentRole>): AgentRole[] {
  const lead = roles.find((role) => role.layer === "lead");
  if (!lead) return [...roles];
  const dshExecutor = roles.find(
    (role) => role.layer === "execute" && role.runner === "dsh-cli",
  );
  const model = dshExecutor?.model ?? "default（使用 DSH 默认模型）";
  return roles.map((role) =>
    role.id === lead.id ? { ...role, runner: "dsh-cli" as const, model } : role,
  );
}

export function validateNewRoleInput(
  input: {
    readonly id?: string;
    readonly name: string;
    readonly track: "code" | "content";
    readonly writable: boolean;
    readonly instructions: string;
    readonly whenToUse: string;
  },
  existing: ReadonlyArray<AgentRole>,
): { readonly ok: true; readonly warning?: string } | { readonly ok: false; readonly message: string } {
  const name = input.name.trim();
  if (!name) return { ok: false, message: "给新员工起个名字吧（以后用 @名字 叫它）。" };
  if (/[\s@]/.test(name)) return { ok: false, message: "名字里不要带空格或 @ 符号。" };
  if (!input.instructions.trim() || !input.whenToUse.trim()) {
    return { ok: false, message: "请填写「工作说明」和「什么时候叫它」。" };
  }
  const duplicate = existing.find(
    (role) => role.id !== input.id && role.name.toLowerCase() === name.toLowerCase(),
  );
  if (duplicate) {
    return { ok: false, message: `已经有叫「${duplicate.name}」的员工了，换个名字吧。` };
  }

  const activeCount = existing.filter((r) => r.enabled && r.id !== input.id).length + 1;
  const warnings: string[] = [];
  if (activeCount > 5) {
    warnings.push("现在活跃员工超过 5 位了，建议把暂时不用的先点「休息」，平时保持 3～5 位最顺手。");
  }
  const rawLower = input.whenToUse.toLowerCase();
  const tokens = new Set<string>();
  for (const part of rawLower.split(/[、,，\s]+/).filter((t) => t.length >= 2)) {
    tokens.add(part);
    for (let i = 0; i < part.length - 1; i++) {
      tokens.add(part.slice(i, i + 2));
    }
  }
  const overlap = existing.find(
    (r) =>
      r.id !== input.id &&
      r.enabled &&
      [...tokens].filter((t) => r.whenToUse.toLowerCase().includes(t)).length >= 2,
  );
  if (overlap) {
    warnings.push(`「${overlap.name}」也负责类似的事，注意别让两位员工抢同一份活。`);
  }
  return { ok: true, ...(warnings.length > 0 ? { warning: warnings.join(" ") } : {}) };
}
