import i18n from "@/i18n";
import type { InstantAnalysis } from "@/shared/types";
import { apiClient } from "@/shared/api/serverClient";
import { SUPPORTED_LANGUAGES } from '@/shared/constants';

export class CodeAnalysisEngine {
  static getSupportedLanguages(): string[] {
    return [...SUPPORTED_LANGUAGES];
  }

  static async createAnalysis(
    code: string,
    language: string,
    promptTemplateId?: string,
    llmConfigId?: string,
  ): Promise<InstantAnalysis> {
    try {
      const response = await apiClient.post<InstantAnalysis>('/scan/instant', {
        code,
        language,
        prompt_template_id: promptTemplateId || undefined,
        llm_config_id: llmConfigId || undefined,
      });
      return response.data;
    } catch (error: any) {
      console.error('Analysis failed:', error);
      throw new Error(error.response?.data?.detail || i18n.t("common:uiAnalysisFailed"));
    }
  }
}
