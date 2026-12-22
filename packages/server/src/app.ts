import Fastify, { type FastifyInstance } from "fastify";
import fastifyStatic from "@fastify/static";
import { TenantRepo, type Db } from "@payday/db";
import { UUID_V7_PATTERN } from "@payday/core";
import type { DataBundle } from "@payday/data";
import { redactSecrets } from "./redact.js";
import { registerLedgerRoutes } from "./ledger-routes.js";

export interface AppOptions {
  version: string;
  db?: Db;
  /** Legal data and charts (packages/data); enables the bookkeeping API. */
  data?: DataBundle;
  deviceId?: string;
  /**
   * Single-tenant mode (desktop, dev): the UI gets this tenant from GET /api/session.
   * Placeholder until logins (M6); in multi-tenant mode it is not set.
   */
  localTenantId?: string;
  /** Directory with the built UI; served at / when set (production). */
  uiDir?: string;
  /** Where logs go (tests pass a stream to capture them). */
  logStream?: NodeJS.WritableStream;
  logLevel?: string;
}

declare module "fastify" {
  interface FastifyRequest {
    tenantId?: string;
  }
}

export async function buildApp(opts: AppOptions): Promise<FastifyInstance> {
  const app = Fastify({
    logger: {
      level: opts.logLevel ?? "info",
      ...(opts.logStream ? { stream: opts.logStream } : {}),
      formatters: { log: (obj) => redactSecrets(obj) as Record<string, unknown> },
      redact: { paths: ["req.headers.authorization", "req.headers.cookie"], censor: "[REDACTED]" },
    },
  });

  app.get("/health", async () => ({ status: "ok" }));
  app.get("/api/version", async () => ({ name: "PayDay", version: opts.version }));

  // Tenant context. Placeholder until real logins arrive (M7): the tenant
  // comes from a header; every /api route except /api/version requires it.
  app.get("/api/session", async (_req, reply) =>
    opts.localTenantId
      ? { tenantId: opts.localTenantId, mode: "local" }
      : reply.code(401).send({ error: "no session (logins arrive in M6)" }),
  );

  app.addHook("onRequest", async (req, reply) => {
    if (!req.url.startsWith("/api/") || req.url === "/api/version" || req.url === "/api/session") return;
    const tenant = req.headers["x-payday-tenant"];
    if (typeof tenant !== "string" || !UUID_V7_PATTERN.test(tenant)) {
      return reply.code(400).send({ error: "missing or invalid tenant context" });
    }
    req.tenantId = tenant;
  });

  app.get("/api/companies", async (req, reply) => {
    if (!opts.db) return reply.code(503).send({ error: "no database configured" });
    const repo = new TenantRepo(opts.db, {
      tenantId: req.tenantId!,
      companyIds: "*",
      deviceId: opts.deviceId ?? "server",
    });
    return (await repo.listCompanies()).map((c) => ({ id: c.id, name: c.name }));
  });

  if (opts.db && opts.data)
    registerLedgerRoutes(app, { db: opts.db, data: opts.data, deviceId: opts.deviceId ?? "server" });

  if (opts.uiDir) {
    await app.register(fastifyStatic, { root: opts.uiDir, wildcard: false });
    app.setNotFoundHandler((req, reply) =>
      req.url.startsWith("/api/") ? reply.code(404).send({ error: "not found" }) : reply.sendFile("index.html"),
    );
  }

  return app;
}
