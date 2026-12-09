/**
 * 手机版第一步：同一个 Wi-Fi 下扫码就能用。
 * - 默认关；在电脑上打开「在手机上用」才对局域网开门，而且只认私有网段（家里 / 公司的 Wi-Fi）；
 * - 手机扫电脑上的二维码配对：码 10 分钟内有效、用一次就失效，换成这台手机自己的长期凭证（存在手机的 cookie 里）；
 * - 电脑上能看到连过的手机，随时移除；手机上不能改 Key、接口和设置，这些只能在电脑上动。
 * 思路参考 Orca 手机端（扫码配对 → 每台设备一把自己的钥匙 → 可撤销），但不走云中转。纯函数放这里，方便测试。
 */

export const LAN_DEFAULT_PORT = 3388;
export const PAIR_CODE_TTL_MS = 10 * 60 * 1000;
export const DEVICE_COOKIE = "wb_device";

export interface PairedDevice {
  readonly id: string;
  readonly name: string;
  /** sha256(token)，明文 token 只在手机上。 */
  readonly tokenHash: string;
  readonly createdAt: number;
  readonly lastSeenAt: number;
}

/** 给电脑上显示的设备信息（不含 tokenHash）。 */
export type DeviceView = Omit<PairedDevice, "tokenHash">;

function ipv4Parts(ip: string): number[] | null {
  const m = /^(\d{1,3})\.(\d{1,3})\.(\d{1,3})\.(\d{1,3})$/.exec(ip);
  if (!m) return null;
  const parts = m.slice(1).map(Number);
  return parts.every((n) => n <= 255) ? parts : null;
}

/**
 * Tailscale 给每台设备的私网地址：100.64.0.0/10，IPv6 是 fd7a:115c:a1e0::/48。
 * 只有登进同一个 Tailscale 账号的设备才连得到，不在公网上开口子；在外面也能用手机遥控。
 */
export function isTailscaleAddress(raw: string | undefined): boolean {
  if (!raw) return false;
  const ip = raw.replace(/^\[(.*)\]$/, "$1").replace(/^::ffff:/i, "").toLowerCase();
  const v4 = ipv4Parts(ip);
  if (v4) return v4[0] === 100 && v4[1]! >= 64 && v4[1]! <= 127;
  return ip.startsWith("fd7a:115c:a1e0:");
}

/** 只放行本机、私有网段和 Tailscale：10/8、172.16/12、192.168/16、169.254/16、100.64/10、IPv6 链路本地 / ULA。 */
export function isPrivateAddress(raw: string | undefined): boolean {
  if (!raw) return false;
  const ip = raw.replace(/^::ffff:/i, "").toLowerCase();
  if (ip === "::1" || ip === "127.0.0.1") return true;
  if (isTailscaleAddress(ip)) return true;
  const v4 = ipv4Parts(ip);
  if (v4) {
    const [a, b] = v4 as [number, number, number, number];
    return a === 10 || a === 127 || (a === 172 && b >= 16 && b <= 31) || (a === 192 && b === 168) || (a === 169 && b === 254);
  }
  return ip.startsWith("fe80:") || ip.startsWith("fc") || ip.startsWith("fd");
}

export function readCookie(header: string | undefined, name: string): string | null {
  if (!header) return null;
  for (const part of header.split(";")) {
    const [k, ...v] = part.trim().split("=");
    if (k === name) return decodeURIComponent(v.join("="));
  }
  return null;
}

/** 从 User-Agent 猜个好认的名字：「iPhone」「iPad」「Android 手机」。 */
export function deviceNameFromUa(ua: string | undefined): string {
  const s = ua ?? "";
  if (/iPhone/i.test(s)) return "iPhone";
  if (/iPad/i.test(s)) return "iPad";
  if (/Android/i.test(s)) return /Mobile/i.test(s) ? "Android 手机" : "Android 平板";
  if (/Macintosh/i.test(s)) return "Mac 浏览器";
  if (/Windows/i.test(s)) return "Windows 电脑";
  return "浏览器";
}

/**
 * 手机连进来时，哪些接口不让用：改 Key、改接口和设置、建 Git、开关局域网、上传图标。
 * 派活、批准、看结果、跑日常任务这些都能用。
 */
export function lanBlocked(method: string, pathname: string): boolean {
  if (method === "GET" || method === "HEAD") {
    return pathname.startsWith("/api/lan") || pathname === "/api/privacy";
  }
  return [
    "/api/config",
    "/api/keys",
    "/api/setup",
    "/api/lan",
    "/api/workspace",
    "/api/workspaces",
    "/api/memory",
    "/api/routines",
    "/api/icons",
    "/api/roles",
    "/api/fallback",
    "/api/models",
    "/api/safety",
  ].some((p) => pathname === p || pathname.startsWith(`${p}/`));
}

/** 浏览器里判断自己是不是在手机上（通过局域网地址打开）。 */
export function isRemoteHost(hostname: string): boolean {
  return !["127.0.0.1", "localhost", "::1", "[::1]"].includes(hostname);
}
