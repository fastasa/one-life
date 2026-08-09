import { randomUUID } from "node:crypto";

import { SoundEventSchema, type SoundEvent } from "../../../../shared/contracts/perception";

const SURFACE_FACTS: Record<string, { label: string; strengthAdjustment: number }> = {
  "indoor.wood": { label: "旧木地板", strengthAdjustment: 8 },
  "indoor.thick_rug": { label: "厚绒地毯", strengthAdjustment: -12 },
};

export const createMovementSoundEvent = (input: {
  lifeId: string;
  roomId: string;
  actorId: string;
  position: { xMeters: number; yMeters: number };
  mode: "walk" | "run";
  speedMetersPerSecond: number;
  durationWorldSeconds: number;
  dominantSurfaceKey: string;
  carriedObjectKeys: readonly string[];
  worldTime: string;
  realTime: string;
}): SoundEvent => {
  const surface = SURFACE_FACTS[input.dominantSurfaceKey] ?? {
    label: "地面",
    strengthAdjustment: 0,
  };
  const isRunning = input.mode === "run";
  const hasCanvasClothing = input.carriedObjectKeys.includes("worn_jacket");
  const hasMetalItem = input.carriedObjectKeys.includes("small_ring");
  const strength = Math.max(
    5,
    Math.min(100, (isRunning ? 48 : 28) + input.speedMetersPerSecond * 5 + surface.strengthAdjustment),
  );
  const mediumFacts = [
    `${isRunning ? "急促" : "连续"}的脚步落在${surface.label}上`,
    ...(hasCanvasClothing ? ["移动时伴着粗帆布衣料的摩擦声"] : []),
    ...(hasMetalItem ? ["随身金属小物偶尔发出轻响"] : []),
  ];
  return SoundEventSchema.parse({
    id: randomUUID(),
    lifeId: input.lifeId,
    roomId: input.roomId,
    sourceCharacterId: input.actorId,
    position: input.position,
    strength,
    category: "movement_body",
    factsByTier: {
      faint: [isRunning ? "听见一串较快的脚步声" : "听见连续的脚步声"],
      medium: mediumFacts,
      strong: [`能分辨出约 ${input.speedMetersPerSecond.toFixed(1)} 米/秒的移动节奏`],
      intimate: [
        "近处还能听见落脚间的呼吸与身体重心变化",
        ...(hasCanvasClothing ? ["每次摆臂都会带起细小的帆布褶皱声"] : []),
      ],
    },
    spokenContent: null,
    startedAtWorldTime: input.worldTime,
    durationWorldSeconds: Math.max(0.1, Math.min(300, input.durationWorldSeconds)),
    alertLevel: 0,
    rulesVersion: 1,
    createdAt: input.realTime,
    updatedAt: input.realTime,
  });
};
