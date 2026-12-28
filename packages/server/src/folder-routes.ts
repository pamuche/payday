import { mkdirSync } from "node:fs";
import { join } from "node:path";
import type { FastifyInstance, FastifyRequest } from "fastify";
import { UUID_V7_PATTERN } from "@payday/core";
import { DocumentError, FOLDER_ACTIONS, FolderService, companiesToScan, type DocumentStore, type FileSource } from "@payday/db";
import { FolderSource } from "./file-source.js";
import { catalogOf, type LedgerRouteOptions } from "./ledger-routes.js";

// Watched folders (PLAN F5) over HTTP, and the timer that checks them.

export interface FolderRouteOptions extends LedgerRouteOptions {
  documents: DocumentStore | undefined;
  sourceOf: (tenantId: string) => FileSource | undefined;
}

/** The local tenant sees the shared folder itself; on a server with several tenants each has its own below. */
export function sourcesIn(filesDir: string | undefined, localTenantId: string | undefined): (tenantId: string) => FileSource | undefined {
  return (tenantId) => {
    if (!filesDir || !UUID_V7_PATTERN.test(tenantId)) return undefined;
    return new FolderSource(tenantId === localTenantId ? filesDir : join(filesDir, tenantId));
  };
}

const serviceFor = (opts: FolderRouteOptions, tenantId: string) => {
  if (!opts.documents) throw new DocumentError("doc_no_store", "no document store is configured (PAYDAY_DOCUMENTS_DIR)");
  const services = { catalog: catalogOf(opts.data), store: opts.documents, source: opts.sourceOf(tenantId), banks: opts.data.banks, charts: opts.data.charts };
  return new FolderService(opts.db, { tenantId, companyIds: "*", deviceId: opts.deviceId }, services);
};

export function registerFolderRoutes(app: FastifyInstance, opts: FolderRouteOptions): void {
  const service = (req: FastifyRequest) => serviceFor(opts, req.tenantId!);
  const param = (req: FastifyRequest, name: string): string => {
    const v = (req.params as Record<string, string>)[name];
    if (!v || !UUID_V7_PATTERN.test(v)) throw new RangeError(`invalid ${name}`);
    return v;
  };
  const company = (req: FastifyRequest) => param(req, "companyId");
  const scan = (req: FastifyRequest) => service(req).scan(company(req), (e) => req.log.error(e));
  const base = "/api/companies/:companyId/folders";

  app.get(`${base}/browse`, async (req) => service(req).browse(company(req), (req.query as { path?: string }).path ?? ""));
  app.get(base, async (req) => service(req).list(company(req)));
  /** Adds a folder and looks into it at once. */
  app.post(base, async (req, reply) => {
    const b = (req.body ?? {}) as Record<string, unknown>;
    const action = FOLDER_ACTIONS.find((a) => a === b.action);
    if (typeof b.path !== "string" || !action) throw new RangeError("path or action missing");
    const id = await service(req).create(company(req), b.path, action);
    return reply.code(201).send({ id, ...(await scan(req)) });
  });
  app.put(`${base}/:id`, async (req, reply) => {
    const active = ((req.body ?? {}) as Record<string, unknown>).active;
    if (typeof active !== "boolean") throw new RangeError("active missing");
    await service(req).setActive(company(req), param(req, "id"), active);
    return reply.code(204).send();
  });
  app.delete(`${base}/:id`, async (req, reply) => {
    await service(req).delete(company(req), param(req, "id"));
    return reply.code(204).send();
  });
  app.post(`${base}/scan`, scan);
  app.post(`${base}/:id/retry`, async (req) => {
    await service(req).retry(company(req), param(req, "id"));
    return scan(req);
  });
}

/**
 * Checks all companies again and again. Polling, not file events: those don't arrive from network
 * shares. The next round starts a pause after the last one ended.
 */
export function watchFolders(opts: FolderRouteOptions, seconds: number, onError: (e: unknown) => void): () => Promise<void> {
  let timer: NodeJS.Timeout | undefined;
  let stopped = false;
  let current: Promise<void> = Promise.resolve();
  const next = () => {
    timer = setTimeout(() => (current = round()), seconds * 1000);
  };
  const round = async () => {
    try {
      for (const { tenantId, companyId } of await companiesToScan(opts.db)) {
        if (stopped) return;
        await serviceFor(opts, tenantId).scan(companyId, onError).catch(onError);
      }
    } catch (e) {
      onError(e);
    }
    if (!stopped) next();
  };
  next();
  return () => {
    stopped = true;
    clearTimeout(timer);
    return current; // the database is closed next
  };
}

/** In a container the folder may not exist yet. Where it can't be created the screens say it is missing. */
export function ensureFolder(dir: string): void {
  try {
    mkdirSync(dir, { recursive: true });
  } catch {
    // read-only mount: nothing to create
  }
}
