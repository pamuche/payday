import Fastify, { type FastifyInstance } from "fastify";
import fastifyStatic from "@fastify/static";
import { TenantRepo, type Db } from "@payday/db";
import { UUID_V7_PATTERN } from "@payday/core";
import type { DataBundle } from "@payday/data";
import { redactSecrets } from "./redact.js";
import { FileDocumentStore } from "./document-store.js";
import { registerDocumentRoutes } from "./document-routes.js";
import { registerFolderRoutes, sourcesIn, watchFolders } from "./folder-routes.js";
import { registerBankRoutes } from "./bank-routes.js";
import { registerConfigRoutes } from "./config-routes.js";
import { registerInboxRoutes } from "./inbox-routes.js";
import { registerLedgerRoutes } from "./ledger-routes.js";
import { checkLogo, LOGO_MAX_BYTES } from "./logo.js";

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
  /** Folder of the document archive (Belege); without it documents are refused. */
  documentsDir?: string;
  /** The folder whose files may be linked and watched (read only); without it both are refused. */
  filesDir?: string;
  /** Check linked files and watched folders every … seconds; without it only on request. */
  watchSeconds?: number;
  /** Directory with the built UI; served at / when set (production). */
  uiDir?: string;
  /** How long /health waits for the database (default 2 s). */
  healthTimeoutMs?: number;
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

  // Healthy only when the database answers. A check that hangs is waited for, not started again.
  let checking: Promise<unknown> | undefined;
  app.get("/health", async (req, reply) => {
    if (!opts.db) return { status: "ok" };
    checking ??= opts.db.all("SELECT 1").finally(() => (checking = undefined));
    let timer: NodeJS.Timeout | undefined;
    const late = new Promise<never>((_, reject) => {
      timer = setTimeout(() => reject(new Error("the database doesn't answer")), opts.healthTimeoutMs ?? 2000);
    });
    try {
      await Promise.race([checking, late]);
      return { status: "ok" };
    } catch (err) {
      req.log.error({ reason: err instanceof Error ? err.message : String(err) }, "health check: database down");
      return reply.code(503).send({ status: "unavailable", database: "down" });
    } finally {
      clearTimeout(timer);
    }
  });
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
    return (await repo.listCompanies()).map((c) => {
      const { appearance, locale } = c.config as { appearance?: object; locale?: string };
      return { id: c.id, name: c.name, hasLogo: c.has_logo, version: c.version, appearance: { ...appearance, ...(locale ? { locale } : {}) } };
    });
  });

  // Company logo (PLAN A3c). JSON with base64, so the UI can send it with the tenant header.
  const repoFor = (req: { tenantId?: string }) =>
    new TenantRepo(opts.db!, { tenantId: req.tenantId!, companyIds: "*", deviceId: opts.deviceId ?? "server" });
  const companyParam = (req: { params: unknown }) => {
    const id = (req.params as { companyId: string }).companyId;
    return UUID_V7_PATTERN.test(id) ? id : undefined;
  };

  app.get("/api/companies/:companyId/logo", async (req, reply) => {
    if (!opts.db) return reply.code(503).send({ error: "no database configured" });
    const id = companyParam(req);
    if (!id) return reply.code(400).send({ error: "invalid company id" });
    const logo = await repoFor(req).getCompanyLogo(id);
    return logo ?? reply.code(404).send({ error: "no logo" });
  });

  app.put(
    "/api/companies/:companyId/logo",
    { bodyLimit: Math.ceil((LOGO_MAX_BYTES * 4) / 3) + 1024 },
    async (req, reply) => {
      if (!opts.db) return reply.code(503).send({ error: "no database configured" });
      const id = companyParam(req);
      if (!id) return reply.code(400).send({ error: "invalid company id" });
      const check = checkLogo((req.body as { data?: unknown } | undefined)?.data);
      if (!check.ok) return reply.code(422).send({ error: check.error });
      if (!(await repoFor(req).getCompany(id))) return reply.code(404).send({ error: "company not found" });
      await repoFor(req).setCompanyLogo(id, check);
      return { mime: check.mime };
    },
  );

  app.delete("/api/companies/:companyId/logo", async (req, reply) => {
    if (!opts.db) return reply.code(503).send({ error: "no database configured" });
    const id = companyParam(req);
    if (!id) return reply.code(400).send({ error: "invalid company id" });
    if (!(await repoFor(req).getCompany(id))) return reply.code(404).send({ error: "company not found" });
    await repoFor(req).setCompanyLogo(id, null);
    return reply.code(204).send();
  });

  if (opts.db && opts.data) {
    const routes = { db: opts.db, data: opts.data, deviceId: opts.deviceId ?? "server" };
    registerLedgerRoutes(app, routes); // also sets the error handler
    registerBankRoutes(app, routes);
    registerInboxRoutes(app, routes);
    const files = {
      ...routes,
      documents: opts.documentsDir ? new FileDocumentStore(opts.documentsDir) : undefined,
      sourceOf: sourcesIn(opts.filesDir, opts.localTenantId),
    };
    registerDocumentRoutes(app, files);
    registerFolderRoutes(app, files);
    registerConfigRoutes(app, { ...routes, version: opts.version, sourceOf: files.sourceOf });
    if (opts.watchSeconds && opts.filesDir && opts.documentsDir) {
      const stop = watchFolders(files, opts.watchSeconds, (e) => app.log.error(e));
      app.addHook("onClose", stop);
    }
  }

  if (opts.uiDir) {
    await app.register(fastifyStatic, { root: opts.uiDir, wildcard: false });
    app.setNotFoundHandler((req, reply) =>
      req.url.startsWith("/api/") ? reply.code(404).send({ error: "not found" }) : reply.sendFile("index.html"),
    );
  }

  return app;
}
