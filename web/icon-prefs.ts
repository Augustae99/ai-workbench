import { useEffect, useSyncExternalStore } from "react";

import type { WorkbenchConfig } from "../shared/types";

/**
 * 头像偏好（用户自己上传的图标），全局一份。
 * 由主窗口和小面板各自从最新设置同步进来，所有 ProviderIcon 直接读，不用一层层传。
 */
export interface IconPrefs {
  readonly customIcons: Readonly<Partial<Record<string, number>>>;
}

let prefs: IconPrefs = { customIcons: {} };
const listeners = new Set<() => void>();

export function setIconPrefs(next: IconPrefs) {
  if (JSON.stringify(next.customIcons) === JSON.stringify(prefs.customIcons)) return;
  prefs = next;
  for (const listener of listeners) listener();
}

export function useIconPrefs(): IconPrefs {
  return useSyncExternalStore(
    (listener) => {
      listeners.add(listener);
      return () => listeners.delete(listener);
    },
    () => prefs,
  );
}

/** 在顶层组件里调用：设置一变，全部头像跟着变。 */
export function useSyncIconPrefs(config: Pick<WorkbenchConfig, "customIcons"> | null | undefined) {
  const icons = JSON.stringify(config?.customIcons ?? {});
  useEffect(() => {
    setIconPrefs({ customIcons: JSON.parse(icons) as IconPrefs["customIcons"] });
  }, [icons]);
}

export function customIconUrl(provider: string, version: number): string {
  return `/api/icons/${encodeURIComponent(provider)}?v=${version}`;
}
