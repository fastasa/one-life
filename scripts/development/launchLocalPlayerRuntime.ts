import { execFile, spawn } from "node:child_process";
import { mkdirSync, writeFileSync } from "node:fs";
import { resolve } from "node:path";
import { promisify } from "node:util";

const execFileAsync = promisify(execFile);

const clientPidIndex = process.argv.indexOf("--client-pid");
const clientPid = Number(process.argv[clientPidIndex + 1]);
if (!Number.isInteger(clientPid) || clientPid <= 0) {
  throw new Error("dev:player 必须接收合法的 --client-pid");
}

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
  const controlDirectory = resolve(process.cwd(), "var/player-runtime-control");
  mkdirSync(controlDirectory, { recursive: true });
  writeFileSync(resolve(controlDirectory, "stop.request"), new Date().toISOString(), "utf8");
};

const elevated = await isElevatedWindowsProcess();
const command = elevated ? "powershell.exe" : process.platform === "win32" ? "cmd.exe" : "npm";
const internalCommand = `npm run dev:player:internal -- --client-pid ${clientPid}`;
const args = elevated
  ? [
      "-NoProfile",
      "-ExecutionPolicy", "Bypass",
      "-File", resolve("scripts/testing/runWithRestrictedToken.ps1"),
      "-CommandLine", internalCommand,
      "-WorkingDirectory", process.cwd(),
    ]
  : process.platform === "win32"
    ? ["/d", "/s", "/c", "npm.cmd", "run", "dev:player:internal", "--", "--client-pid", String(clientPid)]
    : ["run", "dev:player:internal", "--", "--client-pid", String(clientPid)];

const child = spawn(command, args, {
  cwd: process.cwd(),
  env: process.env,
  stdio: "ignore",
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
  child.once("error", () => resolveExit(1));
  child.once("exit", (code) => resolveExit(code ?? 1));
});
process.exitCode = exitCode;
