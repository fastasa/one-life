import { z } from "zod";

import { RoomInstanceSchema } from "./world";
import { WorldClockSkeletonSchema } from "./simulation";
import { RoomSceneSchema } from "./scene";
import {
  AutonomousCharacterCreationInputSchema,
  DevelopmentCharacterSnapshotSchema,
  PlayerCharacterCreationInputSchema,
} from "./character";

export const LifeStatusSchema = z.enum(["active", "ended"]);

export const DevelopmentIdentitySchema = z.object({
  id: z.uuid(),
  displayName: z.string().min(1).max(100),
  kind: z.enum(["developer", "player"]),
});

export const LifeSummarySchema = z.object({
  id: z.uuid(),
  ownerUserId: z.uuid(),
  name: z.string().min(1).max(120),
  status: LifeStatusSchema,
  protagonistCharacterId: z.uuid().nullable(),
  createdAt: z.iso.datetime(),
  updatedAt: z.iso.datetime(),
});
export const LifeSummaryListSchema = z.array(LifeSummarySchema);

export const BootstrapDevelopmentLifeRequestSchema = z.object({
  lifeName: z.string().trim().min(1).max(120),
  characters: z.tuple([
    PlayerCharacterCreationInputSchema,
    AutonomousCharacterCreationInputSchema,
  ]),
});

export const DevelopmentLifeSnapshotSchema = z.object({
  identity: DevelopmentIdentitySchema,
  life: LifeSummarySchema,
  characters: z.array(DevelopmentCharacterSnapshotSchema).min(1),
  room: RoomInstanceSchema,
  scene: RoomSceneSchema,
  clock: WorldClockSkeletonSchema,
});

export type DevelopmentIdentity = z.infer<typeof DevelopmentIdentitySchema>;
export type LifeSummary = z.infer<typeof LifeSummarySchema>;
export type BootstrapDevelopmentLifeRequest = z.infer<typeof BootstrapDevelopmentLifeRequestSchema>;
export type DevelopmentLifeSnapshot = z.infer<typeof DevelopmentLifeSnapshotSchema>;
