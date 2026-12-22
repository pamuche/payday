import { Outlet, createRootRoute, createRoute, createRouter } from "@tanstack/react-router";
import { useTranslation } from "react-i18next";
import { Layout } from "./Layout";
import { ComingSoon, DashboardPage } from "./pages/Dashboard";
import { JournalPage } from "./pages/Journal";
import { SettingsPage } from "./pages/Settings";
import { BookPage } from "./pages/Book";
import { SetupPage } from "./pages/Setup";

const root = createRootRoute({
  component: () => (
    <Layout>
      <Outlet />
    </Layout>
  ),
});

const soon = (key: string) =>
  function Soon() {
    const { t } = useTranslation();
    return <ComingSoon title={t(`nav.${key}`)} />;
  };

const routes = [
  createRoute({ getParentRoute: () => root, path: "/", component: DashboardPage }),
  createRoute({ getParentRoute: () => root, path: "/book", component: BookPage }),
  createRoute({ getParentRoute: () => root, path: "/journal", component: JournalPage }),
  createRoute({ getParentRoute: () => root, path: "/accounts", component: soon("accounts") }),
  createRoute({ getParentRoute: () => root, path: "/trial-balance", component: soon("trialBalance") }),
  createRoute({ getParentRoute: () => root, path: "/settings", component: SettingsPage }),
  createRoute({ getParentRoute: () => root, path: "/setup", component: SetupPage }),
];

export const routeTree = root.addChildren(routes);
export const router = createRouter({ routeTree });

declare module "@tanstack/react-router" {
  interface Register {
    router: typeof router;
  }
}
