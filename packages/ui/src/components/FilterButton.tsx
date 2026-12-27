import { useTranslation } from "react-i18next";
import { Button } from "./ui";

/**
 * "Filter" next to search and period (journal, Kontoblatt, SuSa): opens the detailed filters
 * below the header; shows how many are set and offers to reset them.
 */
export function FilterButton({ open, onToggle, count, onReset }: { open: boolean; onToggle: () => void; count: number; onReset: () => void }) {
  const { t } = useTranslation();
  return (
    <>
      <Button type="button" data-testid="filter-more" aria-expanded={open} onClick={onToggle}>
        {t("journal.filter.more")}
        {count > 0 && <span className="ml-1 rounded-full bg-accent px-1.5 text-xs text-on-accent">{count}</span>}
      </Button>
      {count > 0 && (
        <Button type="button" variant="ghost" data-testid="filter-reset" onClick={onReset}>
          {t("journal.filter.reset")}
        </Button>
      )}
    </>
  );
}
