import { spawnSync } from "node:child_process";
import { copyFileSync, existsSync, mkdirSync, readFileSync, readdirSync, renameSync, rmSync, statSync, writeFileSync } from "node:fs";
import { resolve } from "node:path";

import {
  fileSha256,
  godotExecutable,
  godotProjectRoot,
  godotReleaseManifestPath,
  godotReleasePath,
  godotSourceDigest,
  projectRoot,
} from "./godotRelease";

if (!existsSync(godotExecutable)) throw new Error(`缺少锁定的 Godot 导出器：${godotExecutable}`);

const buildsDirectory = resolve(godotProjectRoot, "builds");
const temporaryRelease = resolve(buildsDirectory, "OneLife.next.exe");
const standardPreviousRelease = resolve(buildsDirectory, "OneLife.previous.exe");
const logPath = resolve(projectRoot, "var/godot/export-windows.log");
const isolatedAppData = resolve(projectRoot, "var/godot/roaming");
const isolatedLocalAppData = resolve(projectRoot, "var/godot/local");
mkdirSync(buildsDirectory, { recursive: true });
mkdirSync(resolve(projectRoot, "var/godot"), { recursive: true });
mkdirSync(isolatedAppData, { recursive: true });
mkdirSync(isolatedLocalAppData, { recursive: true });
rmSync(temporaryRelease, { force: true });

const removePreviousRelease = (path: string) => {
  try {
    rmSync(path, { force: true });
    return true;
  } catch (error) {
    const code = (error as NodeJS.ErrnoException).code;
    if (code === "EPERM" || code === "EBUSY") {
      console.warn(`旧 EXE 仍在运行，暂时保留回滚副本：${path}`);
      return false;
    }
    throw error;
  }
};

for (const name of readdirSync(buildsDirectory)) {
  if (/^OneLife\.previous(?:\..+)?\.exe$/u.test(name)) removePreviousRelease(resolve(buildsDirectory, name));
}
const stamp = new Date().toISOString().replaceAll(":", "-").replaceAll(".", "-");
const previousRelease = existsSync(standardPreviousRelease)
  ? resolve(buildsDirectory, `OneLife.previous.${stamp}.exe`)
  : standardPreviousRelease;

const sourceSha256 = godotSourceDigest();
const result = spawnSync(godotExecutable, [
  "--headless",
  "--path", godotProjectRoot,
  "--disable-crash-handler",
  "--log-file", logPath,
  "--export-release", "Windows x86_64", temporaryRelease,
], {
  cwd: projectRoot,
  encoding: "utf8",
  env: { ...process.env, APPDATA: isolatedAppData, LOCALAPPDATA: isolatedLocalAppData },
});

if (result.stdout) process.stdout.write(result.stdout);
if (result.stderr) process.stderr.write(result.stderr);
const log = existsSync(logPath) ? readFileSync(logPath, "utf8") : "";
if (result.status !== 0 || !existsSync(temporaryRelease) || /SCRIPT ERROR|Parse Error|Compile Error|Export failed/i.test(log)) {
  rmSync(temporaryRelease, { force: true });
  throw new Error(`Godot Windows 导出失败，日志：${logPath}`);
}

if (process.argv.includes("--backup") && existsSync(godotReleasePath)) {
  const stamp = new Date().toISOString().replaceAll(":", "-").replace(/\.\d{3}Z$/, "Z");
  const backupDirectory = resolve(projectRoot, `var/backups/${stamp}_godot-release`);
  mkdirSync(backupDirectory, { recursive: true });
  copyFileSync(godotReleasePath, resolve(backupDirectory, "OneLife.exe"));
  console.log(`旧 EXE 已备份：${backupDirectory}`);
}

let movedCurrentRelease = false;
try {
  if (existsSync(godotReleasePath)) {
    renameSync(godotReleasePath, previousRelease);
    movedCurrentRelease = true;
  }
  renameSync(temporaryRelease, godotReleasePath);
} catch (error) {
  if (!existsSync(godotReleasePath) && movedCurrentRelease && existsSync(previousRelease)) renameSync(previousRelease, godotReleasePath);
  throw error;
}
removePreviousRelease(previousRelease);
const manifest = {
  schemaVersion: 1,
  builtAt: new Date().toISOString(),
  godotVersion: "4.7.1-stable.a13da4feb",
  sourceSha256,
  executableSha256: fileSha256(godotReleasePath),
  executableBytes: statSync(godotReleasePath).size,
};
writeFileSync(godotReleaseManifestPath, `${JSON.stringify(manifest, null, 2)}\n`, "utf8");
console.log(JSON.stringify(manifest));
