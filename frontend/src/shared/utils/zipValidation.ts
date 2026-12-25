import i18n from "@/i18n";

export function validateZipFile(file: File): { valid: boolean; error?: string } {
  if (!file.type.includes("zip") && !file.name.toLowerCase().endsWith(".zip")) {
    return { valid: false, error: i18n.t("projects:uploadAZipFile") };
  }

  const maxSize = 500 * 1024 * 1024;
  if (file.size > maxSize) {
    return { valid: false, error: i18n.t("projects:fileSizeMustBe500MbOrLess") };
  }

  return { valid: true };
}
