import { readFile, readdir } from "node:fs/promises";
import { fileURLToPath } from "node:url";
import type { PgDb, SqliteDb } from "./db.js";

const MIGRATIONS_DIR = fileURLToPath(new URL("./migrations/", import.meta.url));

/** Apply all migrations of the database's dialect that are not applied yet. */
export async function migrate(db: PgDb | SqliteDb): Promise<string[]> {
  await db.exec(
    "CREATE TABLE IF NOT EXISTS schema_migrations (name text PRIMARY KEY, applied_at text NOT NULL)",
  );
  const done = new Set(
    (await db.all<{ name: string }>("SELECT name FROM schema_migrations")).map((r) => r.name),
  );
  const dir = MIGRATIONS_DIR + db.dialect;
  const files = (await readdir(dir)).filter((f) => f.endsWith(".sql")).sort();
  const applied: string[] = [];
  for (const file of files) {
    if (done.has(file)) continue;
    const sql = await readFile(`${dir}/${file}`, "utf8");
    await db.exec(`BEGIN;\n${sql}\n;COMMIT;`);
    await db.run("INSERT INTO schema_migrations (name, applied_at) VALUES (?, ?)", [
      file,
      new Date().toISOString(),
    ]);
    applied.push(file);
  }
  return applied;
}
