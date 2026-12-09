/** 礼盒拆没拆过、从哪天开始包：记在这台电脑上（主窗口和桌面小面板共用）。 */
// 礼盒拆没拆过，记在这台设备上。装上这版之前交来的不包。
export const GIFT_OPENED = "wb.gifts.opened";
const GIFT_SINCE = "wb.gifts.since";
export function giftSince(): number {
  try {
    const v = Number(localStorage.getItem(GIFT_SINCE));
    if (v > 0) return v;
    const now = Date.now();
    localStorage.setItem(GIFT_SINCE, String(now));
    return now;
  } catch {
    return Number.POSITIVE_INFINITY;
  }
}
export function openedGifts(): Set<string> {
  try {
    const raw = JSON.parse(localStorage.getItem(GIFT_OPENED) ?? "[]") as unknown;
    return new Set(Array.isArray(raw) ? raw.filter((x): x is string => typeof x === "string") : []);
  } catch {
    return new Set();
  }
}
export function markGiftOpened(id: string) {
  try {
    const list = [...openedGifts(), id].slice(-300);
    localStorage.setItem(GIFT_OPENED, JSON.stringify(list));
  } catch {
    // 记不住就下次再拆一次。
  }
}
export function reducedMotion(): boolean {
  return window.matchMedia?.("(prefers-reduced-motion: reduce)").matches ?? false;
}

