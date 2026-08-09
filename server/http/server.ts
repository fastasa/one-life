import { existsSync } from "node:fs";
import { resolve } from "node:path";

import { startOneLifeServer } from "./serverRuntime";

const environmentFile = resolve(process.cwd(), ".env");
if (existsSync(environmentFile)) process.loadEnvFile(environmentFile);

const runtime = await startOneLifeServer();

let closing = false;
const close = async (signal: string) => {
  if (closing) return;
  closing = true;
  try {
    await runtime.close(signal);
  } catch (error) {
    console.error("HTTP 服务关闭失败", error);
    process.exitCode = 1;
  }
};

process.on("SIGINT", () => void close("SIGINT"));
process.on("SIGTERM", () => void close("SIGTERM"));
