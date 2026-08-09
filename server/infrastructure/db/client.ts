import { drizzle, type NodePgDatabase } from "drizzle-orm/node-postgres";
import { Pool } from "pg";

import { databaseSchema } from "./schema";

export type AppDatabase = NodePgDatabase<typeof databaseSchema>;
export type DatabaseSession = Pick<
  AppDatabase,
  "delete" | "execute" | "insert" | "select" | "update"
>;

export type DatabaseRuntime = {
  pool: Pool;
  db: AppDatabase;
  checkConnection: () => Promise<void>;
  close: () => Promise<void>;
};

export const createDatabaseRuntime = (databaseUrl: string): DatabaseRuntime => {
  const pool = new Pool({
    connectionString: databaseUrl,
    max: 10,
    application_name: "one-life",
  });
  const db = drizzle({ client: pool, schema: databaseSchema });

  return {
    pool,
    db,
    checkConnection: async () => {
      await pool.query("select 1 as ok");
    },
    close: async () => {
      await pool.end();
    },
  };
};
