import { Users } from "lucide-react";
import { useTranslation } from "react-i18next";
import { UserManagement } from "@/components/admin/UserManagement";

export default function AdminDashboard() {
  const { t } = useTranslation();
  return (
    <div className="space-y-6 p-6 cyber-bg-elevated min-h-screen font-mono relative">
      <div className="absolute inset-0 cyber-grid-subtle pointer-events-none" />
      <div className="relative z-10 space-y-6">
        <div className="flex items-center gap-2 border-b border-border pb-4 max-md:pl-12">
          <Users className="size-5 text-primary" aria-hidden="true" />
          <h1 className="min-w-0 text-xl font-bold uppercase tracking-wider sm:text-2xl">
            {t("common:userManagement")}
          </h1>
        </div>
        <UserManagement />
      </div>
    </div>
  );
}
