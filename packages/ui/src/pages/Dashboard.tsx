import { useQuery } from "@tanstack/react-query";
import { Link } from "@tanstack/react-router";
import { useTranslation } from "react-i18next";
import { useCompany } from "../company";
import { Notice, PageHeader, Panel } from "../components/ui";

function ServerStatus() {
  const { t } = useTranslation();
  const q = useQuery({
    queryKey: ["version"],
    queryFn: async () => {
      const r = await fetch("/api/version");
      if (!r.ok) throw new Error(String(r.status));
      return (await r.json()) as { version: string };
    },
  });
  const text = q.isPending ? t("status.loading") : q.isError ? t("status.offline") : t("status.connected", { version: q.data.version });
  return (
    <p data-testid="server-status" className="text-sm text-muted">
      {t("status.server")}: {text}
    </p>
  );
}

export function DashboardPage() {
  const { t } = useTranslation();
  const { current, loading } = useCompany();
  return (
    <>
      <PageHeader title={t("nav.dashboard")} subtitle={current?.name} />
      <div className="flex max-w-4xl flex-col gap-4">
        {!loading && !current && (
          <Notice>
            {t("company.noneYet")} <Link to="/setup">{t("company.new")}</Link>
          </Notice>
        )}
        <Panel>
          <p className="mb-1 font-medium">{t("dashboard.welcome")}</p>
          <p className="mb-4 text-muted">{t("dashboard.empty")}</p>
          <ServerStatus />
        </Panel>
      </div>
    </>
  );
}

/** Screens that the next M2 steps fill in. */
export function ComingSoon({ title }: { title: string }) {
  const { t } = useTranslation();
  return (
    <>
      <PageHeader title={title} />
      <Notice>{t("common.comingSoon")}</Notice>
    </>
  );
}
