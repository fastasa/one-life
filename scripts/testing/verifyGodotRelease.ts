import { existsSync, readFileSync, statSync } from "node:fs";
import { resolve } from "node:path";

import {
  fileSha256,
  godotReleaseManifestPath,
  godotReleasePath,
  godotSourceDigest,
} from "../build/godotRelease";

if (!existsSync(godotReleasePath) || !existsSync(godotReleaseManifestPath)) {
  throw new Error("Godot Windows 正式构建或构建清单不存在，请先执行 npm run build:godot:windows");
}

const exportPreset = readFileSync(resolve("clients/godot/export_presets.cfg"), "utf8");
if (!exportPreset.includes('custom_features="local_development"')) {
  throw new Error("当前仓库内 Windows EXE 必须声明 local_development，保证无预启动服务时可进入唯一开发存档链");
}

const manifest = JSON.parse(readFileSync(godotReleaseManifestPath, "utf8")) as {
  schemaVersion: number;
  sourceSha256: string;
  executableSha256: string;
  executableBytes: number;
};
const currentSourceSha256 = godotSourceDigest();
const currentExecutableSha256 = fileSha256(godotReleasePath);
const currentExecutableBytes = statSync(godotReleasePath).size;

if (manifest.schemaVersion !== 1) throw new Error("Godot 构建清单版本不受支持");
if (manifest.sourceSha256 !== currentSourceSha256) throw new Error("Godot 正式 EXE 已落后于当前源码，请重新导出");
if (manifest.executableSha256 !== currentExecutableSha256 || manifest.executableBytes !== currentExecutableBytes) {
  throw new Error("Godot 正式 EXE 与构建清单不一致");
}

console.log(JSON.stringify({ godotReleaseFresh: true, executableBytes: currentExecutableBytes, executableSha256: currentExecutableSha256 }));
