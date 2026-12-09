/**
 * 派活入口。0.29 起只有一条路：固定三位的接力（server/relay.ts）。
 * 旧的单人流程、多人流程、按擅长派活、模型规则卡都已撤掉（快照 refs/backup/before-rebuild-20261208）。
 */
import type { TaskSession } from "../shared/types";
import { runRelay, type RelayOptions } from "./relay";

export function dispatchUserTask(userText: string, options: RelayOptions = {}): Promise<TaskSession> {
  return runRelay(userText, options);
}
