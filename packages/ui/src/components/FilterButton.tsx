import { useTranslation } from "react-i18next";
import { CloseIcon, FilterIcon, IconButton } from "./IconButton";

/**
 * Filter icon next to search and period (journal, Kontoblatt, SuSa): opens the detailed
 * filters below the header; the badge counts the set filters, × resets them.
 */
export function FilterButton({ open, onToggle, count, onReset }: { open: boolean; onToggle: () => void; count: number; onReset: () => void }) {
  const { t } = useTranslation();
  return (
    <>
      <IconButton testId="filter-more" label={t("journal.filter.more")} icon={<FilterIcon />} pressed={open} onClick={onToggle} badge={count} />
      {count > 0 && <IconButton testId="filter-reset" label={t("journal.filter.reset")} icon={<CloseIcon />} onClick={onReset} />}
    </>
  );
}
