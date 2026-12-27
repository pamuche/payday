import type { FastifyInstance, FastifyRequest } from "fastify";
import { BankFileError, type BankTransaction } from "@payday/bank";
import { UUID_V7_PATTERN } from "@payday/core";
import { BankImportService, type ImportInput, type ImportReport } from "@payday/db";
import { catalogOf, type LedgerRouteOptions } from "./ledger-routes.js";

// Bank file import API (PLAN D6, D7). Files arrive as base64 in JSON, like the logo. Amounts are cent strings.

export const BANK_FILE_MAX_BYTES = 10 * 1024 * 1024;

const plain = (t: BankTransaction) => ({ ...t, amount: t.amount.cents.toString() });
const report = (r: ImportReport) => ({ ...r, items: r.items.map((i) => ({ ...i, transaction: plain(i.transaction) })) });

export function registerBankRoutes(app: FastifyInstance, opts: LedgerRouteOptions): void {
  const catalog = catalogOf(opts.data);
  const service = (req: FastifyRequest) =>
    new BankImportService(opts.db, { tenantId: req.tenantId!, companyIds: "*", deviceId: opts.deviceId }, catalog, opts.data.banks);
  const uuid = (v: unknown, name: string): string => {
    if (typeof v !== "string" || !UUID_V7_PATTERN.test(v)) throw new RangeError(`invalid ${name}`);
    return v;
  };
  const company = (req: FastifyRequest) => uuid((req.params as { companyId: string }).companyId, "company id");
  const input = (req: FastifyRequest): ImportInput => {
    const b = (req.body ?? {}) as { fileName?: unknown; data?: unknown; bankId?: unknown };
    if (typeof b.fileName !== "string" || !b.fileName.trim() || b.fileName.length > 255) throw new RangeError("fileName missing");
    if (typeof b.data !== "string" || !/^[A-Za-z0-9+/]*={0,2}$/.test(b.data)) throw new RangeError("data must be base64");
    if (b.bankId !== undefined && typeof b.bankId !== "string") throw new RangeError("invalid bankId");
    const data = Buffer.from(b.data, "base64");
    if (data.length > BANK_FILE_MAX_BYTES) throw new BankFileError({ code: "bank_file_too_large", message: "the file is larger than 10 MB" });
    return { fileName: b.fileName.trim(), data, ...(b.bankId ? { bankId: b.bankId } : {}) };
  };
  const base = "/api/companies/:companyId";
  const upload = { bodyLimit: Math.ceil((BANK_FILE_MAX_BYTES * 4) / 3) + 4096 };

  app.post(`${base}/bank-imports/preview`, upload, async (req) => report(await service(req).preview(company(req), input(req))));
  app.post(`${base}/bank-imports`, upload, async (req, reply) => reply.code(201).send(report(await service(req).import(company(req), input(req)))));
  app.get(`${base}/bank-imports`, async (req) => service(req).imports(company(req)));
  app.post(`${base}/bank-imports/:importId/undo`, async (req) => service(req).undo(company(req), uuid((req.params as { importId: string }).importId, "import id")));
  app.get(`${base}/bank-transactions`, async (req) => (await service(req).transactions(company(req))).map(plain));
  app.post(`${base}/bank-transactions/decide`, async (req, reply) => {
    const b = (req.body ?? {}) as { ids?: unknown; decision?: unknown };
    if (!Array.isArray(b.ids) || b.ids.length === 0) throw new RangeError("ids missing");
    if (b.decision !== "new" && b.decision !== "duplicate") throw new RangeError("decision must be new or duplicate");
    await service(req).decide(company(req), b.ids.map((i) => uuid(i, "transaction id")), b.decision);
    return reply.code(204).send();
  });
}
