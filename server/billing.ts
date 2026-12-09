import type { TaskBill } from "../shared/types";
import type { RunResult } from "./runner";
import { readPeriodTotals } from "./store";

export function buildTaskBill(params: {
  readonly runs: ReadonlyArray<{ roleId: string; result: RunResult }>;
  readonly startedAt: number;
  readonly reworkCount: number;
  readonly firstPassSuccess: boolean;
  readonly caughtIssuesCount: number;
  readonly changedFileCount: number;
}): TaskBill {
  let apiCostCny = 0;
  let subEquivalentCny = 0;
  let hasApi = false;
  let hasSub = false;
  let hasDemo = false;
  let missingTokens = false;
  let inputTokens = 0;
  let outputTokens = 0;

  for (const { result } of params.runs) {
    if (result.billing === "api") {
      hasApi = true;
      apiCostCny += result.costCny;
    } else if (result.billing === "subscription") {
      hasSub = true;
      subEquivalentCny += result.costCny;
    } else {
      hasDemo = true;
      subEquivalentCny += result.costCny;
    }
    if (result.missingTokens) missingTokens = true;
    inputTokens += result.inputTokens ?? 0;
    outputTokens += result.outputTokens ?? 0;
  }

  const billingMode: TaskBill["billingMode"] =
    hasApi && hasSub ? "mixed" : hasApi ? "api" : hasSub ? "subscription" : "demo";

  const totals = readPeriodTotals();

  return {
    billingMode,
    apiCostCny: Number(apiCostCny.toFixed(4)),
    subEquivalentCny: Number(subEquivalentCny.toFixed(4)),
    missingTokens,
    inputTokens,
    outputTokens,
    durationMs: Date.now() - params.startedAt,
    reworkCount: params.reworkCount,
    firstPassSuccess: params.firstPassSuccess,
    caughtIssuesCount: params.caughtIssuesCount,
    changedFileCount: params.changedFileCount,
    ...totals,
  };
}
