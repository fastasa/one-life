import { createHash } from "node:crypto";
import { existsSync, readdirSync, readFileSync } from "node:fs";
import { relative, resolve } from "node:path";

export const projectRoot = resolve(process.cwd());
export const godotProjectRoot = resolve(projectRoot, "clients/godot");
// 主程序原生支持 --headless；直接调用它可避开 Windows 小型 console 启动壳偶发的
// CreateProcess error 193，同时仍锁定同一份 4.7.1 官方二进制。
export const godotExecutable = resolve(projectRoot, "tools/godot/4.7.1/Godot_v4.7.1-stable_win64.exe");
export const godotReleasePath = resolve(godotProjectRoot, "builds/OneLife.exe");
export const godotReleaseManifestPath = resolve(godotProjectRoot, "builds/OneLife.release.json");

const sourceEntries = ["project.godot", "export_presets.cfg", "assets", "scenes", "scripts", "themes"];

const collectFiles = (path: string): string[] => {
  if (!existsSync(path)) throw new Error(`Godot 构建输入不存在：${relative(projectRoot, path)}`);
  const entries = readdirSync(path, { withFileTypes: true });
  return entries.flatMap((entry) => {
    const child = resolve(path, entry.name);
    return entry.isDirectory() ? collectFiles(child) : entry.isFile() ? [child] : [];
  });
};

export const godotSourceDigest = () => {
  const files = sourceEntries.flatMap((entry) => {
    const path = resolve(godotProjectRoot, entry);
    return existsSync(path) && !readdirSafe(path) ? [path] : collectFiles(path);
  }).sort();
  const digest = createHash("sha256");
  for (const file of files) {
    digest.update(relative(godotProjectRoot, file).replaceAll("\\", "/"));
    digest.update("\0");
    digest.update(readFileSync(file));
    digest.update("\0");
  }
  return digest.digest("hex").toUpperCase();
};

const readdirSafe = (path: string) => {
  try {
    readdirSync(path);
    return true;
  } catch {
    return false;
  }
};

export const fileSha256 = (path: string) => createHash("sha256").update(readFileSync(path)).digest("hex").toUpperCase();
