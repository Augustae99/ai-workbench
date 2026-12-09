import { StrictMode } from "react";
import { createRoot } from "react-dom/client";

import { App } from "./App";
import { applyAppearanceToDom, DEFAULT_APPEARANCE, loadCachedAppearance } from "./appearance";
import "@fontsource/caveat/latin-500.css";
import "./styles.css";

applyAppearanceToDom(loadCachedAppearance() ?? DEFAULT_APPEARANCE);

// 桌面版窗口开了 macOS 毛玻璃时，侧边栏透出系统材质。
if (new URLSearchParams(window.location.search).get("vibrancy") === "1") {
  document.documentElement.classList.add("wb-vibrant");
}

createRoot(document.getElementById("root")!).render(
  <StrictMode>
    <App />
  </StrictMode>,
);

