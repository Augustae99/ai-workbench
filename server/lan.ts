import { createHash, randomBytes, randomUUID } from "node:crypto";
import http, { type IncomingMessage, type ServerResponse } from "node:http";
import { networkInterfaces } from "node:os";

import QRCode from "qrcode";

import {
  DEVICE_COOKIE,
  LAN_DEFAULT_PORT,
  PAIR_CODE_TTL_MS,
  deviceNameFromUa,
  isPrivateAddress,
  isTailscaleAddress,
  lanBlocked,
  readCookie,
  type DeviceView,
  type PairedDevice,
} from "../shared/lan";
import { readLan, writeLan } from "./store";

/**
 * 「在手机上用」的第二个门：只在打开开关后，在 0.0.0.0 上开一个端口给同一 Wi-Fi 的手机。
 * 电脑自己的窗口仍走 127.0.0.1 那个门，不受影响。
 * 进门要过三关：来源是私有网段 → 带着配对过的设备凭证（cookie）→ 不是只能在电脑上做的操作。
 */

type Handler = (req: IncomingMessage, res: ServerResponse) => void | Promise<void>;

let lanServer: http.Server | null = null;
let lanPort: number | null = null;
let pairCode: { code: string; expiresAt: number; misses: number } | null = null;
let lastSeenWrite = 0;

const MAX_PAIR_MISSES = 20;

export function hashToken(token: string): string {
  return createHash("sha256").update(token).digest("hex");
}

function newPairCode(now = Date.now()) {
  pairCode = { code: randomBytes(12).toString("base64url"), expiresAt: now + PAIR_CODE_TTL_MS, misses: 0 };
  return pairCode;
}

/** 当前有效的配对码；过期或用掉了就换一个新的。 */
export function currentPairCode(now = Date.now()) {
  return pairCode && pairCode.expiresAt > now ? pairCode : newPairCode(now);
}

export function refreshPairCode() {
  return newPairCode();
}

/** 本机在局域网里的地址（只取私有网段的 IPv4）。 */
export function lanAddresses(): string[] {
  const out: string[] = [];
  for (const list of Object.values(networkInterfaces())) {
    for (const addr of list ?? []) {
      if (addr.family === "IPv4" && !addr.internal && isPrivateAddress(addr.address)) out.push(addr.address);
    }
  }
  // 装了 Tailscale 就把它的地址排第一个：二维码用它，在家在外都连得上（配对的凭证只认扫码时那个地址）。
  return [...out.filter(isTailscaleAddress), ...out.filter((ip) => !isTailscaleAddress(ip))];
}

function toView(d: PairedDevice): DeviceView {
  const { tokenHash: _hash, ...view } = d;
  return view;
}

export interface LanInfo {
  readonly enabled: boolean;
  readonly running: boolean;
  readonly port: number | null;
  readonly urls: string[];
  readonly pairUrl: string | null;
  readonly qrSvg: string | null;
  readonly codeExpiresAt: number | null;
  readonly devices: DeviceView[];
  readonly message?: string;
}

let lastError: string | undefined;

export async function lanInfo(now = Date.now()): Promise<LanInfo> {
  const state = readLan();
  const devices = state.devices.map(toView).sort((a, b) => b.lastSeenAt - a.lastSeenAt);
  if (!state.enabled || !lanServer || !lanPort) {
    return {
      enabled: state.enabled,
      running: false,
      port: null,
      urls: [],
      pairUrl: null,
      qrSvg: null,
      codeExpiresAt: null,
      devices,
      ...(state.enabled && lastError ? { message: lastError } : {}),
    };
  }
  const urls = lanAddresses().map((ip) => `http://${ip}:${lanPort}`);
  const code = currentPairCode(now);
  const pairUrl = urls[0] ? `${urls[0]}/pair?code=${code.code}` : null;
  const qrSvg = pairUrl ? await QRCode.toString(pairUrl, { type: "svg", margin: 1, errorCorrectionLevel: "M" }) : null;
  return {
    enabled: true,
    running: true,
    port: lanPort,
    urls,
    pairUrl,
    qrSvg,
    codeExpiresAt: code.expiresAt,
    devices,
    ...(urls.length === 0 ? { message: "这台电脑现在没连 Wi-Fi 或局域网" } : {}),
  };
}

export function removeDevice(id: string): boolean {
  const state = readLan();
  const devices = state.devices.filter((d) => d.id !== id);
  if (devices.length === state.devices.length) return false;
  writeLan({ devices });
  return true;
}

function findDevice(req: IncomingMessage): PairedDevice | null {
  const token = readCookie(req.headers.cookie, DEVICE_COOKIE);
  if (!token) return null;
  const hash = hashToken(token);
  return readLan().devices.find((d) => d.tokenHash === hash) ?? null;
}

function touch(device: PairedDevice, now: number) {
  // 最近一次用的时间：一分钟写一次就够，别每个请求都写盘。
  if (now - lastSeenWrite < 60_000 && now - device.lastSeenAt < 60_000) return;
  lastSeenWrite = now;
  const state = readLan();
  writeLan({ devices: state.devices.map((d) => (d.id === device.id ? { ...d, lastSeenAt: now } : d)) });
}

function sendText(res: ServerResponse, status: number, body: string, json: boolean) {
  res.writeHead(status, {
    "Content-Type": json ? "application/json; charset=utf-8" : "text/html; charset=utf-8",
    "Cache-Control": "no-store",
  });
  res.end(body);
}

const PAGE = (title: string, line: string) => `<!doctype html>
<html lang="zh-CN"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1,viewport-fit=cover">
<meta name="color-scheme" content="light dark"><title>AI 工作台</title>
<style>body{margin:0;min-height:100vh;display:grid;place-items:center;font:17px/1.5 -apple-system,system-ui,sans-serif;background:Canvas;color:CanvasText;padding:24px;box-sizing:border-box;text-align:center}
h1{font-size:22px;margin:0 0 8px}p{margin:0;opacity:.75;max-width:22em}</style></head>
<body><main><h1>${title}</h1><p>${line}</p></main></body></html>`;

function deny(res: ServerResponse, pathname: string, status: number, title: string, line: string) {
  if (pathname.startsWith("/api/")) sendText(res, status, JSON.stringify({ ok: false, message: line }), true);
  else sendText(res, status, PAGE(title, line), false);
}

/** 处理手机过来的请求：过了三关才交给工作台本身的处理逻辑。 */
export async function handleLanRequest(req: IncomingMessage, res: ServerResponse, next: Handler) {
  const url = new URL(req.url ?? "/", "http://lan.local");
  const { pathname } = url;
  const now = Date.now();

  if (!isPrivateAddress(req.socket.remoteAddress)) {
    deny(res, pathname, 403, "只能在同一个 Wi-Fi 里用", "这个地址只对家里或公司的局域网开放。");
    return;
  }
  if (!readLan().enabled) {
    deny(res, pathname, 403, "电脑上已经关掉了", "在电脑上打开「设置 → 在手机上用」后再扫码。");
    return;
  }

  if (req.method === "GET" && pathname === "/pair") {
    const given = url.searchParams.get("code") ?? "";
    const code = pairCode;
    if (!code || code.expiresAt <= now || given !== code.code) {
      if (code) {
        code.misses += 1;
        if (code.misses >= MAX_PAIR_MISSES) pairCode = null;
      }
      deny(res, pathname, 403, "二维码过期了", "在电脑上的「在手机上用」里重新扫一次码。");
      return;
    }
    pairCode = null; // 用一次就失效，电脑上会自动换一张新码。
    const token = randomBytes(32).toString("base64url");
    const device: PairedDevice = {
      id: randomUUID(),
      name: deviceNameFromUa(req.headers["user-agent"]),
      tokenHash: hashToken(token),
      createdAt: now,
      lastSeenAt: now,
    };
    writeLan({ devices: [...readLan().devices, device] });
    res.writeHead(302, {
      "Set-Cookie": `${DEVICE_COOKIE}=${token}; Path=/; HttpOnly; SameSite=Strict; Max-Age=31536000`,
      Location: "/",
      "Cache-Control": "no-store",
    });
    res.end();
    return;
  }

  const device = findDevice(req);
  if (!device) {
    deny(res, pathname, 401, "先扫码连上", "在电脑上打开「设置 → 在手机上用」，用手机相机扫一下二维码。");
    return;
  }
  touch(device, now);

  if (lanBlocked(req.method ?? "GET", pathname)) {
    deny(res, pathname, 403, "这个只能在电脑上改", "Key、接口和设置只能在电脑上改。");
    return;
  }
  await next(req, res);
}

/** 打开局域网入口。端口默认 3388，被占用就随机一个。 */
export function startLan(handler: Handler, opts: { host?: string; port?: number } = {}): Promise<number> {
  if (lanServer && lanPort) return Promise.resolve(lanPort);
  const host = opts.host ?? "0.0.0.0";
  return new Promise((resolve, reject) => {
    const srv = http.createServer((req, res) => {
      void handleLanRequest(req, res, handler).catch((err: unknown) => {
        if (!res.headersSent) sendText(res, 500, JSON.stringify({ ok: false, message: String(err) }), true);
      });
    });
    const tryListen = (port: number) => {
      srv.once("error", (err: NodeJS.ErrnoException) => {
        if (err.code === "EADDRINUSE" && port !== 0) tryListen(0);
        else {
          lastError = "没能打开手机入口，稍后再试";
          reject(err);
        }
      });
      srv.listen(port, host, () => {
        const addr = srv.address();
        lanServer = srv;
        lanPort = typeof addr === "object" && addr ? addr.port : port;
        lastError = undefined;
        resolve(lanPort);
      });
    };
    tryListen(opts.port ?? Number(process.env.WORKBENCH_LAN_PORT ?? LAN_DEFAULT_PORT));
  });
}

export function stopLan(): Promise<void> {
  const srv = lanServer;
  lanServer = null;
  lanPort = null;
  pairCode = null;
  if (!srv) return Promise.resolve();
  srv.closeAllConnections?.();
  return new Promise((resolve) => srv.close(() => resolve()));
}

export function lanRunning(): boolean {
  return lanServer !== null;
}
