import { and, asc, eq } from "drizzle-orm";

import {
  CharacterSkeletonSchema,
  type CharacterSkeleton,
} from "../../../../../shared/contracts/character";
import type { DatabaseSession } from "../../../../infrastructure/db/client";
import { simulationCharacters } from "../../../../infrastructure/db/schema";

const toIso = (value: string) => new Date(value).toISOString();

const mapCharacter = (row: typeof simulationCharacters.$inferSelect): CharacterSkeleton =>
  CharacterSkeletonSchema.parse({
    id: row.id,
    lifeId: row.lifeId,
    name: row.name,
    sexAtBirth: row.sexAtBirth,
    birthAt: toIso(row.birthAt),
    deathAt: row.deathAt ? toIso(row.deathAt) : null,
    creationMode: row.creationMode,
    generatorVersion: row.generatorVersion,
    generationSeed: row.generationSeed,
    createdAt: toIso(row.createdAt),
    updatedAt: toIso(row.updatedAt),
  });

export class CharacterRepository {
  public constructor(private readonly database: DatabaseSession) {}

  public async createCharacter(input: {
    id: string;
    lifeId: string;
    name: string;
    sexAtBirth: "female" | "male";
    birthAt: string;
    creationMode: "developer_defined" | "random_generated" | "random_birth";
    generatorVersion: string | null;
    generationSeed: string | null;
  }): Promise<CharacterSkeleton> {
    const [row] = await this.database
      .insert(simulationCharacters)
      .values({
        id: input.id,
        lifeId: input.lifeId,
        name: input.name,
        sexAtBirth: input.sexAtBirth,
        birthAt: input.birthAt,
        deathAt: null,
        creationMode: input.creationMode,
        generatorVersion: input.generatorVersion,
        generationSeed: input.generationSeed,
      })
      .returning();
    if (!row) throw new Error("创建角色后没有返回记录");
    return mapCharacter(row);
  }

  public async createDeveloperCharacter(input: {
    id: string;
    lifeId: string;
    name: string;
    sexAtBirth: "female" | "male";
    birthAt: string;
  }): Promise<CharacterSkeleton> {
    return this.createCharacter({
      ...input,
      creationMode: "developer_defined",
      generatorVersion: null,
      generationSeed: null,
    });
  }

  public async findByIdInLife(characterId: string, lifeId: string): Promise<CharacterSkeleton | null> {
    const [row] = await this.database
      .select()
      .from(simulationCharacters)
      .where(
        and(eq(simulationCharacters.id, characterId), eq(simulationCharacters.lifeId, lifeId)),
      )
      .limit(1);
    return row ? mapCharacter(row) : null;
  }

  public async findFirstInLife(lifeId: string): Promise<CharacterSkeleton | null> {
    const [row] = await this.database
      .select()
      .from(simulationCharacters)
      .where(eq(simulationCharacters.lifeId, lifeId))
      .orderBy(asc(simulationCharacters.createdAt), asc(simulationCharacters.id))
      .limit(1);
    return row ? mapCharacter(row) : null;
  }

  public async findAllInLife(lifeId: string): Promise<CharacterSkeleton[]> {
    const rows = await this.database
      .select()
      .from(simulationCharacters)
      .where(eq(simulationCharacters.lifeId, lifeId))
      .orderBy(asc(simulationCharacters.createdAt), asc(simulationCharacters.id));
    return rows.map(mapCharacter);
  }
}
