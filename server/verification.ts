import { isAbsolute } from "node:path";

import type { VerificationCheck, VerificationReport } from "../shared/types";
import { runGateCommand } from "./worktree";

const SENSITIVE_PATH = [
  /(^|\/)\.env(\.|$)/i,
  /(^|\/)keys\.json$/i,
  /(^|\/)id_(rsa|dsa|ecdsa|ed25519)(\.|$)/i,
  /\.(pem|p12|pfx|key)$/i,
  /(^|\/)\.git(\/|$)/i,
  /(^|\/)\.workbench-data(\/|$)/i,
];

const SECRET_PATTERNS = [
  /\bsk-[A-Za-z0-9_-]{20,}\b/,
  /\bAIza[0-9A-Za-z_-]{30,}\b/,
  /\bghp_[A-Za-z0-9]{30,}\b/,
  /\bgithub_pat_[A-Za-z0-9_]{30,}\b/,
  /\bxox[baprs]-[A-Za-z0-9-]{10,}\b/,
  /-----BEGIN (?:RSA |OPENSSH |EC |DSA )?PRIVATE KEY-----/,
];

export function cleanChangedPath(file: string): string {
  return file.replace(/（已删除）$/, "").trim();
}

export function isTestFile(file: string): boolean {
  return (
    /(^|\/)(__tests__|tests?|spec)\//i.test(file) ||
    /\.(test|spec)\.[cm]?[jt]sx?$/i.test(file)
  );
}

function addedLines(fullDiff: string): string[] {
  return fullDiff
    .split("\n")
    .filter((line) => line.startsWith("+") && !line.startsWith("+++"));
}

function removedLines(fullDiff: string): string[] {
  return fullDiff
    .split("\n")
    .filter((line) => line.startsWith("-") && !line.startsWith("---"));
}

function inspectBoundary(changedFiles: ReadonlyArray<string>): VerificationCheck {
  const outside: string[] = [];
  const sensitive: string[] = [];
  for (const raw of changedFiles) {
    const file = cleanChangedPath(raw);
    if (!file) continue;
    if (isAbsolute(file) || file.split("/").includes("..")) {
      outside.push(file);
    }
    if (SENSITIVE_PATH.some((pattern) => pattern.test(file))) {
      sensitive.push(file);
    }
  }
  if (outside.length > 0 || sensitive.length > 0) {
    return {
      id: "boundary",
      label: "改动边界",
      status: "fail",
      detail: [
        outside.length ? `有越界路径：${outside.slice(0, 5).join("、")}` : "",
        sensitive.length ? `有敏感文件：${sensitive.slice(0, 5).join("、")}` : "",
      ]
        .filter(Boolean)
        .join("；"),
    };
  }
  return {
    id: "boundary",
    label: "改动边界",
    status: "pass",
    detail: `改动都在项目目录内，共 ${changedFiles.length} 个文件，没有碰敏感文件。`,
  };
}

function inspectTestIntegrity(
  changedFiles: ReadonlyArray<string>,
  fullDiff: string,
): VerificationCheck {
  const deletedTestFiles = changedFiles
    .filter((file) => /（已删除）$/.test(file))
    .map(cleanChangedPath)
    .filter(isTestFile);
  const testFiles = changedFiles.map(cleanChangedPath).filter(isTestFile);
  const removed = removedLines(fullDiff);
  const removedDeclarations = removed.filter((line) =>
    /\b(test|it|describe)\s*\(/.test(line),
  );
  const removedAssertions = removed.filter((line) =>
    /\b(expect|assert)\s*\(/.test(line),
  );

  if (deletedTestFiles.length > 0) {
    return {
      id: "test-integrity",
      label: "测试完整性",
      status: "fail",
      detail: `有测试文件被删除：${deletedTestFiles.slice(0, 5).join("、")}。不能靠删测试过关。`,
    };
  }
  if (testFiles.length > 0 && removedDeclarations.length > 0) {
    return {
      id: "test-integrity",
      label: "测试完整性",
      status: "fail",
      detail: `测试文件里删掉了 ${removedDeclarations.length} 处 test/it/describe，疑似减少用例。请补回或说明理由。`,
    };
  }
  if (testFiles.length > 0 && removedAssertions.length > 0) {
    return {
      id: "test-integrity",
      label: "测试完整性",
      status: "warn",
      detail: `测试文件改动了 ${removedAssertions.length} 处断言，请人工确认没有放宽标准。`,
    };
  }
  return {
    id: "test-integrity",
    label: "测试完整性",
    status: testFiles.length > 0 ? "pass" : "skip",
    detail:
      testFiles.length > 0
        ? `改动了 ${testFiles.length} 个测试文件，没有发现删用例。`
        : "本次没有改测试文件。",
  };
}

function inspectSecrets(fullDiff: string): VerificationCheck {
  const additions = addedLines(fullDiff);
  const hits = additions.filter((line) => SECRET_PATTERNS.some((pattern) => pattern.test(line)));
  if (hits.length > 0) {
    return {
      id: "secrets",
      label: "密钥扫描",
      status: "fail",
      detail: `改动里发现 ${hits.length} 处疑似密钥（值已隐藏）。请改从环境变量或设置里读取，不要把 Key 写进代码。`,
    };
  }
  return {
    id: "secrets",
    label: "密钥扫描",
    status: "pass",
    detail: "新增内容里没有发现常见 API Key / 私钥格式。",
  };
}

function inspectDiffSize(
  changedFiles: ReadonlyArray<string>,
  fullDiff: string,
): VerificationCheck {
  const lines = fullDiff ? fullDiff.split("\n").length : 0;
  if (changedFiles.length > 30 || lines > 3000) {
    return {
      id: "diff-size",
      label: "改动规模",
      status: "warn",
      detail: `改动较大：${changedFiles.length} 个文件 / ${lines} 行 diff。建议拆小任务，方便审查和回滚。`,
    };
  }
  return {
    id: "diff-size",
    label: "改动规模",
    status: "pass",
    detail: `${changedFiles.length} 个文件 / ${lines} 行 diff，规模可控。`,
  };
}

/** Pure, fast checks that need no shell. Used by tests and by runVerification. */
export function inspectDeliverable(params: {
  readonly changedFiles: ReadonlyArray<string>;
  readonly fullDiff: string;
}): ReadonlyArray<VerificationCheck> {
  return [
    inspectBoundary(params.changedFiles),
    inspectTestIntegrity(params.changedFiles, params.fullDiff),
    inspectSecrets(params.fullDiff),
    inspectDiffSize(params.changedFiles, params.fullDiff),
  ];
}

export async function runVerification(params: {
  readonly workDir: string;
  readonly changedFiles: ReadonlyArray<string>;
  readonly fullDiff: string;
  readonly gateCommand: string;
  readonly timeoutMs: number;
}): Promise<VerificationReport> {
  const checks: VerificationCheck[] = [...inspectDeliverable(params)];
  const gate = await runGateCommand(params.workDir, params.gateCommand, params.timeoutMs);
  checks.push({
    id: "gate",
    label: `机器门禁（${params.gateCommand.trim() || "未配置"}）`,
    status: gate.passed ? (gate.skipped ? "skip" : "pass") : "fail",
    detail: gate.logs,
  });
  return {
    checks,
    passed: checks.every((check) => check.status !== "fail"),
    checkedAt: Date.now(),
  };
}

export function verificationLog(report: VerificationReport): string {
  return report.checks
    .map((check) => {
      const icon =
        check.status === "pass"
          ? "✓"
          : check.status === "fail"
            ? "✕"
            : check.status === "warn"
              ? "!"
              : "–";
      return `${icon} ${check.label}：${check.detail}`;
    })
    .join("\n\n");
}
