import { useState } from "react";
import { useTranslation } from "react-i18next";
import { Check, ChevronDown, CircleHelp, Minus } from "lucide-react";

import {
  Collapsible,
  CollapsibleContent,
  CollapsibleTrigger,
} from "@/components/ui/collapsible";
import { PROJECT_ROLES } from "@/shared/constants";
import type { MemberRole } from "@/shared/types";
import { projectRoleLabels } from "@/shared/utils/permissions";

const ROLE_COLUMNS: MemberRole[] = [
  PROJECT_ROLES.ADMIN,
  PROJECT_ROLES.MEMBER,
  PROJECT_ROLES.VIEWER,
];

const PERMISSION_ROWS: Array<{
  label: string;
  roles: Record<MemberRole, boolean>;
}> = [
  {
    label: "projects:rolePermissionView",
    roles: { admin: true, member: true, viewer: true },
  },
  {
    label: "projects:rolePermissionScan",
    roles: { admin: true, member: true, viewer: false },
  },
  {
    label: "projects:rolePermissionTriage",
    roles: { admin: true, member: true, viewer: false },
  },
  {
    label: "projects:rolePermissionManageSource",
    roles: { admin: true, member: false, viewer: false },
  },
  {
    label: "projects:rolePermissionManageTasks",
    roles: { admin: true, member: false, viewer: false },
  },
  {
    label: "projects:rolePermissionEdit",
    roles: { admin: true, member: false, viewer: false },
  },
  {
    label: "projects:rolePermissionManageMembers",
    roles: { admin: true, member: false, viewer: false },
  },
];

export function ProjectRoleGuide() {
  const { t } = useTranslation();
  const [open, setOpen] = useState(false);

  return (
    <Collapsible open={open} onOpenChange={setOpen}>
      <CollapsibleTrigger asChild>
        <button
          type="button"
          className="group flex w-full items-center justify-between gap-3 rounded-sm border border-border bg-muted/30 px-3 py-2 text-left text-sm text-muted-foreground hover:bg-muted/60 hover:text-foreground focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-primary/50 motion-safe:transition-colors"
        >
          <span className="flex items-center gap-2 font-medium">
            <CircleHelp className="size-4 shrink-0" aria-hidden="true" />
            {t("projects:roleGuideTitle")}
          </span>
          <span className="flex shrink-0 items-center gap-1.5 text-xs">
            {t(open ? "projects:roleGuideCollapse" : "projects:roleGuideExpand")}
            <ChevronDown
              className={`size-4 motion-safe:transition-transform ${open ? "rotate-180" : ""}`}
              aria-hidden="true"
            />
          </span>
        </button>
      </CollapsibleTrigger>
      <CollapsibleContent className="mt-2">
        <div className="overflow-hidden rounded-sm border border-border bg-background">
          <table className="w-full table-fixed border-collapse text-sm">
            <colgroup>
              <col className="w-[36%]" />
              <col />
              <col />
              <col />
            </colgroup>
            <thead className="bg-muted/45">
              <tr>
                <th
                  scope="col"
                  className="px-3 py-2 text-left font-mono text-xs font-semibold uppercase tracking-wide text-muted-foreground"
                >
                  {t("projects:roleGuidePermission")}
                </th>
                {ROLE_COLUMNS.map((role) => (
                  <th
                    key={role}
                    scope="col"
                    className="border-l border-border px-3 py-2 text-center font-sans text-xs font-semibold text-foreground"
                  >
                    {t(projectRoleLabels[role])}
                  </th>
                ))}
              </tr>
            </thead>
            <tbody className="divide-y divide-border">
              {PERMISSION_ROWS.map((row) => (
                <tr key={row.label}>
                  <th
                    scope="row"
                    className="px-3 py-2 text-left font-sans font-normal text-foreground"
                  >
                    {t(row.label)}
                  </th>
                  {ROLE_COLUMNS.map((role) => {
                    const allowed = row.roles[role];
                    return (
                      <td
                        key={role}
                        className="border-l border-border px-3 py-2 text-center"
                        data-allowed={allowed}
                      >
                        <span className="inline-flex items-center justify-center">
                          {allowed ? (
                            <Check
                              className="size-4 text-emerald-600 dark:text-emerald-400"
                              aria-hidden="true"
                            />
                          ) : (
                            <Minus
                              className="size-4 text-muted-foreground/60"
                              aria-hidden="true"
                            />
                          )}
                          <span className="sr-only">
                            {t(
                              allowed
                                ? "projects:roleGuideAllowed"
                                : "projects:roleGuideNotAllowed",
                            )}
                          </span>
                        </span>
                      </td>
                    );
                  })}
                </tr>
              ))}
            </tbody>
          </table>
          <p className="border-t border-border bg-muted/20 px-3 py-2 text-xs text-muted-foreground">
            {t("projects:roleGuideDeleteNote")}
          </p>
        </div>
      </CollapsibleContent>
    </Collapsible>
  );
}
