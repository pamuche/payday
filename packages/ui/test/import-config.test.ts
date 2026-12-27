import { describe, expect, it } from "vitest";
import { applyInspection, configIdOf, emptyForm, missingFields, toConfig, toForm } from "../src/bank/importConfig";

const file = {
  id: "bank-x", name: "Bank X", bank_account: "gls",
  csv: [{ id: "bank-x", source: "PayDay", verified: true, delimiter: ",", date_format: "DD/MM/YYYY", amount_format: "en", period_label: "Zeitraum",
    columns: { booking_date: "Tag", purpose: ["Text", "Zweck"], amount: "Betrag", sign: "S/H", status: "Status" }, outgoing: ["S", "Soll"], pending: ["offen"] }],
};
const look = { delimiter: ";" as const, rows: [["Export"], ["Tag", "Zweck", "Soll", "Haben"]], headerRow: 1, dateFormat: "DD.MM.YY", amountFormat: "de-DE", columns: { booking_date: "Tag", debit: "Soll" } };

describe("import configuration form", () => {
  it("file → form → file changes nothing", () => expect(toConfig(toForm(file))).toEqual(file));
  it("columns of another amount mode are not written", () => {
    const c = toConfig({ ...toForm(file), amountMode: "signed" }).csv as { columns: object; outgoing?: unknown }[];
    expect(c[0]!.columns).not.toHaveProperty("sign");
    expect(c[0]).not.toHaveProperty("outgoing");
  });
  it("says what is missing", () => {
    expect(missingFields(emptyForm())).toEqual(["booking_date", "purpose", "amount"]);
    expect(missingFields({ ...toForm(file), outgoing: " " })).toEqual(["outgoing"]);
  });
  it("a sample fills an empty form; chosen columns that the file has are kept", () => {
    expect(applyInspection(emptyForm(), look)).toMatchObject({ dateFormat: "DD.MM.YY", amountMode: "split", columns: { booking_date: ["Tag"], debit: ["Soll"] } });
    expect(applyInspection(toForm(file), look)).toMatchObject({ amountMode: "marked", columns: { booking_date: ["Tag"], purpose: ["Text", "Zweck"] } });
  });
  it("id from the name", () => expect([configIdOf("Sparkasse Köln/Bonn "), configIdOf("Crédit"), configIdOf("??")]).toEqual(["sparkasse-koeln-bonn", "credit", "import"]));
});
