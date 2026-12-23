// @vitest-environment jsdom
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { cleanup, fireEvent, render, screen, waitFor } from "@testing-library/react";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { RouterProvider, createMemoryHistory, createRouter } from "@tanstack/react-router";
import { COMPANY_SETTINGS, type SettingField } from "@payday/core";
import i18n from "../src/i18n";
import { CompanyProvider } from "../src/company";
import { routeTree } from "../src/router";
import { ThemeContext } from "../src/theme/theme";

// Setup wizard (A1) against a mocked server: walks every step and checks what is sent.
const TENANT = "01890000-0000-7000-8000-000000000001";
const NEW_ID = "01890000-0000-7000-8000-000000000002";
const label = (path: string): string => {
  let fields: readonly SettingField[] = COMPANY_SETTINGS;
  let f: SettingField | undefined;
  for (const k of path.split(".")) {
    f = fields.find((x) => x.key === k)!;
    fields = f.type.kind === "group" ? f.type.fields : [];
  }
  return f!.label.en;
};

describe("setup wizard", () => {
  let posted: unknown;
  let companies: { id: string; name: string }[];

  beforeEach(async () => {
    await i18n.changeLanguage("en");
    localStorage.clear();
    posted = undefined;
    companies = [];
    window.matchMedia = ((q: string) => ({ matches: false, media: q, addEventListener() {}, removeEventListener() {} })) as never;
    vi.stubGlobal("fetch", async (url: string, init?: RequestInit) => {
      const json = (body: unknown, status = 200) => new Response(JSON.stringify(body), { status });
      if (url === "/api/session") return json({ tenantId: TENANT, mode: "local" });
      if (url === "/api/catalog")
        return json({
          legalForms: [{ id: "gmbh", name: "GmbH" }],
          sizeClasses: [{ id: "kleinst", name: "kleinst" }, { id: "klein", name: "klein" }],
          charts: [{ id: "testframe", name: "Testrahmen" }],
          taxSets: [{ id: "de-ust", name: "de-ust" }],
        });
      if (url === "/api/companies" && init?.method === "POST") {
        expect((init.headers as Record<string, string>)["x-payday-tenant"]).toBe(TENANT);
        posted = JSON.parse(String(init.body));
        companies = [{ id: NEW_ID, name: "Neue GmbH" }];
        return json({ id: NEW_ID, name: "Neue GmbH" }, 201);
      }
      if (url === "/api/companies") return json(companies);
      if (url === "/api/version") return json({ version: "t" });
      return json({ error: "not found" }, 404);
    });
  });
  afterEach(() => {
    cleanup();
    vi.unstubAllGlobals();
  });

  function renderAt(path: string) {
    const router = createRouter({ routeTree, history: createMemoryHistory({ initialEntries: [path] }) });
    render(
      <QueryClientProvider client={new QueryClient({ defaultOptions: { queries: { retry: false } } })}>
        <ThemeContext.Provider value={[{ palette: "warm", mode: "light" }, () => {}]}>
          <CompanyProvider>
            <RouterProvider router={router} />
          </CompanyProvider>
        </ThemeContext.Provider>
      </QueryClientProvider>,
    );
    return router;
  }

  const next = () => fireEvent.click(screen.getByTestId("setup-next"));
  const set = async (path: string, value: string) =>
    fireEvent.change(await screen.findByLabelText(new RegExp(`^${label(path)}`)), { target: { value } });

  it("refuses to continue while required fields are missing and shows the problem", async () => {
    renderAt("/setup");
    await screen.findByLabelText(new RegExp(`^${label("name")}`));
    next();
    expect((await screen.findAllByText(/required text/)).length).toBeGreaterThan(0);
    expect(screen.getByRole("listitem", { current: "step" }).textContent).toContain("Company");
  });

  it("walks through all steps, sends a valid config and selects the new company", async () => {
    const router = renderAt("/setup");
    await set("name", "Neue GmbH");
    await set("legal_form", "gmbh");
    next();
    await set("chart", "testframe");
    next();
    // fiscal year: defaults (calendar year)
    await screen.findByLabelText(new RegExp(`^${label("fiscal_year.start")}`));
    next();
    fireEvent.click(await screen.findByLabelText(label("vat.enabled")));
    await set("vat.method", "soll");
    await set("vat.filing_period", "monthly");
    expect((screen.getByLabelText(new RegExp(`^${label("vat.valid_from")}`)) as HTMLInputElement).value).toMatch(/^\d{4}-01-01$/);
    next();
    const review = await screen.findByTestId("setup-review");
    expect(review.textContent).toContain("Neue GmbH");
    expect(review.textContent).toContain("Testrahmen");
    fireEvent.click(screen.getByTestId("setup-create"));
    await waitFor(() => expect(router.state.location.pathname).toBe("/"));
    expect(posted).toMatchObject({
      config: {
        name: "Neue GmbH",
        legal_form: "gmbh",
        chart: "testframe",
        gobd_mode: "strict",
        fiscal_year: { start: "01-01" },
        vat: { enabled: true, method: "soll", filing_period: "monthly", tax_codes: "de-ust" },
      },
    });
    await waitFor(() => expect(localStorage.getItem("payday.company")).toBe(NEW_ID));
  });
});
