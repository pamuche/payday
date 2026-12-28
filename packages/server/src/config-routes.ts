import { Readable } from "node:stream";
import type { FastifyInstance, FastifyReply, FastifyRequest } from "fastify";
import { BankFileError, isZip, unzip } from "@payday/bank";
import { UUID_V7_PATTERN } from "@payday/core";
import { ConfigBundleService, type BundleFiles, type BundleResult, type FileSource } from "@payday/db";
import { catalogOf, type LedgerRouteOptions } from "./ledger-routes.js";
import { checkLogo } from "./logo.js";
import { zip } from "./zip.js";

// The configuration bundle (PLAN A9, 3.7) over HTTP: one zip file out, one zip file in.

const MAX_BYTES = 10 * 1024 * 1024;

export function registerConfigRoutes(app: FastifyInstance, opts: LedgerRouteOptions & { version: string; sourceOf: (tenantId: string) => FileSource | undefined }): void {
  const { taxSets, layouts, legalForms, charts, banks } = opts.data;
  const service = (req: FastifyRequest) =>
    new ConfigBundleService(opts.db, { tenantId: req.tenantId!, companyIds: "*", deviceId: opts.deviceId }, {
      catalog: catalogOf(opts.data), version: opts.version, taxSets, layouts, legalForms, charts, banks, checkLogo, source: opts.sourceOf(req.tenantId!),
    });
  const company = (req: FastifyRequest) => {
    const id = (req.params as { companyId: string }).companyId;
    if (!UUID_V7_PATTERN.test(id)) throw new RangeError("invalid company id");
    return id;
  };

  app.get("/api/companies/:companyId/config/bundle", async (req, reply) => {
    const { name, files } = await service(req).export(company(req));
    const plain = name.toLowerCase().replace(/ä/g, "ae").replace(/ö/g, "oe").replace(/ü/g, "ue").replace(/ß/g, "ss").replace(/[^a-z0-9]+/g, "-").replace(/^-+|-+$/g, "") || "company";
    const folder = `${plain}-config`;
    const entries = async function* () {
      for (const [n, data] of files) yield { name: `${folder}/${n}`, data };
    };
    return reply.type("application/zip").header("content-disposition", `attachment; filename="${folder}.zip"`).send(Readable.from(zip(entries())));
  });

  /** `preview=1` changes nothing; a save sends the preview's `token`, so it does what was shown. */
  const importWith = async (req: FastifyRequest, reply: FastifyReply, run: (files: BundleFiles, o: { name?: string; preview: boolean; token?: string }) => Promise<BundleResult>) => {
    const q = req.query as { preview?: string; token?: string; name?: string };
    const preview = q.preview === "1";
    if (!preview && !q.token) throw new RangeError("token missing: ask for a preview first");
    if (!Buffer.isBuffer(req.body)) throw new RangeError("the zip file is missing");
    const r = await run(filesOf(req.body), { preview, ...(q.token ? { token: q.token } : {}), ...(q.name ? { name: q.name } : {}) });
    return reply.code(r.ok ? 200 : 422).send(r);
  };
  app.post("/api/config-bundles", { bodyLimit: MAX_BYTES }, (req, reply) => importWith(req, reply, (files, o) => service(req).create(files, o)));
  app.post("/api/companies/:companyId/config/bundle", { bodyLimit: MAX_BYTES }, (req, reply) => {
    const id = company(req);
    return importWith(req, reply, (files, o) => service(req).update(id, files, o));
  });
}

/** Not a zip, or a damaged one: no files, which the service refuses as "no configuration bundle". */
function filesOf(body: Buffer): BundleFiles {
  if (!isZip(body)) return new Map();
  try {
    return new Map(unzip(body).map((f) => [f.name, f.data]));
  } catch (e) {
    if (e instanceof BankFileError) return new Map();
    throw e;
  }
}
