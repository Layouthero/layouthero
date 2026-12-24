// GO11 — the support form's content. The app has no intake address, so the form only produces a
// file; who receives it and when anyone answers is not decided and is not claimed anywhere.
import { privateProjectWarning, type SupportCategory } from "@layouthero/provider";
import { keptCrashReports, redactTyped, sensitiveNames, type CrashReportFile } from "./crashDiagnostics";

export const SUPPORT_CATEGORIES: readonly SupportCategory[] = ["crash", "file_loss", "suggestion", "security_private"];
export const SECURITY_POLICY_URL = "https://github.com/layouthero/layouthero/security/policy";

export interface SupportFile {
  format: "layouthero-support-form";
  formatVersion: 1;
  sent: false;
  createdAt: string;
  category: SupportCategory;
  description: string;
  crashReport?: CrashReportFile;
}

/** True when the description looks like it holds a private project or a copy of one. */
export function mentionsPrivateProject(description: string): boolean {
  // The security category is the one place where the library does not look; the form still should.
  return privateProjectWarning(description, "suggestion") !== null;
}

export async function buildSupportFile(category: SupportCategory, description: string): Promise<{ text: string; fileName: string }> {
  const { names, complete } = await sensitiveNames();
  const report = category === "crash" ? keptCrashReports().at(-1) : undefined;
  const createdAt = new Date().toISOString();
  const file: SupportFile = {
    format: "layouthero-support-form",
    formatVersion: 1,
    sent: false,
    createdAt,
    category,
    description: complete ? redactTyped(description.trim(), names) : "[OMITTED]",
    ...(report ? { crashReport: report } : {}),
  };
  return { text: `${JSON.stringify(file, null, 2)}\n`, fileName: `layouthero-support-${createdAt.slice(0, 10)}.json` };
}
