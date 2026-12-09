#!/usr/bin/env node
// 测试用的假 Codex app-server：只回 initialize 和 account/rateLimits/read。
import { createInterface } from "node:readline";
const rl = createInterface({ input: process.stdin });
const out = (msg) => process.stdout.write(`${JSON.stringify({ jsonrpc: "2.0", ...msg })}\n`);
rl.on("line", (line) => {
  const msg = JSON.parse(line);
  if (msg.method === "initialize") out({ id: msg.id, result: { userAgent: "fake" } });
  if (msg.method === "account/rateLimits/read") {
    out({
      id: msg.id,
      result: {
        rateLimits: {
          primary: { usedPercent: 30, windowDurationMins: 300, resetsAt: 4102444800 },
          secondary: { usedPercent: 50, windowDurationMins: 10080, resetsAt: 4102444800 },
        },
        rateLimitResetCredits: { availableCount: 1 },
      },
    });
  }
});
