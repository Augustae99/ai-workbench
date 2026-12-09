import { existsSync } from "node:fs";
import { join } from "node:path";

export interface GateResolution {
  readonly command: string;
  readonly source: "configured" | "npm" | "python" | "go" | "rust" | "none";
  readonly note?: string;
}

/**
 * Pick a useful gate without silently trusting a default that doesn't belong to
 * this project. An explicit non-default command always wins.
 */
export function resolveGateCommand(workspacePath: string, configured: string): GateResolution {
  const explicit = configured.trim();
  if (explicit && explicit !== "npm test") {
    return { command: explicit, source: "configured" };
  }
  const has = (name: string) => existsSync(join(workspacePath, name));
  if (has("package.json")) {
    return { command: explicit || "npm test", source: "npm" };
  }
  if (has("pyproject.toml") || has("requirements.txt") || has("tests")) {
    const command = has("tests")
      ? "python3 -m unittest discover -s tests -v"
      : "python3 -m pytest -q";
    return {
      command,
      source: "python",
      note: "当前不是 Node 项目；检测到 Python 工程，门禁自动改用 Python 测试。",
    };
  }
  if (has("go.mod")) return { command: "go test ./...", source: "go" };
  if (has("Cargo.toml")) return { command: "cargo test", source: "rust" };
  return {
    command: explicit === "npm test" ? "" : explicit,
    source: "none",
    note: "没有识别到可自动运行的测试，门禁会跳过。",
  };
}
