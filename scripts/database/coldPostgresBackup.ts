import { createHash } from "node:crypto";
import {
  cpSync,
  existsSync,
  mkdirSync,
  readFileSync,
  readdirSync,
  statSync,
  writeFileSync,
} from "node:fs";
import { dirname, relative, resolve } from "node:path";

export type ColdPostgresBackupFile = {
  path: string;
  size: number;
  sha256: string;
};

export type ColdPostgresBackupManifest = {
  manifestVersion: 1;
  kind: "cold_postgres_directory_copy";
  createdAt: string;
  sourceDirectory: string;
  backupDirectory: string;
  fileCount: number;
  totalBytes: number;
  rootSha256: string;
  files: ColdPostgresBackupFile[];
};

const sha256 = (value: string | Buffer) => createHash("sha256").update(value).digest("hex");

const assertWithin = (root: string, path: string, label: string) => {
  const relativePath = relative(root, path).replaceAll("\\", "/");
  if (relativePath.startsWith("../") || relativePath === ".." || relativePath.startsWith("/")) {
    throw new Error(`${label} 越出允许目录：${path}`);
  }
};

const listFiles = (root: string): ColdPostgresBackupFile[] => {
  const files: ColdPostgresBackupFile[] = [];
  const visit = (directory: string) => {
    for (const entry of readdirSync(directory, { withFileTypes: true }).sort((left, right) => left.name.localeCompare(right.name))) {
      const path = resolve(directory, entry.name);
      if (entry.isDirectory()) {
        visit(path);
        continue;
      }
      if (!entry.isFile()) throw new Error(`PostgreSQL 数据目录含非普通文件：${path}`);
      const buffer = readFileSync(path);
      files.push({
        path: relative(root, path).replaceAll("\\", "/"),
        size: buffer.byteLength,
        sha256: sha256(buffer),
      });
    }
  };
  visit(root);
  return files;
};

const digestFiles = (files: readonly ColdPostgresBackupFile[]) => sha256(
  files.map((entry) => `${entry.path}\t${entry.size}\t${entry.sha256}`).join("\n"),
);

export const createColdPostgresBackup = (input: {
  workspaceRoot: string;
  sourceDirectory: string;
  backupRoot: string;
  label?: string;
}): { manifestPath: string; manifest: ColdPostgresBackupManifest } => {
  const workspaceRoot = resolve(input.workspaceRoot);
  const sourceDirectory = resolve(input.sourceDirectory);
  const backupRoot = resolve(input.backupRoot);
  assertWithin(workspaceRoot, sourceDirectory, "PostgreSQL 源目录");
  assertWithin(workspaceRoot, backupRoot, "PostgreSQL 备份根目录");
  if (!existsSync(resolve(sourceDirectory, "PG_VERSION"))) throw new Error("源目录不是 PostgreSQL 数据目录");
  if (existsSync(resolve(sourceDirectory, "postmaster.pid"))) {
    throw new Error("PostgreSQL 仍在运行，拒绝制作伪冷备份");
  }
  const stamp = new Date().toISOString().replaceAll(":", "-").replaceAll(".", "-");
  const label = (input.label ?? "postgres").replace(/[^a-zA-Z0-9_-]/g, "-");
  const backupDirectory = resolve(backupRoot, `${stamp}-${label}`);
  const manifestPath = `${backupDirectory}.manifest.json`;
  assertWithin(backupRoot, backupDirectory, "PostgreSQL 备份目录");
  if (existsSync(backupDirectory) || existsSync(manifestPath)) throw new Error("目标备份目录已经存在");
  mkdirSync(dirname(backupDirectory), { recursive: true });
  cpSync(sourceDirectory, backupDirectory, { recursive: true, errorOnExist: true });
  const files = listFiles(backupDirectory);
  if (files.length === 0) throw new Error("PostgreSQL 冷备份没有复制出任何文件");
  const manifest: ColdPostgresBackupManifest = {
    manifestVersion: 1,
    kind: "cold_postgres_directory_copy",
    createdAt: new Date().toISOString(),
    sourceDirectory,
    backupDirectory,
    fileCount: files.length,
    totalBytes: files.reduce((total, entry) => total + entry.size, 0),
    rootSha256: digestFiles(files),
    files,
  };
  writeFileSync(manifestPath, `${JSON.stringify(manifest, null, 2)}\n`, "utf8");
  return { manifestPath, manifest };
};

export const verifyColdPostgresBackup = (input: {
  workspaceRoot: string;
  backupRoot: string;
  manifestPath: string;
  expectedSourceDirectory?: string;
}): ColdPostgresBackupManifest => {
  const workspaceRoot = resolve(input.workspaceRoot);
  const backupRoot = resolve(input.backupRoot);
  const manifestPath = resolve(input.manifestPath);
  assertWithin(workspaceRoot, backupRoot, "PostgreSQL 备份根目录");
  assertWithin(backupRoot, manifestPath, "PostgreSQL 冷备份清单");
  const manifest = JSON.parse(readFileSync(manifestPath, "utf8")) as ColdPostgresBackupManifest;
  if (manifest.manifestVersion !== 1 || manifest.kind !== "cold_postgres_directory_copy") {
    throw new Error("PostgreSQL 冷备份清单版本或类型不受支持");
  }
  const backupDirectory = resolve(manifest.backupDirectory);
  assertWithin(backupRoot, backupDirectory, "PostgreSQL 冷备份目录");
  if (input.expectedSourceDirectory && resolve(manifest.sourceDirectory) !== resolve(input.expectedSourceDirectory)) {
    throw new Error("PostgreSQL 冷备份不是从预期数据目录制作的");
  }
  if (!existsSync(resolve(backupDirectory, "PG_VERSION"))) throw new Error("冷备份目录缺少 PG_VERSION");
  const actualFiles = listFiles(backupDirectory);
  if (actualFiles.length !== manifest.fileCount
    || actualFiles.reduce((total, entry) => total + entry.size, 0) !== manifest.totalBytes
    || digestFiles(actualFiles) !== manifest.rootSha256
    || JSON.stringify(actualFiles) !== JSON.stringify(manifest.files)) {
    throw new Error("PostgreSQL 冷备份文件数量、大小或 SHA-256 读回不一致");
  }
  return manifest;
};

export const coldBackupSize = (manifest: ColdPostgresBackupManifest) => {
  if (!statSync(manifest.backupDirectory).isDirectory()) throw new Error("冷备份目标不是目录");
  return manifest.totalBytes;
};
