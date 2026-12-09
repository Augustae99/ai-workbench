import { mkdtempSync, rmSync } from "node:fs";
import type { AddressInfo } from "node:net";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterEach, describe, expect, it, vi } from "vitest";

import { createWorkbenchServer } from "../server/index";
import { readRawConfig, writeRawConfig } from "../server/store";
import { postConfig } from "./Settings";

const reply = (status: number, body: unknown) => new Response(JSON.stringify(body), { status });

afterEach(() => {
  vi.unstubAllGlobals();
});

describe("设置保存", () => {
  it("服务端说失败时抛出中文提示", async () => {
    vi.stubGlobal("fetch", vi.fn(async () => reply(500, { ok: false, message: "磁盘已满" })));
    await expect(postConfig({})).rejects.toThrow("设置没保存成功：磁盘已满");
  });

  it("状态码 200 但明确 ok:false 时仍算失败", async () => {
    vi.stubGlobal("fetch", vi.fn(async () => reply(200, { ok: false, message: "没存上" })));
    await expect(postConfig({})).rejects.toThrow("没存上");
  });

  it("连不上时抛出中文提示", async () => {
    vi.stubGlobal("fetch", vi.fn(async () => Promise.reject(new TypeError("Failed to fetch"))));
    await expect(postConfig({})).rejects.toThrow("连不上工作台");
  });

  it("200 但响应不带 ok 字段时不误报失败", async () => {
    vi.stubGlobal("fetch", vi.fn(async () => reply(200, {})));
    await expect(postConfig({})).resolves.toBeUndefined();
  });

});

describe("postConfig 对接真实 /api/config 路由", () => {
  const cleanups: Array<() => void> = [];

  afterEach(() => {
    delete process.env.WORKBENCH_DATA_DIR;
    while (cleanups.length > 0) cleanups.pop()!();
  });

  async function startServer() {
    // 数据和项目目录都指向临时文件夹，不碰用户数据。
    const dir = mkdtempSync(join(tmpdir(), "wb-config-"));
    cleanups.push(() => rmSync(dir, { recursive: true, force: true }));
    process.env.WORKBENCH_DATA_DIR = dir;
    writeRawConfig({ workspacePath: dir });

    const server = createWorkbenchServer();
    await new Promise<void>((done) => server.listen(0, "127.0.0.1", done));
    cleanups.push(() => void server.close());
    const base = `http://127.0.0.1:${(server.address() as AddressInfo).port}`;

    const realFetch = globalThis.fetch;
    const responses: Response[] = [];
    // 界面里用的是相对地址，这里只补上本机端口，请求照常打到真实路由。
    vi.stubGlobal("fetch", async (url: string, init?: RequestInit) => {
      const res = await realFetch(base + url, init);
      responses.push(res.clone());
      return res;
    });
    return responses;
  }

  it("保存成功：返回 200 { ok: true }，设置确实写入", async () => {
    const responses = await startServer();
    await expect(postConfig({ gateCommand: "npm run check" })).resolves.toBeUndefined();
    expect(responses[0]!.status).toBe(200);
    expect(await responses[0]!.json()).toEqual({ ok: true });
    expect(readRawConfig().gateCommand).toBe("npm run check");
  });

  it("保存出错：返回 500 { ok: false, message }，postConfig 报失败", async () => {
    const responses = await startServer();
    // 把请求体换成坏的 JSON，触发服务端真实的出错分支。
    const send = globalThis.fetch;
    vi.stubGlobal("fetch", (url: string, init?: RequestInit) => send(url, { ...init, body: "{坏掉" }));
    await expect(postConfig({})).rejects.toThrow("设置没保存成功：");
    expect(responses[0]!.status).toBe(500);
    expect(await responses[0]!.json()).toMatchObject({ ok: false, message: expect.any(String) });
  });
});
