import { cp, mkdir } from "node:fs/promises";
import { resolve } from "node:path";

const source = resolve(process.cwd(), "server/infrastructure/db/migrations");
const destination = resolve(process.cwd(), "dist/server/migrations");

await mkdir(destination, { recursive: true });
await cp(source, destination, { recursive: true, force: true });
console.log("数据库迁移文件已复制到生产构建目录");
