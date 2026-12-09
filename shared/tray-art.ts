/**
 * 菜单栏图标：App 图标的单色简化版——一个小窗口，左边三颗圆点（三位 AI），右边一个对勾（批准收工）。
 * 画成黑色 + 透明度的「模板图」，macOS 会按菜单栏深浅色自动反色。
 * 纯函数、不依赖 Electron：返回 BGRA 位图，主进程用 nativeImage.createFromBitmap 生成图标。
 *
 * frame：哪颗圆点「跳起来」（变大）。-1 = 都不跳。依次切换 0→1→2 就是一个小波浪。
 */

export const TRAY_PT = 18;

interface Vec {
  readonly x: number;
  readonly y: number;
}

const DOTS: ReadonlyArray<Vec> = [
  { x: 5.4, y: 5.8 },
  { x: 5.4, y: 9 },
  { x: 5.4, y: 12.2 },
];
const CHECK: ReadonlyArray<Vec> = [
  { x: 8.6, y: 9.2 },
  { x: 10.6, y: 11.2 },
  { x: 14, y: 6.9 },
];

function segDist(p: Vec, a: Vec, b: Vec): number {
  const dx = b.x - a.x;
  const dy = b.y - a.y;
  const t = Math.max(0, Math.min(1, ((p.x - a.x) * dx + (p.y - a.y) * dy) / (dx * dx + dy * dy)));
  return Math.hypot(p.x - (a.x + t * dx), p.y - (a.y + t * dy));
}

/** 圆角矩形的有向距离（内部为负）。 */
function roundRectDist(p: Vec, x0: number, y0: number, x1: number, y1: number, r: number): number {
  const cx = (x0 + x1) / 2;
  const cy = (y0 + y1) / 2;
  const hx = (x1 - x0) / 2 - r;
  const hy = (y1 - y0) / 2 - r;
  const qx = Math.abs(p.x - cx) - hx;
  const qy = Math.abs(p.y - cy) - hy;
  return Math.hypot(Math.max(qx, 0), Math.max(qy, 0)) + Math.min(Math.max(qx, qy), 0) - r;
}

function inside(p: Vec, frame: number): boolean {
  if (Math.abs(roundRectDist(p, 1.6, 2.4, 16.4, 15.6, 3.6)) <= 0.7) return true;
  for (let i = 0; i < DOTS.length; i += 1) {
    const r = i === frame ? 1.55 : 1.1;
    if (Math.hypot(p.x - DOTS[i]!.x, p.y - DOTS[i]!.y) <= r) return true;
  }
  return segDist(p, CHECK[0]!, CHECK[1]!) <= 0.85 || segDist(p, CHECK[1]!, CHECK[2]!) <= 0.85;
}

/** 画一帧。scale=2 给视网膜屏（36×36 像素）。4×4 超采样抗锯齿。 */
export function trayBitmap(frame: number, scale = 2): { width: number; height: number; bgra: Uint8Array } {
  const size = TRAY_PT * scale;
  const bgra = new Uint8Array(size * size * 4);
  const SS = 4;
  for (let py = 0; py < size; py += 1) {
    for (let px = 0; px < size; px += 1) {
      let hits = 0;
      for (let sy = 0; sy < SS; sy += 1) {
        for (let sx = 0; sx < SS; sx += 1) {
          const p = { x: (px + (sx + 0.5) / SS) / scale, y: (py + (sy + 0.5) / SS) / scale };
          if (inside(p, frame)) hits += 1;
        }
      }
      const alpha = Math.round((hits / (SS * SS)) * 255);
      const i = (py * size + px) * 4;
      // 黑色 + alpha（预乘后仍是 0）；模板图只看 alpha。
      bgra[i + 3] = alpha;
    }
  }
  return { width: size, height: size, bgra };
}

export type TrayMood = "idle" | "working" | "waiting" | "error";

/**
 * 每一拍该显示哪一帧。
 * - 干活：圆点一直轮流跳（每拍换一颗）；
 * - 等你 / 出错：中间那颗一闪一闪；
 * - 空闲：大部分时间静止，每隔一会儿轻轻荡一个小波浪，告诉你它还醒着。
 */
export function trayFrame(mood: TrayMood, tick: number): number {
  if (mood === "working") return tick % 3;
  if (mood === "waiting" || mood === "error") return tick % 2 === 0 ? 1 : -1;
  const cycle = tick % 20;
  return cycle < 3 ? cycle : -1;
}

/** 菜单栏图标旁边的文字：有事等你时显示数字，其余时候不占地方。 */
export function trayTitle(waitingCount: number): string {
  if (waitingCount <= 0) return "";
  return waitingCount > 9 ? " 9+" : ` ${waitingCount}`;
}
