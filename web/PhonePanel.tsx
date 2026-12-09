import { useCallback, useEffect, useState } from "react";

import { isTailscaleAddress, type DeviceView } from "../shared/lan";

interface LanInfo {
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

function ago(at: number, now: number): string {
  const min = Math.floor((now - at) / 60_000);
  if (min < 1) return "刚刚用过";
  if (min < 60) return `${min} 分钟前用过`;
  const h = Math.floor(min / 60);
  return h < 24 ? `${h} 小时前用过` : `${Math.floor(h / 24)} 天前用过`;
}

async function call(path: string, init?: RequestInit): Promise<LanInfo | null> {
  try {
    const res = await fetch(path, init);
    return res.ok ? ((await res.json()) as LanInfo) : null;
  } catch {
    return null;
  }
}

/**
 * 设置 → 接口与环境 →「在手机上用」：一个开关；打开后给一张二维码，手机相机一扫就连上。
 * 连过的手机列在下面，随时移除。默认关，只对同一个 Wi-Fi 开放。
 */
export function PhonePanel() {
  const [info, setInfo] = useState<LanInfo | null>(null);
  const [busy, setBusy] = useState(false);

  const load = useCallback(async () => {
    const next = await call("/api/lan");
    if (next) setInfo(next);
  }, []);

  useEffect(() => {
    void load();
  }, [load]);

  // 开着时每几秒看一眼：手机扫完码，这边马上显示出来，码也会自动换新的。
  useEffect(() => {
    if (!info?.running) return;
    const timer = window.setInterval(() => void load(), 4000);
    return () => window.clearInterval(timer);
  }, [info?.running, load]);

  const toggle = async (enabled: boolean) => {
    setBusy(true);
    const next = await call("/api/lan", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ enabled }),
    });
    if (next) setInfo(next);
    setBusy(false);
  };

  const remove = async (id: string) => {
    const next = await call(`/api/lan/devices/${encodeURIComponent(id)}`, { method: "DELETE" });
    if (next) setInfo(next);
  };

  const refresh = async () => {
    const next = await call("/api/lan/code", { method: "POST" });
    if (next) setInfo(next);
  };

  const now = Date.now();
  const on = info?.enabled ?? false;

  return (
    <section aria-label="在手机上用" className="rounded-2xl bg-side px-3.5 py-3">
      <label className="flex items-center gap-3">
        <span className="min-w-0 flex-1">
          <span className="block text-[0.867rem] font-medium text-ink">在手机上用</span>
          <span className="block text-[0.733rem] text-muted">手机扫码就能派活、看进度、收下。同一个 Wi-Fi 或 Tailscale 下可用。</span>
        </span>
        <input
          aria-label="在手机上用"
          checked={on}
          className="wb-switch"
          disabled={busy || !info}
          onChange={(e) => void toggle(e.target.checked)}
          role="switch"
          type="checkbox"
        />
      </label>

      {on ? (
        <div className="mt-3 space-y-3 border-t border-line pt-3">
          {info?.qrSvg ? (
            <div className="flex items-center gap-4">
              {/* 二维码一直用白底，深色模式下相机也认得出 */}
              <div
                aria-label="配对二维码"
                className="wb-qr shrink-0"
                dangerouslySetInnerHTML={{ __html: info.qrSvg }}
                role="img"
              />
              <div className="min-w-0 space-y-1.5">
                <p className="text-[0.867rem] text-ink">用手机相机扫一下</p>
                <p className="text-[0.733rem] text-muted">
                  这张码 10 分钟内有效，扫过一次就自动换新的。手机上改不了 Key 和设置。
                </p>
                <button
                  className="press rounded-lg border border-line px-2.5 py-1 text-[0.733rem] text-muted hover:bg-fill hover:text-ink"
                  onClick={() => void refresh()}
                  type="button"
                >
                  换一张
                </button>
              </div>
            </div>
          ) : (
            <p className="text-[0.8rem] text-muted">{info?.message ?? "正在打开…"}</p>
          )}

          {info?.urls[0] ? (
            <p className="text-[0.733rem] text-muted">
              {isTailscaleAddress(new URL(info.urls[0]).hostname)
                ? "走的是 Tailscale：手机也登同一个 Tailscale 账号，在外面也能连；电脑睡着或合上盖子就连不上。地址 "
                : "手机和电脑要连同一个 Wi-Fi；电脑睡着或合上盖子就连不上。想在外面也能用，两边都装 Tailscale 登同一个账号，再换一张二维码。地址 "}
              <span className="select-all text-ink tabular-nums">{info.urls[0]}</span>
            </p>
          ) : null}

          {info && info.devices.length > 0 ? (
            <div>
              <p className="mb-1 text-[0.733rem] text-muted">连过的设备</p>
              <ul className="divide-y divide-line">
                {info.devices.map((d) => (
                  <li className="flex items-center gap-2 py-1.5" key={d.id}>
                    <span className="min-w-0 flex-1">
                      <span className="block text-[0.8rem] text-ink">{d.name}</span>
                      <span className="block text-[0.667rem] text-muted">{ago(d.lastSeenAt, now)}</span>
                    </span>
                    <button
                      className="press rounded-lg px-2 py-1 text-[0.733rem] text-danger hover:bg-fill"
                      onClick={() => void remove(d.id)}
                      type="button"
                    >
                      移除
                    </button>
                  </li>
                ))}
              </ul>
            </div>
          ) : null}
        </div>
      ) : info && info.devices.length > 0 ? (
        <p className="mt-1.5 text-[0.733rem] text-muted">{`关着时手机连不进来；连过的 ${info.devices.length} 台设备再打开后不用重新扫。`}</p>
      ) : null}
    </section>
  );
}
