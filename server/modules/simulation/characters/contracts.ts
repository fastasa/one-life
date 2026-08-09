import { z } from "zod";

import { SkillKeySchema } from "./skillCatalog";

export const CharacterSexAtBirthSchema = z.enum(["female", "male"]);
export const CharacterCreationModeSchema = z.enum(["developer_defined", "random_generated", "random_birth"]);
export const TalentTierSchema = z.enum(["ordinary", "gifted", "exceptional"]);

export const CharacterIdentitySchema = z.object({
  id: z.uuid(),
  lifeId: z.uuid(),
  name: z.string().trim().min(1).max(100),
  sexAtBirth: CharacterSexAtBirthSchema,
  birthAt: z.iso.datetime(),
  deathAt: z.iso.datetime().nullable(),
  creationMode: CharacterCreationModeSchema,
  generatorVersion: z.string().min(1).nullable(),
  generationSeed: z.string().min(1).nullable(),
});

export const CharacterSkillSchema = z.object({
  characterId: z.uuid(),
  skillKey: SkillKeySchema,
  level: z.number().int().min(0).max(20),
  experience: z.number().nonnegative(),
  talent: TalentTierSchema,
});

export type CharacterIdentity = z.infer<typeof CharacterIdentitySchema>;
export type CharacterSkill = z.infer<typeof CharacterSkillSchema>;
export type TalentTier = z.infer<typeof TalentTierSchema>;
