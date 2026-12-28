import { rm } from "node:fs/promises";
import { join } from "node:path";
import { createInterface } from "node:readline/promises";
import type { PgDb } from "@payday/db";

// make fixtures-reset: empties the dev database. Only the command line uses this; the app has no route for it.

/** Exactly the database of compose.dev.yml, not just any host called postgres (production has one too). */
export const isDevDatabase = (url: string | undefined): boolean => url === "postgres://payday:payday@postgres:5432/payday";

/** Asks on the command line. Only the typed word "delete" is a yes; without a terminal the input ends, which is a no. */
export async function confirmed(input: NodeJS.ReadableStream, output: NodeJS.WritableStream): Promise<boolean> {
  const rl = createInterface({ input, output });
  const ended = new Promise<string>((resolve) => rl.once("close", () => resolve("")));
  const answer = await Promise.race([rl.question('Type "delete" to go on: '), ended]);
  rl.close();
  return answer.trim() === "delete";
}

/** What a reset would delete. */
export async function resetPlan(db: PgDb): Promise<{ companies: { name: string; entries: number; documents: number }[] }> {
  const companies = await db.all<{ name: string; entries: number; documents: number }>(
    `SELECT c.name,
       (SELECT count(*)::int FROM journal_entry e WHERE e.company_id = c.id) AS entries,
       (SELECT count(*)::int FROM document d WHERE d.company_id = c.id) AS documents
     FROM company c ORDER BY c.name`,
  );
  return { companies };
}

/**
 * Deletes everything but the tenants (a running app keeps its tenant id) and the list of migrations,
 * then the tenants' folders in the document archive. TRUNCATE leaves the triggers that protect posted
 * bookings in place.
 */
export async function resetData(db: PgDb, documentsDir?: string): Promise<void> {
  const tables = await db.all<{ name: string }>(
    "SELECT quote_ident(tablename) AS name FROM pg_tables WHERE schemaname = 'public' AND tablename NOT IN ('schema_migrations', 'tenant')",
  );
  await db.run(`TRUNCATE ${tables.map((t) => t.name).join(", ")}`);
  if (!documentsDir) return;
  for (const { id } of await db.all<{ id: string }>("SELECT id FROM tenant")) await rm(join(documentsDir, id), { recursive: true, force: true });
}
