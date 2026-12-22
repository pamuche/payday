import { PgDb, SqliteDb, migrate } from "../src/index.js";

/**
 * The same behaviour tests run against SQLite (always) and Postgres
 * (when DATABASE_URL is set, e.g. inside the Docker dev environment and CI).
 */
export interface Harness {
  name: string;
  open(): Promise<{ db: PgDb | SqliteDb; cleanup(): Promise<void> }>;
}

export const sqlite: Harness = {
  name: "sqlite",
  async open() {
    const db = new SqliteDb(":memory:");
    await migrate(db);
    return { db, cleanup: () => db.close() };
  },
};

export const pgUrl = process.env.DATABASE_URL;
export const postgres: Harness = {
  name: "postgres",
  async open() {
    const admin = new PgDb(pgUrl!);
    const dbName = `payday_test_${Date.now()}_${Math.floor(Math.random() * 1e6)}`;
    await admin.exec(`CREATE DATABASE ${dbName}`);
    const url = new URL(pgUrl!);
    url.pathname = `/${dbName}`;
    const db = new PgDb(url.toString());
    await migrate(db);
    return {
      db,
      async cleanup() {
        await db.close();
        await admin.exec(`DROP DATABASE ${dbName} WITH (FORCE)`);
        await admin.close();
      },
    };
  },
};

export const harnesses = pgUrl ? [sqlite, postgres] : [sqlite];
