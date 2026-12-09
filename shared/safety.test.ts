import { describe, expect, it } from "vitest";

import { folderRisk, isSecretFile, mergeIgnore, safetyHeadline, safetyReport } from "./safety";

const H = "/Users/me";

describe("文件夹能不能交给 AI", () => {
  it("整块硬盘、用户文件夹、系统和登录信息的地方一律不让选", () => {
    for (const p of ["/", "/Users/me", "/Users/me/", "/Users", "/System/Library", "/Applications/X.app", "/Users/me/.ssh", "/Users/me/.claude/x", "/Users/me/Library", "/Users/me/Library/Application Support/AI Desk", "/Users/me/ai-desk", ""]) {
      expect(folderRisk(p, H).level, p).toBe("block");
    }
  });
  it("桌面、文稿根目录提醒换；里面的专门文件夹可以；资源库里自己建的文件夹也可以", () => {
    expect(folderRisk("/Users/me/Desktop", H).level).toBe("warn");
    expect(folderRisk("/Users/me/Documents/AI工作台项目", H).level).toBe("ok");
    expect(folderRisk("/Users/me/Library/Projects/my-app", H).level).toBe("ok");
    expect(folderRisk("/Volumes/盘/项目", H).level).toBe("ok");
    expect(folderRisk("/Volumes/盘", H).level).toBe("block");
  });
});

describe("私密文件", () => {
  it("认得出 .env、钥匙、证书；示例文件和公钥不算", () => {
    for (const f of [".env", "app/.env.local", "server.pem", "a/id_rsa", "credentials.json", "secrets.yaml", ".npmrc"]) expect(isSecretFile(f), f).toBe(true);
    for (const f of [".env.example", "id_rsa.pub", "README.md", "src/key.ts", "environment.ts"]) expect(isSecretFile(f), f).toBe(false);
  });
  it(".gitignore 只补缺的行，不重复、不动原来的", () => {
    const once = mergeIgnore("node_modules\n.env\n");
    expect(once.startsWith("node_modules\n.env\n")).toBe(true);
    expect(once.match(/^\.env$/gm)).toHaveLength(1);
    expect(once).toContain("*.pem");
    expect(mergeIgnore(once)).toBe(once);
  });
});

describe("安全检查清单", () => {
  const base = { folder: "/Users/me/proj", home: H, folderExists: true, protectedByCopy: true, exposedSecrets: [], writers: ["执行"] };
  it("都好的时候全是绿的，首页不说话", () => {
    const items = safetyReport(base);
    expect(items.every((i) => i.state === "ok")).toBe(true);
    expect(safetyHeadline(items)).toBeNull();
  });
  it("没开副本保护：红的，带「开启副本保护」", () => {
    const items = safetyReport({ ...base, protectedByCopy: false });
    const copy = items.find((i) => i.id === "copy")!;
    expect(copy).toMatchObject({ state: "bad", fix: "protect" });
    expect(safetyHeadline(items)).toBe("还没开副本保护");
  });
  it("密码文件进了副本：提醒并给「挡在副本外面」", () => {
    const s = safetyReport({ ...base, exposedSecrets: [".env"] }).find((i) => i.id === "secrets")!;
    expect(s).toMatchObject({ state: "warn", fix: "hide-secrets" });
  });
  it("文件夹选错了：给「换一个文件夹」", () => {
    expect(safetyReport({ ...base, folder: H }).find((i) => i.id === "folder")).toMatchObject({ state: "bad", fix: "pick-folder" });
  });
});
