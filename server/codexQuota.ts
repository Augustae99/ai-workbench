import { spawn } from "node:child_process";

import { parseCodexRateLimits, type ProviderQuota } from "../shared/quota";
import { resolveCommand, resolveShellPath } from "./runner";

/**
 * 问本机 Codex 自己的 app-server 还剩多少额度（JSON-RPC：initialize → initialized → account/rateLimits/read）。
 * 不读 ~/.codex 里的任何登录文件；Codex 没装、没登录或超时就返回 null。
 * 测试时用 WORKBENCH_FAKE_CODEX_BIN 指向一个假的 app-server 脚本。
 */
export async function readCodexQuota(timeoutMs = 15_000): Promise<ProviderQuota | null> {
  const fake = process.env.WORKBENCH_FAKE_CODEX_BIN;
  const binary = fake ?? (await resolveCommand("codex"));
  if (!binary) return null;
  const shellPath = fake ? process.env.PATH : await resolveShellPath();
  const args = fake ? [] : ["-c", "approval_policy=never", "-c", "features.plugins=false", "app-server"];

  return new Promise((resolve) => {
    let done = false;
    let buffer = "";
    const child = spawn(binary, args, {
      env: { ...process.env, ...(shellPath ? { PATH: shellPath } : {}) },
      stdio: ["pipe", "pipe", "ignore"],
    });
    const finish = (value: ProviderQuota | null) => {
      if (done) return;
      done = true;
      clearTimeout(timer);
      child.kill("SIGTERM");
      resolve(value);
    };
    const timer = setTimeout(() => finish(null), timeoutMs);
    const send = (msg: Record<string, unknown>) => child.stdin.write(`${JSON.stringify({ jsonrpc: "2.0", ...msg })}\n`);

    child.on("error", () => finish(null));
    child.on("close", () => finish(null));
    child.stdout.on("data", (chunk: Buffer) => {
      buffer += chunk.toString();
      let idx: number;
      while ((idx = buffer.indexOf("\n")) !== -1) {
        const line = buffer.slice(0, idx).trim();
        buffer = buffer.slice(idx + 1);
        if (!line) continue;
        let msg: { id?: number; result?: unknown; error?: unknown };
        try {
          msg = JSON.parse(line) as typeof msg;
        } catch {
          continue;
        }
        if (msg.id === 1) {
          send({ method: "initialized", params: {} });
          send({ id: 2, method: "account/rateLimits/read", params: {} });
        } else if (msg.id === 2) {
          finish(msg.error ? null : parseCodexRateLimits(msg.result, Date.now()));
        }
      }
    });
    send({ id: 1, method: "initialize", params: { clientInfo: { name: "ai-workbench", version: "1.0.0" } } });
  });
}
