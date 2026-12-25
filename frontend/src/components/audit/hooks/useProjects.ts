import i18n from "@/i18n";
import { useCallback, useState } from "react";
import type { Project } from "@/shared/types";
import { api } from "@/shared/config/database";
import { toast } from "sonner";

export function useProjects() {
  const [projects, setProjects] = useState<Project[]>([]);
  const [loading, setLoading] = useState(false);

  const loadProjects = useCallback(async () => {
    try {
      setLoading(true);
      const data = await (api.getAllProjects?.() ?? api.getProjects());
      setProjects(data.filter((project) => project.is_active));
    } catch (error) {
      console.error("Failed to load projects:", error);
      toast.error(i18n.t("common:couldNotLoadProjects"));
    } finally {
      setLoading(false);
    }
  }, []);

  return { projects, loading, loadProjects };
}
