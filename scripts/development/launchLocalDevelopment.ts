import { execFile, spawn } from "node:child_process";
import { mkdirSync, writeFileSync } from "node:fs";
import { resolve } from "node:path";
import { promisify } from "node:util";

const execFileAsync = promisify(execFile);

const isElevatedWindowsProcess = async () => {
  if (process.platform !== "win32") return false;
  try {
    const { stdout } = await execFileAsync("whoami.exe", ["/groups"], { windowsHide: true });
    return stdout.includes("S-1-16-12288");
  } catch {
    return false;
  }
};

const requestStop = () => {
  const controlDirectory = resolve(process.cwd(), "var/development-control");
  mkdirSync(controlDirectory, { recursive: true });
  writeFileSync(resolve(controlDirectory, "stop.request"), new Date().toISOString(), "utf8");
};

const elevated = await isElevatedWindowsProcess();
// Node 24 不再保证能在 Windows 上直接 spawn `.cmd` 文件；交给 cmd.exe
// 解析固定参数，避免本地开发入口在真正启动服务前就以 EINVAL 退出。
const command = elevated ? "powershell.exe" : process.platform === "win32" ? "cmd.exe" : "npm";
const args = elevated
  ? [
      "-NoProfile",
      "-ExecutionPolicy", "Bypass",
      "-File", resolve("scripts/testing/runWithRestrictedToken.ps1"),
      "-CommandLine", "npm run dev:internal",
      "-WorkingDirectory", process.cwd(),
    ]
  : process.platform === "win32"
    ? ["/d", "/s", "/c", "npm.cmd", "run", "dev:internal"]
    : ["run", "dev:internal"];

if (elevated) {
  console.log("检测到管理员终端；正在自动使用普通权限启动本地 PostgreSQL 与 One Life 服务。");
}

const child = spawn(command, args, {
  cwd: process.cwd(),
  env: process.env,
  stdio: "inherit",
  windowsHide: true,
});

let stopping = false;
const stop = () => {
  if (stopping) return;
  stopping = true;
  requestStop();
};
process.on("SIGINT", stop);
process.on("SIGTERM", stop);

const exitCode = await new Promise<number>((resolveExit) => {
  child.once("error", (error) => {
    console.error(`无法启动本地开发环境：${error.message}`);
    resolveExit(1);
  });
  child.once("exit", (code) => resolveExit(code ?? 1));
});
process.exitCode = exitCode;
