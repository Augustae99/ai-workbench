import { contextBridge, ipcRenderer } from "electron";

contextBridge.exposeInMainWorld("workbenchDesktop", {
  isDesktop: true,
  pickFolder: () => ipcRenderer.invoke("desktop:pickFolder"),
  showInProject: (rel: string | null, sessionId?: string) =>
    ipcRenderer.invoke("desktop:showInProject", rel, sessionId) as Promise<boolean>,
  openResult: (rel: string, copyPath: string | null, sessionId?: string) =>
    ipcRenderer.invoke("desktop:openResult", rel, copyPath, sessionId) as Promise<boolean>,
  notify: (title: string, body: string, sessionId?: string) =>
    ipcRenderer.send("desktop:notify", { title, body, sessionId }),
  setBadge: (count: number) => ipcRenderer.send("desktop:setBadge", count),
  setDockIcon: (pngDataUrl: string | null) => ipcRenderer.send("desktop:setDockIcon", pngDataUrl),
  onFocusSession: (listener: (sessionId: string) => void) => {
    const handler = (_event: unknown, sessionId: string) => listener(sessionId);
    ipcRenderer.on("focus-session", handler);
    return () => ipcRenderer.removeListener("focus-session", handler);
  },
  mini: {
    openMain: (sessionId?: string) => ipcRenderer.send("mini:open-main", sessionId ?? ""),
    hide: () => ipcRenderer.send("mini:hide"),
  },
  onQuickAsk: (listener: () => void) => {
    const handler = () => listener();
    ipcRenderer.on("quick-ask", handler);
    return () => ipcRenderer.removeListener("quick-ask", handler);
  },
});
