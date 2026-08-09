import { existsSync, mkdirSync } from "node:fs";
import { dirname, resolve } from "node:path";
import { execFile } from "node:child_process";
import { promisify } from "node:util";

import EmbeddedPostgres from "embedded-postgres";

const execFileAsync = promisify(execFile);

export type EmbeddedPostgresConfiguration = {
  databaseDirectory: string;
  port: number;
  user: string;
  password: string;
  database: string;
  persistent: boolean;
  verbose?: boolean;
};

export class LocalEmbeddedPostgres {
  private readonly postgres: EmbeddedPostgres;
  private started = false;

  public constructor(private readonly configuration: EmbeddedPostgresConfiguration) {
    const databaseDirectory = resolve(configuration.databaseDirectory);
    mkdirSync(dirname(databaseDirectory), { recursive: true });
    this.postgres = new EmbeddedPostgres({
      databaseDir: databaseDirectory,
      port: configuration.port,
      user: configuration.user,
      password: configuration.password,
      authMethod: "scram-sha-256",
      persistent: configuration.persistent,
      // Windows 中文系统区域没有与代码页名称对应的 PostgreSQL 文本搜索配置。
      // 本地开发数据库统一使用稳定、可复现的 UTF-8 C 区域，避免继承宿主机区域设置。
      initdbFlags: ["--locale=C", "--encoding=UTF8"],
      // PostgreSQL 18 默认 worker AIO；Windows 受限令牌下其 io_worker 可能在主进程退出后残留。
      // 本地开发/测试数据量很小，使用 sync 保持正常停库和可重复备份；生产数据库不读取此启动器配置。
      postgresFlags: ["-c", "io_method=sync"],
      onLog: configuration.verbose ? console.log : () => undefined,
      onError: console.error,
    });
  }

  public get connectionString() {
    const user = encodeURIComponent(this.configuration.user);
    const password = encodeURIComponent(this.configuration.password);
    const database = encodeURIComponent(this.configuration.database);
    return `postgresql://${user}:${password}@127.0.0.1:${this.configuration.port}/${database}`;
  }

  public async start() {
    const versionMarker = resolve(this.configuration.databaseDirectory, "PG_VERSION");
    if (!existsSync(versionMarker)) await this.postgres.initialise();
    await this.postgres.start();
    this.started = true;
    await this.ensureDatabase();
  }

  public async stop() {
    if (!this.started) return;
    this.started = false;
    if (process.platform !== "win32") {
      await this.postgres.stop();
      return;
    }
    const managed = this.postgres as unknown as { process?: { exitCode: number | null } };
    if (!managed.process || managed.process.exitCode !== null) {
      delete managed.process;
      return;
    }
    const { pg_ctl: pgControlPath } = await import("@embedded-postgres/windows-x64");
    await execFileAsync(pgControlPath, [
      "stop",
      `--pgdata=${resolve(this.configuration.databaseDirectory)}`,
      "--mode=fast",
      "--wait",
    ], { windowsHide: true });
    // 上游退出钩子会再次调用 stop；清除已经正常退出的进程引用，避免等待过期的 exit 事件。
    delete managed.process;
  }

  private async ensureDatabase() {
    const client = this.postgres.getPgClient("postgres", "127.0.0.1");
    await client.connect();
    try {
      const result = await client.query<{ exists: boolean }>(
        "select exists(select 1 from pg_database where datname = $1) as exists",
        [this.configuration.database],
      );
      if (!result.rows[0]?.exists) {
        const escapedName = this.configuration.database.replaceAll('"', '""');
        await client.query(`create database "${escapedName}"`);
      }
    } finally {
      await client.end();
    }
  }
}
