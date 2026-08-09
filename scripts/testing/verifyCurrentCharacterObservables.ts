import { spawn } from "node:child_process";
import { existsSync, mkdirSync, readFileSync, rmSync, statSync, writeFileSync } from "node:fs";
import { resolve } from "node:path";

const lifeId = "37603cf2-3b54-4949-b76b-e7acfc812bbb";
const deletedCharacterIds = new Set([
  "2b0788c6-8168-43db-885e-cd9f029ef2aa",
  "b43e2425-384e-49d7-850a-33dde5bef9f3",
]);
const expectedCharacters = [
  { name: "用户", age: 28, detailAccess: "full", projectedSex: "female" },
  { name: "星依", age: 18, detailAccess: "observable_only", projectedSex: null },
] as const;
const serverUrl = process.env.ONE_LIFE_SERVER_URL?.trim() || "http://127.0.0.1:4310";
const tokenPath = resolve(process.env.ONE_LIFE_PLAYER_CLIENT_TOKEN_PATH ?? "var/secrets/player-client-token");
const token = readFileSync(tokenPath, "utf8").trim();
if (token.length < 32) throw new Error("当前两角色 Godot 验收的玩家令牌无效");

const outputDirectory = resolve("var/godot/current-character-observables");
if (!outputDirectory.replaceAll("\\", "/").endsWith("var/godot/current-character-observables")) {
  throw new Error("当前两角色 Godot 验收输出目录越界");
}
rmSync(outputDirectory, { recursive: true, force: true });
mkdirSync(outputDirectory, { recursive: true });
const manifestPath = resolve(outputDirectory, "manifest.json");
const resultPath = resolve(outputDirectory, "result.json");
const logPath = resolve(outputDirectory, "godot.log");
const godotPath = resolve("tools/godot/4.7.1/Godot_v4.7.1-stable_win64.exe");
if (!existsSync(godotPath)) throw new Error(`缺少锁定的 Godot 可执行文件：${godotPath}`);

const response = await fetch(`${serverUrl}/api/player/lives/${lifeId}/snapshot`, {
  headers: { Authorization: `Bearer ${token}` },
  signal: AbortSignal.timeout(10_000),
});
if (!response.ok) throw new Error(`当前人生快照读取失败：HTTP ${response.status}`);
const snapshot = await response.json() as {
  life?: { characters?: Array<{
    identity?: {
      id?: string;
      name?: string;
      sexAtBirth?: string | null;
      birthAt?: string | null;
      creationMode?: string;
      generatorVersion?: string | null;
      generationSeed?: string | null;
    };
    detailAccess?: string;
  }> };
};
const projectedCharacters = snapshot.life?.characters ?? [];
if (projectedCharacters.some((entry) => entry.identity?.id && deletedCharacterIds.has(entry.identity.id))) {
  throw new Error("玩家 API 仍返回已经删除的旧角色 UUID");
}
const characters = expectedCharacters.map((expected, index) => {
  const character = projectedCharacters.find((entry) => entry.identity?.name === expected.name);
  if (!character?.identity?.id) throw new Error(`当前人生缺少 ${expected.name}`);
  if (character.identity.sexAtBirth !== expected.projectedSex
    || character.identity.creationMode !== "random_generated"
    || character.detailAccess !== expected.detailAccess) {
    throw new Error(`${expected.name} 的 API 玩家身份裁剪、生成来源或资料权限不符合 Godot 验收前提`);
  }
  return {
    ...expected,
    characterId: character.identity.id,
    screenshotPath: resolve(outputDirectory, `${String(index + 1).padStart(2, "0")}-${expected.name}.png`),
  };
});
writeFileSync(manifestPath, `${JSON.stringify({ lifeId, resultPath, characters }, null, 2)}\n`, "utf8");

const userDirectory = resolve(outputDirectory, "user");
const preferenceDirectory = resolve(userDirectory, "AppData/Roaming/Godot/app_userdata/One Life");
mkdirSync(preferenceDirectory, { recursive: true });
mkdirSync(resolve(userDirectory, "AppData/Local"), { recursive: true });
writeFileSync(resolve(preferenceDirectory, "player_preferences.cfg"), `[session]\n\nlast_life_id="${lifeId}"\n`, "utf8");

const godot = spawn(godotPath, [
  "--path", resolve("clients/godot"),
  "--log-file", logPath,
  "--script", "res://tests/integration_current_character_observables.gd",
], {
  cwd: resolve("clients/godot"),
  windowsHide: false,
  env: {
    ...process.env,
    APPDATA: resolve(userDirectory, "AppData/Roaming"),
    LOCALAPPDATA: resolve(userDirectory, "AppData/Local"),
    USERPROFILE: userDirectory,
    ONE_LIFE_SERVER_URL: serverUrl,
    ONE_LIFE_PLAYER_TOKEN: token,
    ONE_LIFE_CURRENT_CHARACTER_MANIFEST: manifestPath,
  },
  stdio: ["ignore", "pipe", "pipe"],
});
let godotOutput = "";
godot.stdout.on("data", (chunk: Buffer) => { godotOutput += chunk.toString("utf8"); });
godot.stderr.on("data", (chunk: Buffer) => { godotOutput += chunk.toString("utf8"); });
const exitCode = await Promise.race([
  new Promise<number | null>((resolveExit, reject) => {
    godot.once("error", reject);
    godot.once("exit", resolveExit);
  }),
  new Promise<never>((_resolve, reject) => {
    setTimeout(() => {
      godot.kill();
      reject(new Error("当前两角色真实 Godot 验收在 120 秒内没有结束"));
    }, 120_000).unref();
  }),
]);
if (exitCode !== 0) throw new Error(`当前两角色真实 Godot 验收失败（exit ${exitCode}）\n${godotOutput}`);
if (!existsSync(resultPath)) throw new Error("当前两角色真实 Godot 验收没有结果文件");
const result = JSON.parse(readFileSync(resultPath, "utf8")) as { ok?: boolean; checked?: unknown[] };
if (result.ok !== true || result.checked?.length !== 2) {
  throw new Error(`当前两角色真实 Godot 验收结果不完整：${JSON.stringify(result)}`);
}
for (const character of characters) {
  if (!existsSync(character.screenshotPath) || statSync(character.screenshotPath).size < 10_000) {
    throw new Error(`当前角色 Godot 验收截图缺失或为空：${character.screenshotPath}`);
  }
}
console.log(JSON.stringify({
  godotCurrentCharacterObservables: true,
  lifeId,
  checkedCharacters: characters.length,
  expectedAges: characters.map((entry) => ({ name: entry.name, age: entry.age })),
  protagonistSexAtBirth: "female",
  autonomousIdentityRedacted: true,
  deletedCharacterIds: [...deletedCharacterIds],
  newCharacterIds: characters.map((entry) => entry.characterId),
  screenshotCount: characters.length,
  resultPath,
  manifestPath,
}));
