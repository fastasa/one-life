import { existsSync, mkdirSync, rmSync, writeFileSync } from "node:fs";
import { resolve } from "node:path";

import { createServer as createViteServer, type ViteDevServer } from "vite";

import { startOneLifeServer, type OneLifeServerRuntime } from "../../server/http/serverRuntime";
import { describeFailure, startLocalRuntimeContext } from "./localRuntime";

const runLocalDevelopment = async () => {
  const localRuntime = await startLocalRuntimeContext();
  Object.assign(process.env, localRuntime.environment);

  const controlDirectory = resolve(process.cwd(), "var/development-control");
  const stopRequestPath = resolve(controlDirectory, "stop.request");
  const runtimeStatePath = resolve(controlDirectory, "runtime.json");
  mkdirSync(controlDirectory, { recursive: true });
  rmSync(stopRequestPath, { force: true });

  let api: OneLifeServerRuntime | null = null;
  let web: ViteDevServer | null = null;
  let stopReason = "development_stop";
  let requestStop: ((reason: string) => void) | null = null;
  const stopRequested = new Promise<void>((resolveStop) => {
    requestStop = (reason: string) => {
      stopReason = reason;
      resolveStop();
    };
  });
  const onSignal = (signal: string) => requestStop?.(signal);

  try {
    api = await startOneLifeServer();
    web = await createViteServer({
      server: { host: "127.0.0.1", port: 4_311, strictPort: true },
    });
    await web.listen();
    web.printUrls();

    writeFileSync(runtimeStatePath, JSON.stringify({
      processId: process.pid,
      databaseDirectory: localRuntime.databaseDirectory,
      databasePort: localRuntime.databasePort,
      startedAt: new Date().toISOString(),
      playerClient: {
        serverUrl: api.url,
        tokenPath: localRuntime.playerClientTokenPath,
      },
    }, null, 2));

    const stopWatcher = setInterval(() => {
      if (existsSync(stopRequestPath)) requestStop?.("stop_request");
    }, 200);
    stopWatcher.unref();
    process.once("SIGINT", () => onSignal("SIGINT"));
    process.once("SIGTERM", () => onSignal("SIGTERM"));
    await stopRequested;
    clearInterval(stopWatcher);
  } finally {
    // 网络入口必须先停止接收请求并释放连接，最后才允许关闭 PostgreSQL。
    const closeResults = await Promise.allSettled([
      web?.close(),
      api?.close(stopReason),
    ].filter((operation): operation is Promise<void> => Boolean(operation)));
    await localRuntime.postgres.stop();
    rmSync(runtimeStatePath, { force: true });
    rmSync(stopRequestPath, { force: true });
    const failure = closeResults.find((result) => result.status === "rejected");
    if (failure?.status === "rejected") throw failure.reason;
  }
};

try {
  await runLocalDevelopment();
} catch (error) {
  console.error(describeFailure(error));
  process.exitCode = 1;
}
