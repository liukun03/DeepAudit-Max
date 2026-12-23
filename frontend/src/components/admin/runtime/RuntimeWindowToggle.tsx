import { useTranslation } from "react-i18next";
import type { RuntimeWindow } from "@/shared/api/adminRuntime";

interface RuntimeWindowToggleProps {
  value: RuntimeWindow;
  onChange: (value: RuntimeWindow) => void;
}

const options: ReadonlyArray<{ value: RuntimeWindow; labelKey: string }> = [
  { value: "24h", labelKey: "admin:runtime.range.24h" },
  { value: "7d", labelKey: "admin:runtime.range.7d" },
];

export function RuntimeWindowToggle({
  value,
  onChange,
}: RuntimeWindowToggleProps) {
  const { t } = useTranslation();

  return (
    <div
      role="group"
      aria-label={t("admin:runtime.range.label")}
      className="inline-flex shrink-0 items-center gap-0.5 rounded-sm border border-border bg-muted/60 p-0.5"
    >
      {options.map(option => {
        const active = value === option.value;
        return (
          <button
            key={option.value}
            type="button"
            aria-pressed={active}
            className={`min-w-14 whitespace-nowrap rounded-sm px-2.5 py-1 text-xs font-semibold transition-colors motion-reduce:transition-none focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring focus-visible:ring-offset-1 ${
              active
                ? "bg-primary text-primary-foreground shadow-sm"
                : "text-muted-foreground hover:bg-background hover:text-foreground"
            }`}
            onClick={() => onChange(option.value)}
          >
            {t(option.labelKey)}
          </button>
        );
      })}
    </div>
  );
}
