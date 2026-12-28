import { fileURLToPath } from "node:url";
import { AdminRepo, PgDb, SqliteDb, migrate } from "@payday/db";
import { loadBundleOrThrow } from "@payday/data";
import { readAllData } from "@payday/data/fs";
import { buildApp } from "./app.js";
import { fixtureCompanies, loadFixtureCompany } from "./fixtures.js";

// pnpm fixtures:load [--new] [name …]   load fixture companies into the local dev database (all if none named)
//   --new: load a company that is already there again, as "<name> (2)"
// Only for the dev database: Postgres of compose.dev.yml or a local SQLite file.

const url = process.env.DATABASE_URL;
if (url && !/@postgres:5432\//.test(url) && process.env.PAYDAY_FIXTURES_ANY_DB !== "1") {
  console.error("Refusing: DATABASE_URL is not the dev database of compose.dev.yml. Fixtures go only into the dev database.");
  process.exit(1);
}
const db = url ? new PgDb(url) : new SqliteDb(process.env.PAYDAY_SQLITE ?? "payday.sqlite");
await migrate(db);
const deviceId = process.env.PAYDAY_DEVICE_ID ?? "server";
const tenantId = await new AdminRepo(db, deviceId).ensureLocalTenant("Lokal");
const app = await buildApp({ version: "fixtures", db, data: loadBundleOrThrow(readAllData()), deviceId, logLevel: "silent", ...(process.env.PAYDAY_DOCUMENTS_DIR ? { documentsDir: process.env.PAYDAY_DOCUMENTS_DIR } : {}) });

const root = fileURLToPath(new URL("../../../tests/fixtures/", import.meta.url));
const all = fixtureCompanies(root);
const args = process.argv.slice(2).filter((a) => a !== "--");
const asNew = args.includes("--new");
const names = args.filter((a) => a !== "--new");
const wanted = names.length ? names : [...all.keys()];
let failed = false;
console.log(`Target: ${url ? "dev Postgres" : `SQLite ${process.env.PAYDAY_SQLITE ?? "payday.sqlite"}`}, local tenant`);
for (const n of wanted) {
  const dir = all.get(n);
  if (!dir) {
    console.error(`✗ ${n}: no such fixture (available: ${[...all.keys()].join(", ")})`);
    failed = true;
    continue;
  }
  try {
    const r = await loadFixtureCompany(app, tenantId, dir, { asNew });
    if (r.status === "loaded") console.log(`✓ ${r.name}: created, ${r.bookings} bookings posted${r.documents ? `, ${r.documents} documents` : ""}`);
    else if (r.status === "exists") console.log(`• ${r.name}: already there, left unchanged (load it again as a copy: make fixtures NAME=${n} NEW=1)`);
    else console.log(`– ${r.name}: skipped, ${r.reason}`);
  } catch (e) {
    console.error(`✗ ${n}: ${(e as Error).message}`);
    failed = true;
  }
}
await app.close();
await db.close();
process.exit(failed ? 1 : 0);
