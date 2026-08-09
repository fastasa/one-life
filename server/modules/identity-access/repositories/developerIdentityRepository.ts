import { eq, sql } from "drizzle-orm";

import { DevelopmentIdentitySchema, type DevelopmentIdentity } from "../../../../shared/contracts/life";
import type { DatabaseSession } from "../../../infrastructure/db/client";
import { identityUsers } from "../../../infrastructure/db/schema";

export type DeveloperIdentityInput = {
  id: string;
  displayName: string;
  kind?: "developer" | "player";
};

export class DeveloperIdentityRepository {
  public constructor(private readonly database: DatabaseSession) {}

  public async upsert(input: DeveloperIdentityInput): Promise<DevelopmentIdentity> {
    const [row] = await this.database
      .insert(identityUsers)
      .values({
        id: input.id,
        displayName: input.displayName,
        identityKind: input.kind ?? "developer",
      })
      .onConflictDoUpdate({
        target: identityUsers.id,
        set: {
          displayName: input.displayName,
          updatedAt: sql`now()`,
        },
      })
      .returning();

    if (!row) throw new Error("创建本地开发者身份后没有返回记录");
    return DevelopmentIdentitySchema.parse({
      id: row.id,
      displayName: row.displayName,
      kind: row.identityKind,
    });
  }

  public async findById(id: string): Promise<DevelopmentIdentity | null> {
    const [row] = await this.database
      .select()
      .from(identityUsers)
      .where(eq(identityUsers.id, id))
      .limit(1);
    if (!row) return null;
    return DevelopmentIdentitySchema.parse({
      id: row.id,
      displayName: row.displayName,
      kind: row.identityKind,
    });
  }
}
