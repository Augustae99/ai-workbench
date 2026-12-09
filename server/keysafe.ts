import { execFileSync } from "node:child_process";
import { createCipheriv, createDecipheriv, randomBytes } from "node:crypto";

export interface EncryptedKeys {
  readonly v: 2;
  readonly alg: "aes-256-gcm";
  readonly iv: string;
  readonly tag: string;
  readonly data: string;
}

const KEYCHAIN_ACCOUNT = "master-key";
let cachedMaster: Buffer | null | undefined;

function serviceName(): string {
  return process.env.WORKBENCH_KEYCHAIN_SERVICE?.trim() || "AI Workbench";
}

function findMaster(): string | null {
  if (process.platform !== "darwin") return null;
  try {
    const out = execFileSync(
      "/usr/bin/security",
      ["find-generic-password", "-s", serviceName(), "-a", KEYCHAIN_ACCOUNT, "-w"],
      { encoding: "utf8", timeout: 4000, stdio: ["ignore", "pipe", "ignore"] },
    );
    const secret = out.trim();
    return secret || null;
  } catch {
    return null;
  }
}

function createMaster(): string | null {
  if (process.platform !== "darwin") return null;
  const secret = randomBytes(32).toString("base64");
  try {
    execFileSync(
      "/usr/bin/security",
      [
        "add-generic-password",
        "-s",
        serviceName(),
        "-a",
        KEYCHAIN_ACCOUNT,
        "-w",
        secret,
        "-U",
      ],
      { timeout: 4000, stdio: ["ignore", "ignore", "ignore"] },
    );
    return secret;
  } catch {
    return null;
  }
}

/**
 * Master key lives in the macOS Keychain. If it can't be read/created, return
 * null and callers fall back to the old plaintext file (never crash the app).
 */
export function getMasterKey(): Buffer | null {
  if (cachedMaster !== undefined) return cachedMaster;
  let secret = findMaster();
  if (!secret) secret = createMaster();
  if (!secret) {
    cachedMaster = null;
    return null;
  }
  const key = Buffer.from(secret, "base64");
  if (key.length !== 32) {
    cachedMaster = null;
    return null;
  }
  // Read it back once: only migrate if the Keychain will be usable later.
  if (findMaster() !== secret) {
    cachedMaster = null;
    return null;
  }
  cachedMaster = key;
  return key;
}

export function isEncryptedKeys(value: unknown): value is EncryptedKeys {
  if (!value || typeof value !== "object") return false;
  const item = value as Partial<EncryptedKeys>;
  return (
    item.v === 2 &&
    item.alg === "aes-256-gcm" &&
    typeof item.iv === "string" &&
    typeof item.tag === "string" &&
    typeof item.data === "string"
  );
}

export function encryptText(plaintext: string, key: Buffer): EncryptedKeys {
  const iv = randomBytes(12);
  const cipher = createCipheriv("aes-256-gcm", key, iv);
  const data = Buffer.concat([cipher.update(plaintext, "utf8"), cipher.final()]);
  return {
    v: 2,
    alg: "aes-256-gcm",
    iv: iv.toString("base64"),
    tag: cipher.getAuthTag().toString("base64"),
    data: data.toString("base64"),
  };
}

export function decryptText(envelope: EncryptedKeys, key: Buffer): string | null {
  try {
    if (key.length !== 32) return null;
    const iv = Buffer.from(envelope.iv, "base64");
    const tag = Buffer.from(envelope.tag, "base64");
    if (iv.length !== 12 || tag.length !== 16) return null;
    const decipher = createDecipheriv("aes-256-gcm", key, iv);
    decipher.setAuthTag(tag);
    const data = Buffer.concat([
      decipher.update(Buffer.from(envelope.data, "base64")),
      decipher.final(),
    ]);
    return data.toString("utf8");
  } catch {
    return null;
  }
}

export function resetMasterKeyCache(): void {
  cachedMaster = undefined;
}
