import { appendFileSync, closeSync, existsSync, mkdirSync, openSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { resolve } from "node:path";

import { startOneLifeServer } from "../../server/http/serverRuntime";
import { describeFailure, startLocalRuntimeContext } from "./localRuntime";

const clientPidIndex = process.argv.indexOf("--client-pid");
const clientPid = Number(process.argv[clientPidIndex + 1]);
if (!Number.isInteger(clientPid) || clientPid <= 0) {
  throw new Error("dev:player:internal 必须接收合法的 --client-pid");
}

const controlDirectory = resolve(process.cwd(), "var/player-runtime-control");
const lockPath = resolve(controlDirectory, "startup.lock");
const runtimeStatePath = resolve(controlDirectory, "runtime.json");
const stopRequestPath = resolve(controlDirectory, "stop.request");
const logPath = resolve(process.cwd(), "var/logs/player-runtime.log");
mkdirSync(controlDirectory, { recursive: true });
mkdirSync(resolve(process.cwd(), "var/logs"), { recursive: true });

const log = (message: string) => {
  appendFileSync(logPath, `${new Date().toISOString()} ${message}\n`, "utf8");
};
const processExists = (processId: number) => {
  try {
    process.kill(processId, 0);
    return true;
  } catch (error) {
    return (error as NodeJS.ErrnoException).code === "EPERM";
  }
};

const acquireStartupLock = async () => {
  for (let attempt = 0; attempt < 80; attempt += 1) {
    try {
      const descriptor = openSync(lockPath, "wx");
      writeFileSync(descriptor, String(process.pid), "utf8");
      closeSync(descriptor);
      return true;
    } catch (error) {
      if ((error as NodeJS.ErrnoException).code !== "EEXIST") throw error;
      const ownerPid = Number(readFileSync(lockPath, "utf8"));
      if (!Number.isInteger(ownerPid) || !processExists(ownerPid)) {
        rmSync(lockPath, { force: true });
        continue;
      }
      try {
        const response = await fetch("http://127.0.0.1:4310/api/ready", { signal: AbortSignal.timeout(500) });
        if (response.ok) return false;
      } catch {
        // 另一个启动器仍在初始化，继续等待唯一运行时成为 ready。
      }
      await new Promise((resolvePromise) => setTimeout(resolvePromise, 250));
    }
  }
  throw new Error("本地玩家运行时在 20 秒内没有完成唯一启动");
};

const ownsStartupLock = await acquireStartupLock();
if (!ownsStartupLock) process.exit(0);

rmSync(stopRequestPath, { force: true });
let localRuntime: Awaited<ReturnType<typeof startLocalRuntimeContext>> | null = null;
let serverRuntime: Awaited<ReturnType<typeof startOneLifeServer>> | null = null;
let stopping = false;
let stopReason = "player_exit";

const requestStop = (reason: string) => {
  if (stopping) return;
  stopping = true;
  stopReason = reason;
};
process.on("SIGINT", () => requestStop("SIGINT"));
process.on("SIGTERM", () => requestStop("SIGTERM"));

try {
  log(`starting clientPid=${clientPid}`);
  localRuntime = await startLocalRuntimeContext();
  Object.assign(process.env, localRuntime.environment);
  serverRuntime = await startOneLifeServer();
  writeFileSync(runtimeStatePath, JSON.stringify({
    processId: process.pid,
    clientPid,
    databaseDirectory: localRuntime.databaseDirectory,
    databasePort: localRuntime.databasePort,
    serverUrl: serverRuntime.url,
    startedAt: new Date().toISOString(),
  }, null, 2), "utf8");
  log(`ready databaseDirectory=${localRuntime.databaseDirectory}`);

  let idleAfterPrimaryExit = 0;
  while (!stopping) {
    await new Promise((resolvePromise) => setTimeout(resolvePromise, 500));
    if (existsSync(stopRequestPath)) {
      requestStop("stop_request");
      continue;
    }
    if (processExists(clientPid)) {
      idleAfterPrimaryExit = 0;
      continue;
    }
    idleAfterPrimaryExit = serverRuntime.activePlayerConnections() === 0 ? idleAfterPrimaryExit + 500 : 0;
    if (idleAfterPrimaryExit >= 5_000) requestStop("player_exit");
  }
} catch (error) {
  log(`failed ${describeFailure(error)}`);
  process.exitCode = 1;
} finally {
  if (serverRuntime) {
    try {
      await serverRuntime.close(stopReason);
    } catch (error) {
      log(`server stop failed ${describeFailure(error)}`);
      process.exitCode = 1;
    }
  }
  if (localRuntime) {
    try {
      await localRuntime.postgres.stop();
    } catch (error) {
      log(`postgres stop failed ${describeFailure(error)}`);
      process.exitCode = 1;
    }
  }
  rmSync(runtimeStatePath, { force: true });
  rmSync(stopRequestPath, { force: true });
  rmSync(lockPath, { force: true });
  log(`stopped reason=${stopReason}`);
}
