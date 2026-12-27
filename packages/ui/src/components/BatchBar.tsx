import { useTranslation } from "react-i18next";
import { Button } from "./ui";

/**
 * Above a booking list once two or more bookings are ticked: how many, "Stapel bearbeiten" and
 * "Auswahl aufheben" (C15). Hidden for a single selection.
 */
export function BatchBar(p: { count: number; open: boolean; onOpen: () => void; onClear: () => void }) {
  const { t } = useTranslation();
  if (p.count < 2) return null;
  return (
    <div data-testid="batch-bar" className="mb-2 flex items-center gap-3 rounded-sm border border-accent bg-accent-soft px-3 py-1.5 text-sm">
      <span>{t("batch.selected", { count: p.count })}</span>
      <Button data-testid="batch-open" variant={p.open ? "secondary" : "primary"} onClick={p.onOpen}>
        {t("batch.edit")}
      </Button>
      <Button data-testid="batch-clear" onClick={p.onClear}>
        {t("batch.clear")}
      </Button>
    </div>
  );
}
