import { Readable } from "node:stream";
import type { FastifyInstance, FastifyRequest } from "fastify";
import { DOCUMENT_MAX_BYTES, EXPORT_BASES, Money, UUID_V7_PATTERN, exportIndex, isIsoDate, sniffDocument, type ExportFilter, type FileState } from "@payday/core";
import { DocumentError, DocumentService, type DocumentFields, type DocumentRow } from "@payday/db";
import { catalogOf } from "./ledger-routes.js";
import type { FolderRouteOptions } from "./folder-routes.js";
import { ZIP_MAX_BYTES, ZIP_MAX_FILES, zip, type ZipEntry } from "./zip.js";

// Documents (Belege, PLAN F). Files are sent as they are (application/octet-stream). Amounts are cent strings.

const plain = (d: DocumentRow) => ({ ...d, amount: d.amount?.cents.toString() });

export function registerDocumentRoutes(app: FastifyInstance, opts: FolderRouteOptions): void {
  const catalog = catalogOf(opts.data);
  const service = (req: FastifyRequest) => {
    if (!opts.documents) throw new DocumentError("doc_no_store", "no document store is configured (PAYDAY_DOCUMENTS_DIR)");
    return new DocumentService(opts.db, { tenantId: req.tenantId!, companyIds: "*", deviceId: opts.deviceId }, catalog, opts.documents, opts.sourceOf(req.tenantId!));
  };
  const uuid = (v: unknown, name: string): string => {
    if (typeof v !== "string" || !UUID_V7_PATTERN.test(v)) throw new RangeError(`invalid ${name}`);
    return v;
  };
  const param = (req: FastifyRequest, name: string) => uuid((req.params as Record<string, string>)[name], name);
  const company = (req: FastifyRequest) => param(req, "companyId");
  const query = (req: FastifyRequest) => req.query as Record<string, string | undefined>;
  const base = "/api/companies/:companyId/documents";

  app.addContentTypeParser("application/octet-stream", { parseAs: "buffer", bodyLimit: DOCUMENT_MAX_BYTES }, (_req, body, done) => done(null, body));

  app.get(base, async (req) => (await service(req).list(company(req))).map(plain));

  app.post(base, { bodyLimit: DOCUMENT_MAX_BYTES }, async (req, reply) => {
    const { name, entryId, folderId } = query(req);
    // only the last part of a path, no control characters
    const clean = (name ?? "").split(/[/\\]/).at(-1)!.replace(/\p{Cc}/gu, "").trim();
    if (!clean || clean.length > 255) throw new RangeError("name missing or too long");
    const data = Buffer.isBuffer(req.body) ? req.body : Buffer.alloc(0);
    const r = await service(req).add(company(req), { name: clean, data, mime: sniffDocument(data) }, entryId === undefined ? undefined : uuid(entryId, "entryId"), folderId === undefined ? undefined : uuid(folderId, "folderId"));
    return reply.code(r.existing ? 200 : 201).send({ document: plain(r.document), existing: r.existing });
  });

  app.get(`${base}/:id/content`, async (req, reply) => {
    const { document, data } = await service(req).content(company(req), param(req, "id"));
    return reply
      .type(document.mime)
      .header("x-content-type-options", "nosniff")
      .header("cache-control", "private, no-store")
      .header("content-security-policy", "sandbox")
      .header("content-disposition", `attachment; filename*=UTF-8''${encodeURIComponent(document.name).replace(/['()*]/g, (c) => `%${c.charCodeAt(0).toString(16)}`)}`)
      .send(Buffer.from(data));
  });

  app.put(`${base}/:id`, async (req) => {
    const b = (req.body ?? {}) as Record<string, unknown>;
    if (typeof b.expectedVersion !== "number") throw new RangeError("expectedVersion missing");
    const text = (k: string, max: number): string | undefined => {
      const v = b[k];
      if (v === undefined || v === null || v === "") return undefined;
      if (typeof v !== "string" || v.length > max) throw new RangeError(`invalid ${k}`);
      return v.trim() || undefined;
    };
    const [title, date, number, amount, partyId, note] = [text("title", 255), text("date", 10), text("number", 100), text("amount", 18), text("partyId", 36), text("note", 2000)];
    if (amount !== undefined && !/^\d{1,16}$/.test(amount)) throw new RangeError("invalid amount");
    const others = b.partyIds ?? [];
    if (!Array.isArray(others) || others.length > 50) throw new RangeError("invalid partyIds");
    const f: DocumentFields = {
      ...(title ? { title } : {}), partyIds: others.map((p) => uuid(p, "partyIds")),
      ...(date ? { date } : {}), ...(number ? { number } : {}), ...(amount ? { amount: Money.fromCents(BigInt(amount)) } : {}),
      ...(partyId ? { partyId: uuid(partyId, "partyId") } : {}), ...(note ? { note } : {}),
    };
    return plain(await service(req).update(company(req), param(req, "id"), f, b.expectedVersion));
  });

  // the tree (F2g)
  const folderInput = (req: FastifyRequest): { name: string; parentId?: string } => {
    const { name, parentId } = (req.body ?? {}) as Record<string, unknown>;
    const plainName = typeof name === "string" ? name.replace(/\p{Cc}/gu, "").trim() : "";
    if (!plainName || plainName.length > 100) throw new RangeError("name missing or too long");
    return { name: plainName, ...(parentId === undefined || parentId === null ? {} : { parentId: uuid(parentId, "parentId") }) };
  };
  app.get(`${base}/folders`, async (req) => service(req).folders(company(req)));
  app.post(`${base}/folders`, async (req, reply) => reply.code(201).send(await service(req).saveFolder(company(req), folderInput(req))));
  app.put(`${base}/folders/:folderId`, async (req) => service(req).saveFolder(company(req), folderInput(req), param(req, "folderId")));
  app.delete(`${base}/folders/:folderId`, async (req, reply) => {
    await service(req).removeFolder(company(req), param(req, "folderId"));
    return reply.code(204).send();
  });
  app.put(`${base}/:id/folder`, async (req) => {
    const folderId = (req.body as { folderId?: unknown } | undefined)?.folderId;
    return plain(await service(req).move(company(req), param(req, "id"), folderId === undefined || folderId === null ? undefined : uuid(folderId, "folderId")));
  });

  app.delete(`${base}/:id`, async (req, reply) => {
    await service(req).delete(company(req), param(req, "id"));
    return reply.code(204).send();
  });

  app.get(`${base}/:id/proposals`, async (req) => (await service(req).proposals(company(req), param(req, "id"))).map((p) => ({ ...p, amount: p.amount.cents.toString() })));
  app.post(`${base}/:id/links`, async (req, reply) =>
    reply.code(201).send(plain(await service(req).link(company(req), param(req, "id"), uuid((req.body as { entryId?: unknown } | undefined)?.entryId, "entryId")))),
  );
  app.delete(`${base}/:id/links/:entryId`, async (req) => plain(await service(req).unlink(company(req), param(req, "id"), param(req, "entryId"))));

  // linked files (F2a)
  app.post(`${base}/link-files`, async (req, reply) => {
    const paths = (req.body as { paths?: unknown } | undefined)?.paths;
    if (!Array.isArray(paths) || paths.length === 0 || paths.length > 500 || !paths.every((p) => typeof p === "string" && p !== "")) throw new RangeError("paths missing");
    const results = [];
    for (const path of paths as string[]) {
      try {
        const r = await service(req).linkFile(company(req), path);
        results.push({ path, document: plain(r.document), existing: r.existing });
      } catch (e) {
        if (!(e instanceof DocumentError)) throw e;
        results.push({ path, issue: e.issue });
      }
    }
    return reply.code(201).send(results);
  });
  app.post(`${base}/:id/find-file`, async (req) => plain(await service(req).findMoved(company(req), param(req, "id"))));
  app.post(`${base}/:id/take-changed`, async (req) => plain(await service(req).takeChanged(company(req), param(req, "id"))));

  // ---------------------------------------------------------------- export by period (F2e)

  const filter = (req: FastifyRequest): ExportFilter => {
    const { from, to, by, account } = query(req);
    const basis = EXPORT_BASES.find((x) => x === by);
    if (!isIsoDate(from) || !isIsoDate(to) || from > to) throw new RangeError("from and to must be a period");
    if (!basis) throw new RangeError("by must be booking, document or posted");
    return { from, to, by: basis, ...(account ? { account } : {}) };
  };

  app.get(`${base}/export/preview`, async (req) => {
    const { items, missing } = await service(req).planExport(company(req), filter(req));
    return { files: items.length, withoutBooking: items.filter((i) => i.bookings.length === 0).length, missing: missing.length, names: items.slice(0, 5).map((i) => i.fileName) };
  });

  /** A zip with the files and index.csv; a missing or damaged file is named there, the rest still comes. */
  app.get(`${base}/export`, async (req, reply) => {
    const [svc, id, f] = [service(req), company(req), filter(req)];
    const { items } = await svc.planExport(id, f);
    if (items.length === 0) throw new DocumentError("doc_export_empty", "no documents in this period");
    if (items.length >= ZIP_MAX_FILES || items.reduce((s, i) => s + (i.document as unknown as DocumentRow).size, 0) > ZIP_MAX_BYTES - 64 * 1024 * 1024)
      throw new DocumentError("doc_export_large", "too many documents for one zip file; choose a shorter period");
    await svc.logExport(id, f, items.length);
    const entries = async function* (): AsyncGenerator<ZipEntry> {
      const state = new Map<string, FileState>();
      for (const i of items) {
        const data = await svc.exportFile(id, i);
        state.set(i.document.id, typeof data === "string" ? data : "ok");
        if (typeof data !== "string") yield { name: i.fileName, data };
      }
      // with a byte order mark, so spreadsheets read the umlauts
      yield { name: "index.csv", data: Buffer.from(`\ufeff${exportIndex(items, (d) => state.get(d) ?? "missing")}`, "utf8") };
    };
    return reply.type("application/zip").header("content-disposition", `attachment; filename="Dokumente_${f.from}_${f.to}.zip"`).send(Readable.from(zip(entries())));
  });
}
