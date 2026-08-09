import { spawn } from "node:child_process";
import { existsSync, mkdirSync, readFileSync, rmSync } from "node:fs";
import { createConnection } from "node:net";
import { resolve } from "node:path";

import { godotReleasePath } from "../build/godotRelease";

const wait = (milliseconds: number) => new Promise((resolvePromise) => setTimeout(resolvePromise, milliseconds));
const isPortOpen = (port: number) => new Promise<boolean>((resolvePort) => {
  const socket = createConnection({ host: "127.0.0.1", port });
  let settled = false;
  const finish = (open: boolean) => {
    if (settled) return;
    settled = true;
    socket.destroy();
    resolvePort(open);
  };
  socket.setTimeout(500);
  socket.once("connect", () => finish(true));
  socket.once("timeout", () => finish(false));
  socket.once("error", () => finish(false));
});
const deadline = Date.now() + 90_000;
const logPath = resolve("var/verification/godot-one-click.log");
const readyPath = resolve("var/verification/godot-one-click-ready.json");
const tracePath = resolve("var/verification/godot-one-click-trace.log");
const preferencesPath = resolve(process.env.APPDATA ?? "", "Godot/app_userdata/One Life/player_preferences.cfg");
mkdirSync(resolve("var/verification"), { recursive: true });
rmSync(logPath, { force: true });
rmSync(readyPath, { force: true });
rmSync(tracePath, { force: true });

const healthBefore = await fetch("http://127.0.0.1:4310/api/health", { signal: AbortSignal.timeout(500) })
  .then(() => true)
  .catch(() => false);
if (healthBefore) throw new Error("一键验证要求 4310 预先关闭，不能拿已启动服务冒充 EXE 自启动成功");
if (await isPortOpen(55_432)) throw new Error("一键验证要求 55432 预先关闭，不能复用已启动数据库冒充 EXE 自启动成功");

const player = spawn(godotReleasePath, ["--log-file", logPath], {
  cwd: resolve("clients/godot/builds"),
  detached: false,
  stdio: "ignore",
  windowsHide: false,
  env: {
    ...process.env,
    ONE_LIFE_VERIFICATION_READY_PATH: readyPath,
    ONE_LIFE_VERIFICATION_TRACE_PATH: tracePath,
  },
});

try {
  let readyLifeId = "";
  let lives: Array<{ id: string; name: string }> = [];
  while (Date.now() < deadline) {
    await wait(250);
    if (existsSync(readyPath)) {
      readyLifeId = (JSON.parse(readFileSync(readyPath, "utf8")) as { lifeId?: string }).lifeId ?? "";
    }
    try {
      const sessionResponse = await fetch("http://127.0.0.1:4310/api/player/local-session", {
        method: "POST",
        signal: AbortSignal.timeout(500),
      });
      if (sessionResponse.ok) {
        const session = await sessionResponse.json() as { accessToken: string };
        const livesResponse = await fetch("http://127.0.0.1:4310/api/player/lives", {
          headers: { Authorization: `Bearer ${session.accessToken}` },
          signal: AbortSignal.timeout(500),
        });
        if (livesResponse.ok) lives = ((await livesResponse.json()) as { lives: typeof lives }).lives;
      }
    } catch {
      // EXE 正在启动同一数据链，继续轮询明确的 ready 与快照证据。
    }
    if (readyLifeId && lives.some((life) => life.id === readyLifeId)) break;
  }

  if (!readyLifeId) throw new Error(`Windows EXE 未在 90 秒内载入服务端存档；日志：${logPath}`);
  if (lives.length === 0) throw new Error("Windows EXE 启动后玩家接口没有返回任何持久化存档");
  if (!lives.some((life) => life.id === readyLifeId)) throw new Error("Windows EXE 载入的人生不在同一玩家存档列表中");
  const preferredLifeId = existsSync(preferencesPath)
    ? /last_life_id="([0-9a-f-]{36})"/i.exec(readFileSync(preferencesPath, "utf8"))?.[1] ?? ""
    : "";
  if (preferredLifeId && readyLifeId !== preferredLifeId) {
    throw new Error(`Windows EXE 没有优先恢复上次成功存档：期望 ${preferredLifeId}，实际 ${readyLifeId}`);
  }
  console.log(JSON.stringify({ oneClickReady: true, lives: lives.length, readyLifeId, preferredLifeId }));
} finally {
  player.kill();
}

const shutdownDeadline = Date.now() + 20_000;
while (Date.now() < shutdownDeadline) {
  const alive = await fetch("http://127.0.0.1:4310/api/health", { signal: AbortSignal.timeout(500) })
    .then(() => true)
    .catch(() => false);
  if (!alive && !await isPortOpen(55_432)) break;
  await wait(500);
}
const stillAlive = await fetch("http://127.0.0.1:4310/api/health", { signal: AbortSignal.timeout(500) })
  .then(() => true)
  .catch(() => false);
if (stillAlive) throw new Error("Windows EXE 退出后本地玩家服务没有在宽限期内关闭");
if (await isPortOpen(55_432)) throw new Error("Windows EXE 退出后嵌入式 PostgreSQL 没有在宽限期内关闭");
