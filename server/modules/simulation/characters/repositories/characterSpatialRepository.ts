import { eq, inArray } from "drizzle-orm";

import { CharacterSpatialStateSchema, type DevelopmentCharacterSnapshot } from "../../../../../shared/contracts/character";
import type { DatabaseSession } from "../../../../infrastructure/db/client";
import { simulationCharacterSpatialStates } from "../../../../infrastructure/db/schema";

export type CharacterSpatialState = DevelopmentCharacterSnapshot["spatial"];

export class CharacterSpatialRepository {
  public constructor(private readonly database: DatabaseSession) {}

  public async findByCharacterIds(characterIds: string[]): Promise<CharacterSpatialState[]> {
    if (characterIds.length === 0) return [];
    const rows = await this.database.select().from(simulationCharacterSpatialStates)
      .where(inArray(simulationCharacterSpatialStates.characterId, characterIds));
    return rows.map((row) => CharacterSpatialStateSchema.parse(row));
  }

  public async findByCharacterId(characterId: string): Promise<CharacterSpatialState | null> {
    const [row] = await this.database.select().from(simulationCharacterSpatialStates)
      .where(eq(simulationCharacterSpatialStates.characterId, characterId)).limit(1);
    return row ? CharacterSpatialStateSchema.parse(row) : null;
  }

  public async saveMany(states: CharacterSpatialState[]): Promise<void> {
    for (const state of states) {
      await this.database.update(simulationCharacterSpatialStates).set({
        roomId: state.roomId,
        xMeters: state.xMeters,
        yMeters: state.yMeters,
        facingDegrees: state.facingDegrees,
        occupancyRadiusMeters: state.occupancyRadiusMeters,
        updatedAt: new Date().toISOString(),
      }).where(eq(simulationCharacterSpatialStates.characterId, state.characterId));
    }
  }
}
