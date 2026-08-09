import { existsSync, mkdirSync, writeFileSync } from "node:fs";
import { resolve } from "node:path";

const runtimeControls = ["development-control", "player-runtime-control"].map((directory) => {
  const controlDirectory = resolve(process.cwd(), "var", directory);
  return {
    controlDirectory,
    stopRequestPath: resolve(controlDirectory, "stop.request"),
    runtimeStatePath: resolve(controlDirectory, "runtime.json"),
  };
});
const activeControls = runtimeControls.filter(({ runtimeStatePath }) => existsSync(runtimeStatePath));

if (activeControls.length === 0) {
  console.log("没有由 One Life 启动器管理的开发服务需要停止");
  process.exit(0);
}

for (const control of activeControls) {
  mkdirSync(control.controlDirectory, { recursive: true });
  writeFileSync(control.stopRequestPath, new Date().toISOString());
}

const deadline = Date.now() + 15_000;
while (activeControls.some(({ runtimeStatePath }) => existsSync(runtimeStatePath)) && Date.now() < deadline) {
  await new Promise((resolvePromise) => setTimeout(resolvePromise, 100));
}

const remaining = activeControls.filter(({ runtimeStatePath }) => existsSync(runtimeStatePath));
if (remaining.length > 0) {
  throw new Error(`开发服务没有在 15 秒内优雅停止；未执行强制杀进程，请检查 ${remaining.map(({ runtimeStatePath }) => runtimeStatePath).join("、")}`);
}
console.log("One Life 开发服务与嵌入式 PostgreSQL 已优雅停止");
