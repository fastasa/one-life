import type { z } from "zod";

import { CharacterCatalogsSchema } from "../../shared/contracts/character";
import {
  ConversationSnapshotSchema,
  SubmitConversationEntryResponseSchema,
} from "../../shared/contracts/conversation";
import { DevelopmentLifeSnapshotSchema } from "../../shared/contracts/life";
import { SimulationRuntimeSnapshotSchema } from "../../shared/contracts/simulation";
import { createCharacterDraft } from "../../src/features/developer/characterDraft";

const apiBase = (process.env.ONE_LIFE_SMOKE_API ?? "http://127.0.0.1:4310").replace(/\/$/, "");

const request = async <TSchema extends z.ZodType>(
  path: string,
  schema: TSchema,
  init?: RequestInit,
): Promise<z.infer<TSchema>> => {
  const response = await fetch(`${apiBase}${path}`, {
    ...init,
    headers: { "content-type": "application/json", ...init?.headers },
  });
  const body: unknown = await response.json();
  if (!response.ok) throw new Error(`${response.status} ${JSON.stringify(body)}`);
  return schema.parse(body);
};

const catalogs = await request("/api/developer/catalogs/characters", CharacterCatalogsSchema);
const player = createCharacterDraft(catalogs, "player_direct");
const companion = createCharacterDraft(catalogs, "autonomous");
player.name = "用户";
companion.name = "星依";

const life = await request("/api/developer/lives", DevelopmentLifeSnapshotSchema, {
  method: "POST",
  body: JSON.stringify({ lifeName: "第九批真实运行冒烟", characters: [player, companion] }),
});
const playerId = life.characters.find((character) => character.control.controlMode === "player_direct")!.identity.id;
const companionId = life.characters.find((character) => character.control.controlMode === "autonomous")!.identity.id;

await request(`/api/lives/${life.life.id}/runtime/connect`, SimulationRuntimeSnapshotSchema, { method: "POST" });
await request(`/api/lives/${life.life.id}/clock`, SimulationRuntimeSnapshotSchema, {
  method: "PATCH",
  body: JSON.stringify({ selectedTimeScale: 2 }),
});
const movement = await request(`/api/lives/${life.life.id}/conversation/entries`, SubmitConversationEntryResponseSchema, {
  method: "POST",
  body: JSON.stringify({
    entryType: "map_click",
    actorId: playerId,
    idempotencyKey: "batch9-smoke-map-click",
    mode: "walk",
    effort: "maximum",
    target: { xMeters: 8.1, yMeters: 6.4 },
    waypoints: [{ xMeters: 4.6, yMeters: 1.5 }],
  }),
});
if (!movement.turn.actionId) throw new Error("地图点击没有创建持续移动行动");

let runtime = await request(`/api/lives/${life.life.id}/runtime/heartbeat`, SimulationRuntimeSnapshotSchema, { method: "POST" });
const deadline = Date.now() + 20_000;
while (runtime.actions.find((action) => action.id === movement.turn.actionId)?.status === "running" && Date.now() < deadline) {
  await new Promise((resolve) => setTimeout(resolve, 300));
  runtime = await request(`/api/lives/${life.life.id}/runtime/heartbeat`, SimulationRuntimeSnapshotSchema, { method: "POST" });
}
if (runtime.actions.find((action) => action.id === movement.turn.actionId)?.status !== "completed") {
  throw new Error("地图点击移动没有在真实连续时钟中完成");
}

const speech = await request(`/api/lives/${life.life.id}/conversation/entries`, SubmitConversationEntryResponseSchema, {
  method: "POST",
  body: JSON.stringify({
    entryType: "map_speech",
    actorId: playerId,
    targetCharacterId: companionId,
    idempotencyKey: "batch9-smoke-near-speech",
    content: "星依，你现在能听见用户吗？",
    volume: "normal",
  }),
});
if (speech.turn.status !== "model_failed" || speech.turn.errorCode !== "MODEL_NOT_CONFIGURED") {
  throw new Error(`未配置模型时没有如实进入可恢复失败：${speech.turn.status}/${speech.turn.errorCode}`);
}

const conversation = await request(`/api/lives/${life.life.id}/conversation`, ConversationSnapshotSchema);
if (conversation.messages.some((message) => message.type === "character")) {
  throw new Error("未配置模型时出现了伪造的角色回复");
}
if (!conversation.messages.some((message) => message.type === "player" && message.content.includes("能听见"))) {
  throw new Error("实际听见的地图台词没有进入正式消息链");
}
if (conversation.modelRuntime.available || conversation.modelCalls.at(-1)?.errorCode !== "MODEL_NOT_CONFIGURED") {
  throw new Error("模型不可用状态或失败调用台账不正确");
}

console.log(JSON.stringify({
  lifeId: life.life.id,
  room: `${life.room.geometry.bounds.maxX - life.room.geometry.bounds.minX}x${life.room.geometry.bounds.maxY - life.room.geometry.bounds.minY}m`,
  mapAction: runtime.actions.find((action) => action.id === movement.turn.actionId)?.status,
  messageCount: conversation.messages.length,
  modelStatus: speech.turn.status,
  modelErrorCode: speech.turn.errorCode,
  fakeCharacterReplies: 0,
}));

