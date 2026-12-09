import { describe, expect, it } from "vitest";

import { deviceNameFromUa, isPrivateAddress, isTailscaleAddress, isRemoteHost, lanBlocked, readCookie } from "./lan";

describe("在手机上用：纯规则", () => {
  it("只认本机和私有网段", () => {
    for (const ip of ["192.168.1.8", "10.0.0.3", "172.16.4.1", "172.31.255.1", "::ffff:192.168.0.2", "127.0.0.1", "::1", "fe80::1", "fd12::3", "100.64.0.1", "100.101.7.9"]) {
      expect(isPrivateAddress(ip)).toBe(true);
    }
    for (const ip of ["8.8.8.8", "172.32.0.1", "100.63.255.1", "100.128.0.1", "::ffff:1.2.3.4", "2001:db8::1", "", undefined, "300.1.1.1"]) {
      expect(isPrivateAddress(ip)).toBe(false);
    }
  });

  it("认得 Tailscale 的地址：在外面也能连回家里的电脑", () => {
    expect(isTailscaleAddress("100.101.7.9")).toBe(true);
    expect(isTailscaleAddress("::ffff:100.64.0.1")).toBe(true);
    expect(isTailscaleAddress("fd7a:115c:a1e0::1")).toBe(true);
    expect(isTailscaleAddress("[fd7a:115c:a1e0::1]")).toBe(true);
    expect(isTailscaleAddress("192.168.1.8")).toBe(false);
    expect(isTailscaleAddress("[fd12::3]")).toBe(false);
    expect(isTailscaleAddress("100.128.0.1")).toBe(false);
  });

  it("手机上能派活、批准、看结果，但改不了 Key 和设置", () => {
    expect(lanBlocked("GET", "/api/snapshot")).toBe(false);
    expect(lanBlocked("GET", "/api/events")).toBe(false);
    expect(lanBlocked("POST", "/api/dispatch")).toBe(false);
    expect(lanBlocked("POST", "/api/workspaces")).toBe(true);
    expect(lanBlocked("DELETE", "/api/workspaces/ws-a")).toBe(true);
    expect(lanBlocked("GET", "/api/workspaces")).toBe(false);
    expect(lanBlocked("POST", "/api/memory")).toBe(true);
    expect(lanBlocked("POST", "/api/memory/digest")).toBe(true);
    expect(lanBlocked("POST", "/api/sessions/abc/approve")).toBe(false);
    expect(lanBlocked("POST", "/api/keys/deepseek")).toBe(true);
    expect(lanBlocked("POST", "/api/config")).toBe(true);
    expect(lanBlocked("POST", "/api/roles")).toBe(true);
    expect(lanBlocked("DELETE", "/api/lan/devices/x")).toBe(true);
    expect(lanBlocked("GET", "/api/lan")).toBe(true);
    expect(lanBlocked("GET", "/api/privacy")).toBe(true);
    // 前缀不能误伤：/api/configure 不是 /api/config
    expect(lanBlocked("POST", "/api/configure")).toBe(false);
  });

  it("读 cookie、认设备名、认是不是手机打开的", () => {
    expect(readCookie("a=1; wb_device=tok%3D; b=2", "wb_device")).toBe("tok=");
    expect(readCookie(undefined, "wb_device")).toBeNull();
    expect(deviceNameFromUa("Mozilla/5.0 (iPhone; CPU iPhone OS 19_0 like Mac OS X)")).toBe("iPhone");
    expect(deviceNameFromUa("Mozilla/5.0 (Linux; Android 16; Pixel) Mobile")).toBe("Android 手机");
    expect(isRemoteHost("127.0.0.1")).toBe(false);
    expect(isRemoteHost("localhost")).toBe(false);
    expect(isRemoteHost("192.168.1.8")).toBe(true);
  });
});
