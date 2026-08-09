import { resolve } from "node:path";

import { createColdPostgresBackup, verifyColdPostgresBackup } from "./coldPostgresBackup";

const workspaceRoot = resolve(process.cwd());
const sourceDirectory = resolve(workspaceRoot, "var/postgres/development");
const backupRoot = resolve(workspaceRoot, "var/backups/current-character-recreation");
const mode = process.argv[2] ?? "backup";
const argumentValue = (prefix: string) => process.argv.slice(3).find((value) => value.startsWith(prefix))?.slice(prefix.length);

if (mode === "backup") {
  const { manifestPath, manifest } = createColdPostgresBackup({
    workspaceRoot,
    sourceDirectory,
    backupRoot,
    label: "development-postgres",
  });
  verifyColdPostgresBackup({ workspaceRoot, backupRoot, manifestPath, expectedSourceDirectory: sourceDirectory });
  console.log(JSON.stringify({
    status: "verified",
    manifestPath,
    backupDirectory: manifest.backupDirectory,
    fileCount: manifest.fileCount,
    totalBytes: manifest.totalBytes,
    rootSha256: manifest.rootSha256,
  }));
} else if (mode === "verify") {
  const manifestPath = argumentValue("--manifest=");
  if (!manifestPath) throw new Error("verify 模式必须提供 --manifest=<path>");
  const manifest = verifyColdPostgresBackup({
    workspaceRoot,
    backupRoot,
    manifestPath,
    expectedSourceDirectory: sourceDirectory,
  });
  console.log(JSON.stringify({
    status: "verified",
    manifestPath: resolve(manifestPath),
    backupDirectory: manifest.backupDirectory,
    fileCount: manifest.fileCount,
    totalBytes: manifest.totalBytes,
    rootSha256: manifest.rootSha256,
  }));
} else {
  throw new Error("只支持 backup 或 verify 模式");
}
