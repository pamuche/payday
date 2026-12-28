import { Outlet, createRootRoute, createRoute, createRouter } from "@tanstack/react-router";
import { Layout } from "./Layout";
import { DashboardPage } from "./pages/Dashboard";
import { JournalPage } from "./pages/Journal";
import { AccountLedgerPage } from "./pages/AccountLedger";
import { TrialBalancePage } from "./pages/TrialBalance";
import { SettingsPage } from "./pages/Settings";
import { BankPage } from "./pages/Bank";
import { DocumentsPage } from "./pages/Documents";
import { BookPage } from "./pages/Book";
import { OldCompanySettingsPage } from "./pages/CompanySettings";
import { ChartPage } from "./pages/Chart";
import { TaxCodesPage } from "./pages/TaxCodes";
import { PartnersPage } from "./pages/Partners";
import { SetupPage } from "./pages/Setup";

const root = createRootRoute({
  component: () => (
    <Layout>
      <Outlet />
    </Layout>
  ),
});

const str = (v: unknown) => (typeof v === "string" && v ? v : undefined);
const dateStr = (v: unknown) => (typeof v === "string" && /^\d{4}-\d{2}-\d{2}$/.test(v) ? v : undefined);
type ReportSearch = { account?: string | undefined; from?: string | undefined; to?: string | undefined };
const reportSearch = (s: Record<string, unknown>): ReportSearch => ({ account: str(s.account), from: dateStr(s.from), to: dateStr(s.to) });

const routes = [
  createRoute({ getParentRoute: () => root, path: "/", component: DashboardPage }),
  createRoute({ getParentRoute: () => root, path: "/book", component: BookPage }),
  createRoute({ getParentRoute: () => root, path: "/bank", component: BankPage }),
  createRoute({ getParentRoute: () => root, path: "/documents", component: DocumentsPage }),
  createRoute({ getParentRoute: () => root, path: "/journal", component: JournalPage }),
  createRoute({ getParentRoute: () => root, path: "/accounts", component: AccountLedgerPage, validateSearch: reportSearch }),
  createRoute({ getParentRoute: () => root, path: "/trial-balance", component: TrialBalancePage, validateSearch: reportSearch }),
  createRoute({ getParentRoute: () => root, path: "/settings", component: SettingsPage, validateSearch: (s: Record<string, unknown>): { section?: string | undefined } => ({ section: str(s.section) }) }),
  createRoute({ getParentRoute: () => root, path: "/setup", component: SetupPage }),
  createRoute({ getParentRoute: () => root, path: "/chart", component: ChartPage }),
  createRoute({ getParentRoute: () => root, path: "/partners", component: PartnersPage }),
  createRoute({ getParentRoute: () => root, path: "/tax-codes", component: TaxCodesPage }),
  createRoute({
    getParentRoute: () => root,
    path: "/company-settings",
    component: OldCompanySettingsPage,
    validateSearch: (s: Record<string, unknown>) => ({ id: typeof s.id === "string" ? s.id : "" }),
  }),
];

export const routeTree = root.addChildren(routes);
// Search parameters are plain strings (account numbers, dates): keep the URL readable,
// e.g. /accounts?account=590&from=2026-02-01, instead of JSON-quoted values.
export const router = createRouter({
  routeTree,
  parseSearch: (s) => Object.fromEntries(new URLSearchParams(s)),
  stringifySearch: (o) => {
    const p = new URLSearchParams(Object.entries(o).filter((kv): kv is [string, string] => typeof kv[1] === "string" && kv[1] !== ""));
    return p.size ? `?${p}` : "";
  },
});

declare module "@tanstack/react-router" {
  interface Register {
    router: typeof router;
  }
}
