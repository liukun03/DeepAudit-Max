import { useEffect, useState } from "react";
import { useTranslation } from "react-i18next";
import { ChevronLeft, ChevronRight } from "lucide-react";

import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";

export const TABLE_PAGE_SIZE_OPTIONS = [10, 20, 50] as const;

interface TablePaginationProps {
  page: number;
  pageSize: number;
  total: number;
  onPageChange: (page: number) => void;
  onPageSizeChange: (pageSize: number) => void;
}

export default function TablePagination({
  page,
  pageSize,
  total,
  onPageChange,
  onPageSizeChange,
}: TablePaginationProps) {
  const { t: translate } = useTranslation();
  const totalPages = Math.max(1, Math.ceil(total / pageSize));
  const currentPage = Math.min(Math.max(1, page), totalPages);
  const [pageInput, setPageInput] = useState(String(currentPage));

  useEffect(() => {
    setPageInput(String(currentPage));
  }, [currentPage]);

  if (total === 0) return null;

  const jumpToPage = () => {
    const requestedPage = Number.parseInt(pageInput, 10);
    const targetPage = Number.isFinite(requestedPage)
      ? Math.min(Math.max(requestedPage, 1), totalPages)
      : currentPage;
    setPageInput(String(targetPage));
    if (targetPage !== currentPage) onPageChange(targetPage);
  };

  return (
    <nav
      aria-label={translate("common:uiPagination")}
      className="cyber-card flex flex-wrap items-center justify-between gap-3 px-3 py-2.5 text-xs"
    >
      <div className="flex flex-wrap items-center gap-3">
        <label className="flex items-center gap-2 text-muted-foreground">
          <span>{translate("common:pageSize")}</span>
          <select
            aria-label={translate("common:pageSize")}
            value={pageSize}
            onChange={event => onPageSizeChange(Number(event.target.value))}
            className="cyber-input !h-8 min-w-20 cursor-pointer !py-0 !pl-2 !pr-7 text-xs font-bold !leading-6 tabular-nums"
          >
            {TABLE_PAGE_SIZE_OPTIONS.map(size => (
              <option key={size} value={size}>{size}</option>
            ))}
          </select>
        </label>
        <span className="tabular-nums text-muted-foreground">
          {translate("common:totalItems", { total })}
        </span>
      </div>

      <div className="flex items-center gap-2">
        <Button
          type="button"
          variant="outline"
          size="sm"
          aria-label={translate("common:uiPrevious")}
          title={translate("common:uiPrevious")}
          className="cyber-btn-outline h-8 w-8 p-0"
          disabled={currentPage <= 1}
          onClick={() => onPageChange(currentPage - 1)}
        >
          <ChevronLeft className="h-4 w-4" aria-hidden="true" />
        </Button>
        <div className="flex items-center gap-1.5 text-muted-foreground">
          <label htmlFor="table-page-number">{translate("common:pageNumber")}</label>
          <Input
            id="table-page-number"
            aria-label={translate("common:pageNumber")}
            inputMode="numeric"
            pattern="[0-9]*"
            value={pageInput}
            onChange={event => setPageInput(event.target.value.replace(/\D/g, ""))}
            onBlur={jumpToPage}
            onKeyDown={event => {
              if (event.key === "Enter") {
                event.preventDefault();
                jumpToPage();
              } else if (event.key === "Escape") {
                setPageInput(String(currentPage));
                event.currentTarget.blur();
              }
            }}
            className="cyber-input !h-8 w-12 !px-2 !py-0 text-center text-xs font-bold !leading-6 tabular-nums"
          />
          <span className="whitespace-nowrap tabular-nums">
            {translate("common:pageOfTotal", { totalPages })}
          </span>
        </div>
        <Button
          type="button"
          variant="outline"
          size="sm"
          aria-label={translate("common:uiNext")}
          title={translate("common:uiNext")}
          className="cyber-btn-outline h-8 w-8 p-0"
          disabled={currentPage >= totalPages}
          onClick={() => onPageChange(currentPage + 1)}
        >
          <ChevronRight className="h-4 w-4" aria-hidden="true" />
        </Button>
      </div>

      <span className="sr-only" aria-live="polite">
        {translate("common:pageStatus", { page: currentPage, totalPages })}
      </span>
    </nav>
  );
}
