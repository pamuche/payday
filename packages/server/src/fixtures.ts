import { existsSync, readdirSync, readFileSync } from "node:fs";
import { join } from "node:path";
import type { FastifyInstance } from "fastify";
import { parse as parseYaml } from "yaml";

// Loading a fixture company (tests/fixtures/tenants/<tenant>/companies/<name>/) into a running
// app through its own API: company.yaml creates the company, bookings-*.csv are posted one by one
// (gapless numbers, hash chain, all checks), exactly as the booking screens would.
//
// bookings CSV: nr;date;text;debit;credit;gross;tax_code[;partner] — gross in German format ("1.234,56"),
// tax on the P&L side (input codes on the debit line, output codes on the credit line). `partner` is a
// key of partners.csv (key;name;roles;iban, roles separated by ","): set on both lines; contacts on a
// Sammelkonto get their Personenkonto number at that posting (C18). Rows that follow each other with
// the same nr are one split booking: the lines of an account on the same side are added up.
//
// accounts.csv (number;name;type[;report_position]) adds the company's own accounts to its chart; the
// position is only needed where the chart has no number ranges.
//
// documents.csv (file;date;number;amount;partner;bookings) archives the files in documents/ and links them
// to bookings ("2024/14,2024/19"). Left out where the app has no document store.

export interface FixtureResult {
  name: string;
  status: "loaded" | "exists" | "skipped";
  reason?: string;
  bookings: number;
  partners?: number;
  documents?: number;
}

const rows = (text: string) =>
  text
    .trim()
    .split(/\r?\n/)
    .slice(1)
    .filter((l) => l.trim())
    .map((l) => l.split(";"));

/**
 * `asNew`: when the company exists already, load it again under the next free name ("… (2)"), because
 * a company with posted bookings can't be deleted or replaced.
 */
export async function loadFixtureCompany(app: FastifyInstance, tenantId: string, dir: string, opts: { asNew?: boolean } = {}): Promise<FixtureResult> {
  const config = parseYaml(readFileSync(join(dir, "company.yaml"), "utf8")) as Record<string, unknown>;
  let name = String(config.name);
  const call = async (method: "GET" | "POST", url: string, payload?: object) => {
    const r = await app.inject({ method, url, headers: { "x-payday-tenant": tenantId }, ...(payload ? { payload } : {}) });
    return { status: r.statusCode, body: r.json() as unknown, text: r.body };
  };

  const existing = (await call("GET", "/api/companies")).body as { name: string }[];
  const taken = new Set(existing.map((c) => c.name));
  if (taken.has(name)) {
    if (!opts.asNew) return { name, status: "exists", bookings: 0 };
    let n = 2;
    while (taken.has(`${name} (${n})`)) n++;
    name = `${name} (${n})`;
    config.name = name;
  }
  const catalog = (await call("GET", "/api/catalog")).body as { charts: { id: string }[] };
  if (!catalog.charts.some((c) => c.id === config.chart))
    return { name, status: "skipped", reason: `chart ${String(config.chart)} is not installed (SKR04: pnpm data:skr04)`, bookings: 0 };

  const created = await call("POST", "/api/companies", { config });
  if (created.status !== 201) throw new Error(`${name}: company refused: ${created.text}`);
  const id = (created.body as { id: string }).id;
  const kinds = new Map(((await call("GET", `/api/companies/${id}/tax-codes`)).body as { id: string; kind: string }[]).map((t) => [t.id, t.kind]));

  const afile = join(dir, "accounts.csv");
  if (existsSync(afile))
    for (const [number, aname, type, reportPosition] of rows(readFileSync(afile, "utf8"))) {
      const r = await call("POST", `/api/companies/${id}/accounts`, { number, name: aname, type, ...(reportPosition ? { reportPosition } : {}) });
      if (r.status >= 300) throw new Error(`accounts.csv ${number}: refused: ${r.text}`);
    }

  const partners = new Map<string, string>();
  const pfile = join(dir, "partners.csv");
  if (existsSync(pfile))
    for (const [key, pname, roles, iban] of rows(readFileSync(pfile, "utf8"))) {
      const r = await call("POST", `/api/companies/${id}/parties`, { name: pname, roles: (roles ?? "").split(",").filter(Boolean), ...(iban ? { iban } : {}) });
      if (r.status !== 201) throw new Error(`partners.csv ${key}: refused: ${r.text}`);
      partners.set(key!, (r.body as { id: string }).id);
    }

  let count = 0;
  const entryIds = new Map<string, string>(); // "2024/14" → id
  const files = readdirSync(dir).filter((f) => /^bookings-.*\.csv$/.test(f)).sort();
  for (const file of files)
    for (const booking of splitBookings(rows(readFileSync(join(dir, file), "utf8")))) {
      const [nr, date, text] = booking[0]!;
      const lines = new Map<string, { account: string; side: "debit" | "credit"; cents: bigint; taxCode: string | null; partyId?: string }>();
      for (const [, , , debit, credit, gross, tax, partner] of booking) {
        const partyId = partner ? partners.get(partner) : undefined;
        if (partner && !partyId) throw new Error(`${file} #${nr}: unknown partner ${partner}`);
        const cents = BigInt(gross!.replace(/\./g, "").replace(",", ""));
        const kind = tax ? kinds.get(tax) : undefined;
        if (tax && !kind) throw new Error(`${file} #${nr}: unknown tax code ${tax}`);
        for (const [account, side, taxed] of [[debit!, "debit", kind === "input"], [credit!, "credit", kind === "output"]] as const) {
          const taxCode = taxed ? tax! : null;
          const key = [account, side, taxCode, partyId].join("|");
          const line = lines.get(key);
          if (line) line.cents += cents;
          else lines.set(key, { account, side, cents, taxCode, ...(partyId ? { partyId } : {}) });
        }
      }
      const r = await call("POST", `/api/companies/${id}/entries`, { date, text, lines: [...lines.values()].map(({ cents, ...l }) => ({ ...l, amount: cents.toString() })) });
      if (r.status !== 201) throw new Error(`${file} #${nr} (${text}) refused: ${r.text}`);
      const e = r.body as { id: string; number: number; fiscalYear: { label: string } };
      entryIds.set(`${e.fiscalYear.label}/${e.number}`, e.id);
      count++;
    }
  const documents = await loadDocuments(app, tenantId, id, dir, partners, entryIds);
  return { name, status: "loaded", bookings: count, partners: partners.size, ...(documents ? { documents } : {}) };
}

async function loadDocuments(app: FastifyInstance, tenantId: string, company: string, dir: string, partners: Map<string, string>, entryIds: Map<string, string>): Promise<number> {
  const file = join(dir, "documents.csv");
  if (!existsSync(file)) return 0;
  const base = `/api/companies/${company}/documents`;
  const headers = { "x-payday-tenant": tenantId };
  let count = 0;
  for (const [name, date, number, amount, partner, bookings] of rows(readFileSync(file, "utf8"))) {
    const up = await app.inject({ method: "POST", url: `${base}?name=${encodeURIComponent(name!)}`, headers: { ...headers, "content-type": "application/octet-stream" }, payload: readFileSync(join(dir, "documents", name!)) });
    if (up.statusCode === 422 && up.body.includes('"doc_no_store"')) return 0;
    if (up.statusCode !== 201) throw new Error(`documents.csv ${name}: refused: ${up.body}`);
    const { id, version } = (up.json() as { document: { id: string; version: number } }).document;
    const put = await app.inject({
      method: "PUT", url: `${base}/${id}`, headers,
      payload: { date, number, amount: amount!.replace(/[.,]/g, ""), partyId: partner ? partners.get(partner) : null, expectedVersion: version },
    });
    if (put.statusCode !== 200) throw new Error(`documents.csv ${name}: refused: ${put.body}`);
    for (const no of (bookings ?? "").split(",").filter(Boolean)) {
      const r = await app.inject({ method: "POST", url: `${base}/${id}/links`, headers, payload: { entryId: entryIds.get(no) } });
      if (r.statusCode !== 201) throw new Error(`documents.csv ${name}: booking ${no} refused: ${r.body}`);
    }
    count++;
  }
  return count;
}

/** Rows that follow each other with the same nr, date and text belong together. */
function splitBookings(all: string[][]): string[][][] {
  const out: string[][][] = [];
  for (const r of all) {
    const last = out.at(-1);
    if (last && [0, 1, 2].every((i) => last[0]![i] === r[i])) last.push(r);
    else out.push([r]);
  }
  return out;
}

/** Fixture company folders of a tenant, by folder name. */
export function fixtureCompanies(root: string, tenant = "demo"): Map<string, string> {
  const base = join(root, "tenants", tenant, "companies");
  if (!existsSync(base)) return new Map();
  return new Map(
    readdirSync(base)
      .filter((d) => existsSync(join(base, d, "company.yaml")))
      .sort()
      .map((d) => [d, join(base, d)]),
  );
}
