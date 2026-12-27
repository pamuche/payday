import { afterAll, beforeAll, describe, expect, it } from "vitest";
import {
  BUILTIN_MODULES,
  Money,
  uuidv7,
  type DraftLine,
  type EntryDraft,
} from "@payday/core";
import { loadBundleOrThrow } from "@payday/data";
import { readAllData } from "@payday/data/fs";
import {
  AdminRepo,
  LedgerError,
  LedgerService,
  TenantRepo,
  type Db,
  type PgDb,
  type SqliteDb,
  type StoredEntry,
  type TenantContext,
} from "../src/index.js";
import { harnesses } from "./harness.js";

const bundle = loadBundleOrThrow(readAllData());
const chart = bundle.charts.get("testframe")!; // the invented chart: no account numbers from SKR04 in tests
const taxSets = [...bundle.taxSets.values()];
const catalog = {
  legalForms: new Set(bundle.legalForms.keys()),
  sizeClasses: new Set(["kleinst", "klein", "mittel", "gross"]),
  charts: new Set(bundle.charts.keys()),
  taxSets: new Set(bundle.taxSets.keys()),
  modules: BUILTIN_MODULES,
};
const role = (r: string) => chart.roles[r]!;
const bank = role("bank_default");
const expense = role("zinsaufwand");
const vst19 = role("vorsteuer_19");

const companyConfig = (gobd: "strict" | "relaxed") => ({
  name: `GoBD ${gobd}`,
  legal_form: "gmbh",
  chart: "testframe",
  gobd_mode: gobd,
  vat: {
    enabled: true,
    method: "soll",
    filing_period: "monthly",
    valid_from: "2020-01-01",
  },
});

let seq = 1_800_000_000_000n;
const id = () => uuidv7(++seq, new Uint8Array(10));
const line = (
  account: string,
  side: DraftLine["side"],
  amount: string,
  extra: Partial<DraftLine> = {},
): DraftLine => ({ account, side, amount: Money.parse(amount), ...extra });
const entry = (
  date: string,
  amount = "119,00",
  extra: Partial<EntryDraft> = {},
): EntryDraft => ({
  id: id(),
  date,
  text: `Rechnung ${amount}`,
  lines: [
    line(expense, "debit", amount, { taxCode: "VSt19" }),
    line(bank, "credit", amount),
  ],
  ...extra,
});

for (const h of harnesses) {
  describe(`ledger on ${h.name}`, () => {
    let db: PgDb | SqliteDb;
    let cleanup: () => Promise<void>;
    let ctx: TenantContext;
    let ledger: LedgerService;
    let strict: string;
    let relaxed: string;
    let otherTenant: TenantContext;
    let otherCompany: string;

    beforeAll(async () => {
      ({ db, cleanup } = await h.open());
      const admin = new AdminRepo(db, "test-device");
      ctx = {
        tenantId: await admin.createTenant("A"),
        companyIds: "*",
        deviceId: "test-device",
      };
      otherTenant = {
        tenantId: await admin.createTenant("B"),
        companyIds: "*",
        deviceId: "test-device",
      };
      const repo = new TenantRepo(db, ctx);
      strict = await repo.createCompany("Strict GmbH", companyConfig("strict"));
      relaxed = await repo.createCompany(
        "Relaxed GmbH",
        companyConfig("relaxed"),
      );
      ledger = new LedgerService(db, ctx, catalog);
      await ledger.installChart(strict, chart, taxSets);
      await ledger.installChart(relaxed, chart, taxSets);
      otherCompany = await new TenantRepo(db, otherTenant).createCompany(
        "B GmbH",
        companyConfig("strict"),
      );
      await new LedgerService(db, otherTenant, catalog).installChart(
        otherCompany,
        chart,
        taxSets,
      );
    });
    afterAll(async () => cleanup());

    describe("posting", () => {
      it("posts with the core's tax split and stores every line", async () => {
        const e = await ledger.post(strict, entry("2026-01-15"));
        expect(e.number).toBe(1);
        const stored = await ledger.getEntry(strict, e.id);
        expect(
          stored!.lines.map(
            (l) => `${l.side} ${l.account} ${l.amount.format()}`,
          ),
        ).toEqual([
          `debit ${expense} 100,00`,
          `debit ${vst19} 19,00`,
          `credit ${bank} 119,00`,
        ]);
        expect(stored!.fiscalYear).toEqual({
          start: "2026-01-01",
          end: "2026-12-31",
          label: "2026",
        });
      });

      it("numbers are gapless per fiscal year and restart in a new year", async () => {
        const a = await ledger.post(strict, entry("2026-02-01"));
        const b = await ledger.post(strict, entry("2026-02-02"));
        const c = await ledger.post(strict, entry("2025-12-31"));
        expect([a.number, b.number]).toEqual([2, 3]);
        expect(c.number).toBe(1);
        expect(c.fiscalYear.label).toBe("2025");
      });

      it("a refused entry writes nothing and uses no number", async () => {
        const bad = entry("2026-03-01");
        bad.lines[1] = line(bank, "credit", "118,00");
        await expect(ledger.post(strict, bad)).rejects.toThrow(LedgerError);
        expect(await ledger.getEntry(strict, bad.id)).toBeUndefined();
        expect((await ledger.post(strict, entry("2026-03-02"))).number).toBe(4);
      });

      it("drafts have no number; posting a draft keeps its id", async () => {
        const d = entry("2026-03-05");
        await ledger.saveDraft(strict, d);
        const rows = await db.all<{ status: string; number: number | null }>(
          "SELECT status, number FROM journal_entry WHERE id = ?",
          [d.id],
        );
        expect(rows).toEqual([{ status: "draft", number: null }]);
        const p = await ledger.post(strict, d);
        expect(p.id).toBe(d.id);
        expect(p.number).toBe(5);
      });

      it("contacts can be linked to booking lines", async () => {
        const partyId = await ledger.createParty(strict, {
          name: "Lieferant AG",
          roles: ["supplier"],
        });
        const e = await ledger.post(
          strict,
          entry("2026-03-06", "10,00", {
            lines: [
              line(expense, "debit", "10,00", { partyId, taxCode: null }),
              line(bank, "credit", "10,00"),
            ],
          }),
        );
        expect((await ledger.getEntry(strict, e.id))!.lines[0]!.partyId).toBe(
          partyId,
        );
        await expect(
          ledger.createParty(strict, { name: "", roles: [] }),
        ).rejects.toThrow(/invalid contact/);
      });

      it("every posting is in the change log and the audit log", async () => {
        const e = await ledger.post(strict, entry("2026-03-07"));
        const repo = new TenantRepo(db, ctx);
        expect(
          (await repo.listChanges()).some(
            (c) => c.entity === "journal_entry" && c.entity_id === e.id,
          ),
        ).toBe(true);
        expect(
          (await repo.listAudit()).find(
            (a) => a.entity_id === e.id && a.action === "post",
          )?.data,
        ).toMatchObject({ number: e.number, fiscalYear: "2026" });
      });
    });

    describe("Storno", () => {
      it("posts a linked mirror entry; a second Storno is refused", async () => {
        const e = await ledger.post(strict, entry("2026-04-01"));
        const s = await ledger.reverse(strict, e.id, { date: "2026-04-02" });
        expect(s.reverses).toBe(e.id);
        expect(s.lines.map((l) => l.side)).toEqual(
          e.lines.map((l) => (l.side === "debit" ? "credit" : "debit")),
        );
        await expect(
          ledger.reverse(strict, e.id, { date: "2026-04-03" }),
        ).rejects.toThrow(/already been reversed/);
      });
    });

    describe("GoBD strict", () => {
      it("the service refuses changes and deletes", async () => {
        const e = await ledger.post(strict, entry("2026-04-10"));
        await expect(
          ledger.updatePosted(strict, { ...entry("2026-04-10"), id: e.id }),
        ).rejects.toThrow(/strict/);
        await expect(ledger.deletePosted(strict, e.id)).rejects.toThrow(
          /strict/,
        );
      });

      it("the database refuses changes even when the code is bypassed", async () => {
        const e = await ledger.post(strict, entry("2026-04-11"));
        await expect(
          db.run("UPDATE journal_entry SET text = 'x' WHERE id = ?", [e.id]),
        ).rejects.toThrow(/protected/);
        await expect(
          db.run("UPDATE journal_line SET amount = 1 WHERE entry_id = ?", [
            e.id,
          ]),
        ).rejects.toThrow(/protected/);
        await expect(
          db.run("DELETE FROM journal_line WHERE entry_id = ?", [e.id]),
        ).rejects.toThrow(/protected/);
        await expect(
          db.run("DELETE FROM journal_entry WHERE id = ?", [e.id]),
        ).rejects.toThrow(/never deleted/);
        const lineId = (
          await db.all<{ id: string }>("SELECT id FROM journal_line LIMIT 1")
        )[0]!.id;
        await expect(
          db.run(
            `INSERT INTO journal_line (id, tenant_id, company_id, entry_id, line_no, account, side, amount, kind, created_at, updated_at, origin_device)
             SELECT ?, tenant_id, company_id, entry_id, 99, account, side, amount, kind, created_at, updated_at, origin_device FROM journal_line WHERE id = ?`,
            [id(), lineId],
          ),
        ).rejects.toThrow(/protected/);
      });

      it("the hash chain verifies", async () => {
        const r = await ledger.verifyChain(strict);
        expect(r.ok).toBe(true);
        expect(r.ok && r.checked).toBeGreaterThan(5);
      });
    });

    describe("GoBD relaxed", () => {
      it("a posted entry can be changed; the number stays and double entry is checked again", async () => {
        const e = await ledger.post(relaxed, entry("2026-05-01"));
        expect(e.hash).toBeUndefined();
        const changed = await ledger.updatePosted(relaxed, {
          ...entry("2026-05-02", "238,00"),
          id: e.id,
        });
        expect(changed.number).toBe(e.number);
        expect(
          (await ledger.getEntry(relaxed, e.id))!.lines[2]!.amount.format(),
        ).toBe("238,00");
        const unbalanced = { ...entry("2026-05-02"), id: e.id };
        unbalanced.lines[1] = line(bank, "credit", "1,00");
        await expect(ledger.updatePosted(relaxed, unbalanced)).rejects.toThrow(
          /unbalanced|≠/,
        );
      });

      it("a delete leaves a gap: the number is not reused and the audit log keeps it", async () => {
        const a = await ledger.post(relaxed, entry("2026-05-10"));
        await ledger.deletePosted(relaxed, a.id);
        const b = await ledger.post(relaxed, entry("2026-05-11"));
        expect(b.number).toBe(a.number + 1);
        const stored = await ledger.listEntries(relaxed, "2026-01-01");
        expect(stored.find((e) => e.id === a.id)).toMatchObject({
          status: "deleted",
          lines: [],
        });
        const audit = await new TenantRepo(db, ctx).listAudit();
        expect(
          audit.find(
            (x) => x.action === "delete_posted" && x.entity_id === a.id,
          )?.data,
        ).toMatchObject({ number: a.number });
      });

      it("an entry can't move into another fiscal year", async () => {
        const e = await ledger.post(relaxed, entry("2026-05-20"));
        await expect(
          ledger.updatePosted(relaxed, { ...entry("2027-01-02"), id: e.id }),
        ).rejects.toThrow(/another fiscal year/);
      });
    });

    describe("closed years and period lock", () => {
      it("posting into a closed year is refused; the year can't be reopened", async () => {
        await ledger.post(relaxed, entry("2024-06-01"));
        await ledger.closeFiscalYear(relaxed, "2024-01-01");
        await expect(ledger.post(relaxed, entry("2024-06-02"))).rejects.toThrow(
          /closed/,
        );
        await expect(
          db.run(
            "UPDATE fiscal_year SET status = 'open' WHERE start_date = '2024-01-01'",
          ),
        ).rejects.toThrow(/closed fiscal years/);
      });
      it("relaxed changes in a closed year are refused by service and database", async () => {
        const [e] = await ledger.listEntries(relaxed, "2024-01-01");
        await expect(ledger.deletePosted(relaxed, e!.id)).rejects.toThrow(
          /closed/,
        );
        await expect(
          db.run("UPDATE journal_entry SET text = 'x' WHERE id = ?", [e!.id]),
        ).rejects.toThrow(/protected/);
      });
      it("the period lock refuses postings and Storno on or before its date", async () => {
        const e = await ledger.post(relaxed, entry("2026-06-01"));
        await ledger.lockPeriod(relaxed, "2026-06-30");
        await expect(ledger.post(relaxed, entry("2026-06-30"))).rejects.toThrow(
          /locked/,
        );
        await expect(
          ledger.reverse(relaxed, e.id, { date: "2026-06-15" }),
        ).rejects.toThrow(/locked/);
        await expect(
          ledger.updatePosted(relaxed, { ...entry("2026-06-01"), id: e.id }),
        ).rejects.toThrow(/locked/);
        expect(
          (await ledger.post(relaxed, entry("2026-07-01"))).number,
        ).toBeGreaterThan(0);
      });
    });

    describe("booking categories (C14)", () => {
      const defs = [
        { id: "projekt", name: "Projekt", values: ["Neubau", "Sanierung"] },
        { id: "bereich", name: "Bereich" },
        { id: "foerderung", name: "Förderung", active_from: "2026-06-01" },
      ];
      const auditData = async (entryId: string) =>
        (
          await db.all<{ data: unknown }>(
            "SELECT data FROM audit_log WHERE action = 'set_categories' AND entity_id = ? ORDER BY created_at, id",
            [entryId],
          )
        ).map((r) => (typeof r.data === "string" ? JSON.parse(r.data) : r.data));

      beforeAll(async () => {
        expect(await ledger.setCategoryDefinitions(strict, defs)).toEqual({ ok: true });
      });

      it("definitions are checked with the whole config; a bad one changes nothing", async () => {
        const r = await ledger.setCategoryDefinitions(strict, [{ id: "a", name: "A" }, { id: "a", name: "B" }]);
        expect(r.ok).toBe(false);
        expect((await ledger.config(strict)).categories.map((c) => c.id)).toEqual(["projekt", "bereich", "foerderung"]);
      });

      it("values on a posted strict entry change without touching the entry or the hash chain", async () => {
        const e = await ledger.post(strict, entry("2026-05-10"));
        const before = await ledger.getEntry(strict, e.id);
        expect(await ledger.setCategories(strict, e.id, { projekt: "Neubau", bereich: "Vertrieb" })).toEqual({
          bereich: "Vertrieb",
          projekt: "Neubau",
        });
        expect(await ledger.setCategories(strict, e.id, { projekt: "Sanierung", bereich: "" })).toEqual({ projekt: "Sanierung" });
        expect(await ledger.getEntry(strict, e.id)).toEqual(before);
        expect((await ledger.verifyChain(strict)).ok).toBe(true);
        expect((await ledger.categories(strict, [e.id])).get(e.id)).toEqual({ projekt: "Sanierung" });
        expect(await auditData(e.id)).toEqual([
          {
            changes: [
              { category: "projekt", old: null, new: "Neubau" },
              { category: "bereich", old: null, new: "Vertrieb" },
            ],
          },
          {
            changes: [
              { category: "projekt", old: "Neubau", new: "Sanierung" },
              { category: "bereich", old: "Vertrieb", new: null },
            ],
          },
        ]);
      });

      it("a value outside the list or a category not active on the booking date is refused", async () => {
        const e = await ledger.post(strict, entry("2026-05-11"));
        await expect(ledger.setCategories(strict, e.id, { projekt: "Garten" })).rejects.toThrow(LedgerError);
        await expect(ledger.setCategories(strict, e.id, { foerderung: "KfW" })).rejects.toThrow(/invalid category/);
        expect((await ledger.categories(strict, [e.id])).get(e.id)).toBeUndefined();
      });

      it("drafts carry categories; discarding a draft removes them", async () => {
        const d = entry("2026-06-02");
        await ledger.saveDraft(strict, d);
        await ledger.setCategories(strict, d.id, { foerderung: "KfW" });
        await ledger.post(strict, d);
        expect((await ledger.categories(strict, [d.id])).get(d.id)).toEqual({ foerderung: "KfW" });
        const d2 = entry("2026-06-03");
        await ledger.saveDraft(strict, d2);
        await ledger.setCategories(strict, d2.id, { bereich: "X" });
        await ledger.deleteDraft(strict, d2.id);
        expect((await ledger.categories(strict)).has(d2.id)).toBe(false);
      });

      it("another tenant can neither read nor set categories", async () => {
        const e = await ledger.post(strict, entry("2026-05-12"));
        const other = new LedgerService(db, otherTenant, catalog);
        await expect(other.categories(strict)).rejects.toThrow(/not accessible/);
        await expect(other.setCategories(strict, e.id, { bereich: "X" })).rejects.toThrow(/not accessible/);
        await expect(other.setCategoryDefinitions(strict, [])).rejects.toThrow(/not accessible/);
      });
    });

    describe("batch editing (C15)", () => {
      const kasse = role("kasse");
      const count = async (co: string) => (await ledger.listEntries(co)).length;
      const lines = (e: StoredEntry | undefined) => e!.lines.map((l) => `${l.side} ${l.account} ${l.amount.cents}`);

      it("strict: preview changes nothing; apply = Storno + corrected entry for each, categories carried over", async () => {
        const e1 = await ledger.post(strict, entry("2026-07-01"));
        const e2 = await ledger.post(strict, entry("2026-07-02", "50,00"));
        await ledger.setCategories(strict, e1.id, { bereich: "Vertrieb" });
        const n = await count(strict);
        const change = { replaceAccounts: [{ from: bank, to: kasse }], text: "Bar bezahlt" };

        const preview = await ledger.previewBatch(strict, [e1.id, e2.id], change);
        expect(preview.ok).toBe(true);
        expect(preview.batchId).toBeUndefined();
        expect(preview.items.map((i) => i.action)).toEqual(["storno_and_new", "storno_and_new"]);
        expect(await count(strict)).toBe(n);

        const applied = await ledger.applyBatch(strict, [e1.id, e2.id], change);
        expect(applied.ok).toBe(true);
        // the preview showed the same numbers that were then used
        expect(applied.items.map((i) => [i.reversal?.number, i.created?.number])).toEqual(preview.items.map((i) => [i.reversal?.number, i.created?.number]));
        expect(await count(strict)).toBe(n + 4);
        const new1 = await ledger.getEntry(strict, applied.items[0]!.created!.id);
        expect(new1!.text).toBe("Bar bezahlt");
        expect(new1!.lines.map((l) => l.account)).toContain(kasse);
        expect(new1!.lines.map((l) => l.account)).not.toContain(bank);
        // same lines, only the bank account replaced by the cash account
        expect(lines(new1)).toEqual(e1.lines.map((l) => `${l.side} ${l.account === bank ? kasse : l.account} ${l.amount.cents}`));
        expect((await ledger.categories(strict, [new1!.id])).get(new1!.id)).toEqual({ bereich: "Vertrieb" });
        expect((await ledger.verifyChain(strict)).ok).toBe(true);

        // undo: corrected again by the same rules, the books are as before
        const undo = await ledger.undoBatch(strict, applied.batchId!);
        expect(undo.items.map((i) => i.action)).toEqual(["storno_and_new", "storno_and_new"]);
        expect(await count(strict)).toBe(n + 8);
        const back = await ledger.getEntry(strict, undo.items[1]!.created!.id); // items run in reverse order
        expect(lines(back)).toEqual(lines(e1));
        expect(back!.text).toBe(e1.text);
        expect((await ledger.categories(strict, [back!.id])).get(back!.id)).toEqual({ bereich: "Vertrieb" });
        await expect(ledger.undoBatch(strict, applied.batchId!)).rejects.toThrow(/already undone/);
        expect((await ledger.verifyChain(strict)).ok).toBe(true);
        const batches = await ledger.listBatches(strict);
        expect(batches[0]).toMatchObject({ undoes: applied.batchId, items: 2 });
        expect(batches[1]).toMatchObject({ id: applied.batchId, undoneBy: undo.batchId });
      });

      it("strict: a category-only batch never touches the posted record", async () => {
        const e = await ledger.post(strict, entry("2026-07-05"));
        const n = await count(strict);
        const r = await ledger.applyBatch(strict, [e.id], { categories: { projekt: "Neubau" } });
        expect(r.items[0]!.action).toBe("categories");
        expect(await count(strict)).toBe(n);
        expect(await ledger.getEntry(strict, e.id)).toEqual(e);
        expect((await ledger.categories(strict, [e.id])).get(e.id)).toEqual({ projekt: "Neubau" });
      });

      it("all or nothing: one booking that can't be changed stops the whole batch", async () => {
        const ok = await ledger.post(strict, entry("2026-07-06"));
        const reversed = await ledger.post(strict, entry("2026-07-07"));
        await ledger.reverse(strict, reversed.id, { date: "2026-07-07" });
        const n = await count(strict);
        const preview = await ledger.previewBatch(strict, [ok.id, reversed.id], { text: "X" });
        expect(preview.ok).toBe(false);
        expect(preview.items[1]!.issues[0]!.message).toMatch(/reversed/);
        await expect(ledger.applyBatch(strict, [ok.id, reversed.id], { text: "X" })).rejects.toThrow(LedgerError);
        expect(await count(strict)).toBe(n);
        await expect(ledger.applyBatch(strict, [ok.id], { replaceAccounts: [{ from: bank, to: "nope" }] })).rejects.toThrow(LedgerError);
        expect(await count(strict)).toBe(n);
        expect((await ledger.verifyChain(strict)).ok).toBe(true);
      });

      it("relaxed: changed in place, number kept; undo restores it", async () => {
        const e = await ledger.post(relaxed, entry("2026-07-10"));
        const n = await count(relaxed);
        const r = await ledger.applyBatch(relaxed, [e.id], { date: "2026-07-11", replaceAccounts: [{ from: bank, to: kasse }] });
        expect(r.items[0]!.action).toBe("in_place");
        expect(await count(relaxed)).toBe(n);
        const changed = await ledger.getEntry(relaxed, e.id);
        expect(changed!.number).toBe(e.number);
        expect(changed!.date).toBe("2026-07-11");
        await ledger.undoBatch(relaxed, r.batchId!);
        const restored = await ledger.getEntry(relaxed, e.id);
        expect([restored!.date, lines(restored)]).toEqual([e.date, lines(e)]);
      });

      it("drafts are changed in place", async () => {
        const d = entry("2026-07-12");
        await ledger.saveDraft(strict, d);
        const r = await ledger.applyBatch(strict, [d.id], { text: "Entwurf geändert" });
        expect(r.items[0]!.action).toBe("in_place");
        expect((await ledger.listDrafts(strict)).find((x) => x.id === d.id)!.text).toBe("Entwurf geändert");
      });

      it("another tenant can't preview, apply or undo", async () => {
        const e = await ledger.post(strict, entry("2026-07-13"));
        const other = new LedgerService(db, otherTenant, catalog);
        await expect(other.previewBatch(strict, [e.id], { text: "X" })).rejects.toThrow(/not accessible/);
        await expect(other.applyBatch(strict, [e.id], { text: "X" })).rejects.toThrow(/not accessible/);
        await expect(other.listBatches(strict)).rejects.toThrow(/not accessible/);
      });
    });

    describe("company settings (A11)", () => {
      let co: string;
      const audits = async () =>
        (await db.all<{ n: number }>("SELECT count(*) AS n FROM audit_log WHERE company_id = ? AND action = 'update_config'", [co]))[0]!.n;
      beforeAll(async () => {
        co = await new TenantRepo(db, ctx).createCompany("Settings GmbH", { ...companyConfig("strict"), name: "Settings GmbH" });
        await ledger.installChart(co, chart, taxSets);
      });

      it("preview saves nothing; a save changes config and name, with one audit entry; no changes = no audit", async () => {
        const r0 = await ledger.rawConfig(co);
        expect(r0.locks.map((l) => l.path)).toEqual(["chart"]);
        const next = { ...r0.config, name: "Settings AG" };
        const pv = await ledger.updateConfig(co, next, { expectedVersion: r0.version, preview: true });
        expect(pv).toMatchObject({ ok: true, changes: [{ path: "name", before: "Settings GmbH", after: "Settings AG" }], version: r0.version });
        expect((await ledger.rawConfig(co)).config.name).toBe("Settings GmbH");
        const saved = await ledger.updateConfig(co, next, { expectedVersion: r0.version });
        expect(saved.version).toBe(r0.version + 1);
        expect((await new TenantRepo(db, ctx).getCompany(co))!.name).toBe("Settings AG");
        expect(Number(await audits())).toBe(1);
        const same = await ledger.updateConfig(co, next, { expectedVersion: saved.version });
        expect(same).toMatchObject({ ok: true, changes: [], version: saved.version });
        expect(Number(await audits())).toBe(1);
      });

      it("a stale version is refused (someone else saved in between)", async () => {
        const r = await ledger.rawConfig(co);
        await expect(ledger.updateConfig(co, r.config, { expectedVersion: r.version - 1 })).rejects.toThrow(/changed in the meantime/);
      });

      it("invalid configs and locked settings are refused with their path", async () => {
        const r = await ledger.rawConfig(co);
        const bad = await ledger.updateConfig(co, { ...r.config, gobd_mode: "lax" }, { expectedVersion: r.version });
        expect(bad.ok).toBe(false);
        expect(bad.issues.map((i) => i.path)).toEqual(["gobd_mode"]);
        const chart2 = await ledger.updateConfig(co, { ...r.config, chart: [...bundle.charts.keys()].find((k) => k !== "testframe") }, { expectedVersion: r.version });
        expect(chart2.issues.map((i) => i.path)).toEqual(["chart"]);
      });

      it("after posting: fiscal year and used VAT settings are locked, a later VAT setting can be added", async () => {
        await ledger.post(co, entry("2026-02-10"));
        const r = await ledger.rawConfig(co);
        expect(r.locks.map((l) => l.path)).toEqual(["chart", "fiscal_year", "vat"]);
        const fy = await ledger.updateConfig(co, { ...r.config, fiscal_year: { start: "07-01" } }, { expectedVersion: r.version });
        expect(fy.issues.map((i) => i.path)).toEqual(["fiscal_year"]);
        const vatOld = r.config.vat as Record<string, unknown>;
        const changedOld = await ledger.updateConfig(co, { ...r.config, vat: { ...vatOld, method: "ist" } }, { expectedVersion: r.version });
        expect(changedOld.issues.map((i) => i.path)).toEqual(["vat"]);
        const later = await ledger.updateConfig(co, { ...r.config, vat: [vatOld, { enabled: false, valid_from: "2027-01-01" }] }, { expectedVersion: r.version });
        expect(later.ok).toBe(true);
        expect((await ledger.config(co)).vat.map((v) => v.enabled)).toEqual([true, false]);
      });

      it("another tenant can neither read nor change the settings", async () => {
        const other = new LedgerService(db, otherTenant, catalog);
        await expect(other.rawConfig(co)).rejects.toThrow(/not accessible/);
        await expect(other.updateConfig(co, {}, { expectedVersion: 1 })).rejects.toThrow(/not accessible/);
      });
    });

    describe("tenant isolation", () => {
      it("another tenant can't read or post in this company", async () => {
        const other = new LedgerService(db, otherTenant, catalog);
        await expect(other.listEntries(strict)).rejects.toThrow(
          /not accessible/,
        );
        await expect(other.verifyChain(strict)).rejects.toThrow(
          /not accessible/,
        );
        await expect(other.post(strict, entry("2026-01-20"))).rejects.toThrow(
          /not accessible/,
        );
        await expect(ledger.listEntries(otherCompany)).rejects.toThrow(
          /not accessible/,
        );
      });
      it("a user limited to one company can't use another", async () => {
        const limited = new LedgerService(
          db,
          { ...ctx, companyIds: [relaxed] },
          catalog,
        );
        await expect(limited.post(strict, entry("2026-01-21"))).rejects.toThrow(
          /not accessible/,
        );
      });
    });

    describe("concurrency", () => {
      it("50 entries posted at the same moment get the numbers 1–50 without gaps, and the chain verifies", async () => {
        const company = await new TenantRepo(db, ctx).createCompany(
          "Busy GmbH",
          companyConfig("strict"),
        );
        await ledger.installChart(company, chart, taxSets);
        const posted = await Promise.all(
          Array.from({ length: 50 }, (_, i) =>
            ledger.post(company, entry("2026-08-01", `${i + 1},00`)),
          ),
        );
        expect(posted.map((p) => p.number).sort((a, b) => a - b)).toEqual(
          Array.from({ length: 50 }, (_, i) => i + 1),
        );
        expect(await ledger.verifyChain(company)).toEqual({
          ok: true,
          checked: 50,
        });
      });
    });

    describe("tampering", () => {
      it("a change made directly in the database (triggers switched off) is found by the chain check", async () => {
        const company = await new TenantRepo(db, ctx).createCompany(
          "Tamper GmbH",
          companyConfig("strict"),
        );
        await ledger.installChart(company, chart, taxSets);
        const entries: StoredEntry[] = [];
        for (let i = 1; i <= 3; i++)
          entries.push(
            await ledger.post(company, entry("2026-09-01", `${i}0,00`)),
          );
        await withoutTriggers(db, () =>
          db.run(
            "UPDATE journal_line SET amount = 9999 WHERE entry_id = ? AND line_no = 1",
            [entries[1]!.id],
          ),
        );
        expect(await ledger.verifyChain(company)).toEqual({
          ok: false,
          entryId: entries[1]!.id,
          number: 2,
          reason: "hash",
        });
      });
    });
  });
}

/** Only for the tampering test: what an attacker with database access could do. */
async function withoutTriggers(db: Db, fn: () => Promise<void>): Promise<void> {
  if (db.dialect === "pg") {
    await db.run("ALTER TABLE journal_line DISABLE TRIGGER journal_line_guard");
    try {
      await fn();
    } finally {
      await db.run(
        "ALTER TABLE journal_line ENABLE TRIGGER journal_line_guard",
      );
    }
    return;
  }
  const [t] = await db.all<{ sql: string }>(
    "SELECT sql FROM sqlite_master WHERE name = 'journal_line_guard_update'",
  );
  await db.run("DROP TRIGGER journal_line_guard_update");
  try {
    await fn();
  } finally {
    await (db as SqliteDb).exec(t!.sql);
  }
}
