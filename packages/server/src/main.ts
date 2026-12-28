import { AdminRepo, PgDb, SqliteDb, migrate } from "@payday/db";
import { loadBundleOrThrow } from "@payday/data";
import { readAllData } from "@payday/data/fs";
import { buildApp } from "./app.js";
import { ensureFolder } from "./folder-routes.js";

const version = process.env.PAYDAY_VERSION ?? "0.0.0-dev";
const port = Number(process.env.PORT ?? 3000);

const db = process.env.DATABASE_URL
  ? new PgDb(process.env.DATABASE_URL)
  : new SqliteDb(process.env.PAYDAY_SQLITE ?? "payday.sqlite");
await migrate(db);

// Desktop and dev run with one local tenant; a hosted multi-tenant server sets PAYDAY_MULTI_TENANT=1.
const deviceId = process.env.PAYDAY_DEVICE_ID ?? "server";
const localTenantId =
  process.env.PAYDAY_MULTI_TENANT === "1" ? undefined : await new AdminRepo(db, deviceId).ensureLocalTenant("Lokal");

const filesDir = process.env.PAYDAY_FILES_DIR;
if (filesDir) ensureFolder(filesDir);

const app = await buildApp({
  version,
  db,
  // The production image ships the data folders next to the bundle (docker/server.Dockerfile).
  data: loadBundleOrThrow(readAllData(process.env.PAYDAY_DATA_DIR, process.env.PAYDAY_CHARTS_DIR)),
  deviceId,
  documentsDir: process.env.PAYDAY_DOCUMENTS_DIR ?? "payday-documents",
  ...(filesDir ? { filesDir, watchSeconds: Number(process.env.PAYDAY_WATCH_SECONDS ?? 60) } : {}),
  ...(localTenantId ? { localTenantId } : {}),
  ...(process.env.PAYDAY_UI_DIR ? { uiDir: process.env.PAYDAY_UI_DIR } : {}),
  logLevel: process.env.PAYDAY_LOG_LEVEL ?? "info",
});

for (const signal of ["SIGINT", "SIGTERM"] as const) {
  process.on(signal, () => {
    void app.close().then(() => db.close()).then(() => process.exit(0));
  });
}

await app.listen({ host: "0.0.0.0", port });
