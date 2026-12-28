import i18n from "@/i18n";
import type { CodeAnalysisResult } from "@/shared/types";
import { api } from "@/shared/config/database";
import { buildReportFilename } from "@/shared/utils/reportFilename";

// 导出即时分析报告 PDF（后端生成，基于数据库记录）
export async function exportInstantToPDF(analysisId: string, language: string) {
    try {
        const blob = await api.exportInstantReportPDF(analysisId);
        downloadBlob(
            blob,
            buildReportFilename({
                subject: `instant-analysis-${language}`,
                locale: i18n.resolvedLanguage === "en" ? "en-US" : "zh-CN",
                extension: "pdf",
            }),
        );
    } catch (error) {
        console.error('Failed to export instant PDF:', error);
        throw new Error(i18n.t("audit:couldNotExportPdfTryAgainLater"));
    }
}

// 导出即时分析 JSON
export function exportInstantToJSON(
    analysisResult: CodeAnalysisResult,
    language: string,
    analysisTime: number
) {
    const report = {
        metadata: {
            exportDate: new Date().toISOString(),
            version: "1.0.0",
            format: "JSON",
            type: "instant-analysis"
        },
        analysis: {
            language,
            analysisTime,
            qualityScore: analysisResult.quality_score,
            issuesCount: analysisResult.issues.length
        },
        issues: analysisResult.issues.map(issue => ({
            title: issue.title,
            description: issue.description,
            severity: issue.severity,
            type: issue.type,
            line: issue.line,
            column: issue.column,
            codeSnippet: issue.code_snippet,
            suggestion: issue.suggestion,
            aiExplanation: issue.ai_explanation,
            xai: issue.xai
        })),
        summary: analysisResult.summary,
        metrics: analysisResult.metrics
    };

    const blob = new Blob([JSON.stringify(report, null, 2)], { type: "application/json" });
    const filename = buildReportFilename({
        subject: `instant-analysis-${language}`,
        locale: i18n.resolvedLanguage === "en" ? "en-US" : "zh-CN",
        extension: "json",
    });
    downloadBlob(blob, filename);
}

// 通用下载函数
function downloadBlob(blob: Blob, filename: string) {
    const url = URL.createObjectURL(blob);
    const link = document.createElement("a");
    link.href = url;
    link.download = filename;
    document.body.appendChild(link);
    link.click();
    document.body.removeChild(link);
    URL.revokeObjectURL(url);
}
