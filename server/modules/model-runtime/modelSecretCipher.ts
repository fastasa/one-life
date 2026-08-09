import { createCipheriv, createDecipheriv, randomBytes } from "node:crypto";
import { chmodSync, existsSync, mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { dirname, resolve } from "node:path";

const decodeMasterKey = (value: string) => {
  const decoded = Buffer.from(value, "base64");
  if (decoded.length !== 32) throw new Error("MODEL_CONFIG_MASTER_KEY 必须是 32 字节密钥的 Base64 文本");
  return decoded;
};

const loadDevelopmentKey = (path: string) => {
  const resolved = resolve(path);
  if (existsSync(resolved)) return decodeMasterKey(readFileSync(resolved, "utf8").trim());
  mkdirSync(dirname(resolved), { recursive: true });
  const key = randomBytes(32);
  writeFileSync(resolved, key.toString("base64"), { encoding: "utf8", flag: "wx" });
  try {
    chmodSync(resolved, 0o600);
  } catch {
    // Windows ACL 不使用 POSIX mode；文件仍位于已忽略的本机 var/secrets 下。
  }
  return key;
};

export class ModelSecretCipher {
  private key: Buffer | null = null;

  public constructor(private readonly options: {
    appEnvironment: "development" | "test" | "production";
    configuredMasterKey?: string;
    developmentKeyPath: string;
  }) {}

  private masterKey() {
    if (this.key) return this.key;
    if (this.options.configuredMasterKey) {
      this.key = decodeMasterKey(this.options.configuredMasterKey);
      return this.key;
    }
    if (this.options.appEnvironment === "production") {
      throw new Error("生产环境保存或读取 API Key 前必须配置 MODEL_CONFIG_MASTER_KEY");
    }
    this.key = loadDevelopmentKey(this.options.developmentKeyPath);
    return this.key;
  }

  public encrypt(secret: string) {
    const iv = randomBytes(12);
    const cipher = createCipheriv("aes-256-gcm", this.masterKey(), iv);
    const encrypted = Buffer.concat([cipher.update(secret, "utf8"), cipher.final()]);
    return ["v1", iv.toString("base64"), cipher.getAuthTag().toString("base64"), encrypted.toString("base64")].join(":");
  }

  public decrypt(payload: string) {
    const [version, iv, tag, encrypted] = payload.split(":");
    if (version !== "v1" || !iv || !tag || !encrypted) throw new Error("模型 API Key 密文格式不受支持");
    const decipher = createDecipheriv("aes-256-gcm", this.masterKey(), Buffer.from(iv, "base64"));
    decipher.setAuthTag(Buffer.from(tag, "base64"));
    return Buffer.concat([decipher.update(Buffer.from(encrypted, "base64")), decipher.final()]).toString("utf8");
  }
}
