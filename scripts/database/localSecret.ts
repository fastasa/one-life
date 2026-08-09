import { randomBytes } from "node:crypto";
import { chmodSync, existsSync, mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { dirname, resolve } from "node:path";

export const loadOrCreateLocalSecret = (path: string) => {
  const resolvedPath = resolve(path);
  if (existsSync(resolvedPath)) {
    const secret = readFileSync(resolvedPath, "utf8").trim();
    if (!secret) throw new Error(`本地密钥文件为空：${resolvedPath}`);
    return secret;
  }

  mkdirSync(dirname(resolvedPath), { recursive: true });
  const secret = randomBytes(32).toString("base64url");
  writeFileSync(resolvedPath, secret, { encoding: "utf8", flag: "wx", mode: 0o600 });
  try {
    chmodSync(resolvedPath, 0o600);
  } catch {
    // Windows ACL 不使用 POSIX mode；文件必须位于 Git 已忽略的本地目录。
  }
  return secret;
};
