import tailwindcss from "@tailwindcss/vite";
import react from "@vitejs/plugin-react";
import { defineConfig } from "vitest/config";

export default defineConfig({
  plugins: [react(), tailwindcss()],
  root: ".",
  server: {
    // 开发预览时把接口转给正在运行的工作台（默认 3210；桌面版端口用 WB_API 指定）。
    proxy: { "/api": process.env.WB_API ?? "http://127.0.0.1:3210" },
  },
  build: {
    outDir: "dist",
    emptyOutDir: true,
  },
  test: {
    // 自动检查常在 AI 干活、电脑正忙的时候跑：起本地服务的测试 5 秒不够，偶尔超时会把好好的活打回去。
    testTimeout: 20_000,
    // 工作台自己会在 .workbench-worktrees/ 下开代码复印件；别把副本里的测试再跑一遍。
    exclude: [
      "**/node_modules/**",
      "**/.git/**",
      "**/dist/**",
      "**/dist-electron/**",
      "**/release/**",
      "**/.workbench-worktrees/**",
    ],
  },
});
