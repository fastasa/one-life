import { randomUUID } from "node:crypto";

import { and, asc, eq } from "drizzle-orm";

import {
  OdorSourceStateSchema,
  type OdorKey,
  type OdorSourceState,
} from "../../../../../shared/contracts/olfaction";
import type { DatabaseSession } from "../../../../infrastructure/db/client";
import { simulationOdorSources } from "../../../../infrastructure/db/schema";

const toIso = (value: string) => new Date(value).toISOString();
const parseRow = (row: typeof simulationOdorSources.$inferSelect): OdorSourceState =>
  OdorSourceStateSchema.parse({
    ...row,
    appliedAtWorldTime: toIso(row.appliedAtWorldTime),
    createdAt: toIso(row.createdAt),
    updatedAt: toIso(row.updatedAt),
  });

export const currentOdorIntensity = (
  source: Pick<OdorSourceState, "initialIntensity" | "appliedAtWorldTime" | "decayPerWorldMinute">,
  worldTime: string,
) => {
  const elapsedWorldMinutes = Math.max(
    0,
    (new Date(worldTime).getTime() - new Date(source.appliedAtWorldTime).getTime()) / 60_000,
  );
  return Math.max(0, source.initialIntensity - source.decayPerWorldMinute * elapsedWorldMinutes);
};

export class OdorSourceRepository {
  public constructor(private readonly database: DatabaseSession) {}

  public async createEntitySource(input: {
    lifeId: string;
    roomId: string;
    sourceEntityId: string;
    odorKey: OdorKey;
    initialIntensity: number;
    appliedAtWorldTime: string;
    decayPerWorldMinute: number;
    transmissionFactor?: number;
  }): Promise<OdorSourceState> {
    const [row] = await this.database.insert(simulationOdorSources).values({
      id: randomUUID(),
      lifeId: input.lifeId,
      roomId: input.roomId,
      sourceKind: "entity",
      sourceEntityId: input.sourceEntityId,
      xMeters: null,
      yMeters: null,
      odorKey: input.odorKey,
      initialIntensity: input.initialIntensity,
      appliedAtWorldTime: input.appliedAtWorldTime,
      decayPerWorldMinute: input.decayPerWorldMinute,
      transmissionFactor: input.transmissionFactor ?? 1,
      rulesVersion: 1,
    }).returning();
    if (!row) throw new Error("创建实体气味来源后没有返回记录");
    return parseRow(row);
  }

  public async createEnvironmentSource(input: {
    lifeId: string;
    roomId: string;
    xMeters: number;
    yMeters: number;
    odorKey: OdorKey;
    initialIntensity: number;
    appliedAtWorldTime: string;
    decayPerWorldMinute: number;
    transmissionFactor?: number;
  }): Promise<OdorSourceState> {
    const [row] = await this.database.insert(simulationOdorSources).values({
      id: randomUUID(),
      lifeId: input.lifeId,
      roomId: input.roomId,
      sourceKind: "environment",
      sourceEntityId: null,
      xMeters: input.xMeters,
      yMeters: input.yMeters,
      odorKey: input.odorKey,
      initialIntensity: input.initialIntensity,
      appliedAtWorldTime: input.appliedAtWorldTime,
      decayPerWorldMinute: input.decayPerWorldMinute,
      transmissionFactor: input.transmissionFactor ?? 1,
      rulesVersion: 1,
    }).returning();
    if (!row) throw new Error("创建环境气味来源后没有返回记录");
    return parseRow(row);
  }

  public async findByLifeRoom(lifeId: string, roomId: string): Promise<OdorSourceState[]> {
    const rows = await this.database.select().from(simulationOdorSources)
      .where(and(eq(simulationOdorSources.lifeId, lifeId), eq(simulationOdorSources.roomId, roomId)))
      .orderBy(asc(simulationOdorSources.createdAt), asc(simulationOdorSources.id));
    return rows.map(parseRow);
  }
}
