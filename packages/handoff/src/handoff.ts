// Handoff report generation — M4-03.
// Combines quality audit + export result into a single handoff artifact.
// Local download only — no remote push.
import { fileNamePart, type Document, type Id } from "@layouthero/core";
import { auditDocument, type QualityReport } from "@layouthero/quality";
import { exportHtml, type ExportOptions, type ExportResult } from "@layouthero/export";
import {
  type HandoffReport,
  type HandoffOptions,
  type HandoffFinding,
  type UnresolvedFinding,
  type ExportMetadata,
  type HandoffStatus,
  DEFAULT_HANDOFF_OPTIONS,
} from "./types";

function makeExportMetadata(
  document: Document,
  format: string,
  privateLayersLeftOut?: number
): ExportMetadata {
  return {
    documentId: document.manifest.document_id,
    revision: document.manifest.revision,
    format,
    generatedAt: new Date().toISOString(),
    sourceRevision: document.manifest.revision,
    sourceDocumentId: document.manifest.document_id,
    ...(privateLayersLeftOut !== undefined && privateLayersLeftOut > 0
      ? { private_layers_left_out: privateLayersLeftOut }
      : {}),
  };
}

function qualityFindingsFromReport(
  report: QualityReport
): HandoffFinding[] {
  return report.issues.map((issue): HandoffFinding => ({
    ruleId: issue.ruleId,
    severity: issue.severity,
    nodeId: issue.nodeId,
    message: issue.message,
    source: "quality",
    revision: report.revision,
  }));
}

function exportDiagnosticsToFindings(
  diagnostics: readonly { ruleId: string; severity: string; nodeId?: Id; message: string; suggestion?: string }[],
  revision: number
): HandoffFinding[] {
  return diagnostics.map((d): HandoffFinding => ({
    ruleId: d.ruleId,
    severity: d.severity as "error" | "warning" | "info",
    nodeId: d.nodeId,
    message: d.message,
    source: "export",
    suggestion: d.suggestion,
    revision,
  }));
}

function findUnresolved(
  findings: HandoffFinding[],
  options: Required<Omit<HandoffOptions, "qualityOptions" | "privateLayersLeftOut">>
): UnresolvedFinding[] {
  const unresolved: UnresolvedFinding[] = [];
  for (const f of findings) {
    if (f.severity === "error" || f.severity === "warning") {
      unresolved.push({
        ruleId: f.ruleId,
        severity: f.severity,
        nodeId: f.nodeId,
        message: f.message,
        reason: "No resolution applied in handoff artifact",
        exception: options.failOnErrors ? undefined : "Exception documented by reviewer",
      });
    }
  }
  return unresolved;
}

export function generateHandoffReport(
  document: Document,
  options: HandoffOptions = {}
): HandoffReport {
  const opts = { ...DEFAULT_HANDOFF_OPTIONS, ...options };
  const generatedAt = new Date().toISOString();

  // Quality audit
  let qualityReport: QualityReport;
  let qualityFindings: HandoffFinding[] = [];
  if (opts.includeQuality) {
    qualityReport = auditDocument(document, options.qualityOptions);
    qualityFindings = qualityFindingsFromReport(qualityReport);
  } else {
    qualityReport = {
      documentId: document.manifest.document_id,
      revision: document.manifest.revision,
      ruleVersion: "1.0.0",
      generatedAt,
      issues: [],
      passed: true,
    };
  }

  // Export
  let exportResult: ExportResult;
  let exportFindings: HandoffFinding[] = [];
  if (opts.includeExport) {
    const exportOpts: ExportOptions = {
      format: "html",
      width: 1440,
      includeTokens: true,
      includeComponents: true,
      prettyPrint: true,
    };
    exportResult = exportHtml(document, exportOpts);
    exportFindings = exportDiagnosticsToFindings(
      exportResult.diagnostics,
      document.manifest.revision
    );
  } else {
    exportResult = {
      format: "html",
      revision: document.manifest.revision,
      documentId: document.manifest.document_id,
      files: [],
      diagnostics: [],
      provenance: [],
      supported: true,
      generatedAt,
    };
  }

  const allFindings = [...qualityFindings, ...exportFindings];

  const unresolved = opts.includeUnresolved
    ? findUnresolved(allFindings, opts)
    : [];

  const hasErrors = allFindings.some((f) => f.severity === "error");
  const hasWarnings = allFindings.some((f) => f.severity === "warning");

  const status: HandoffStatus = hasErrors
    ? "blocked"
    : hasWarnings
      ? "partial"
      : "complete";

  const metadata: ExportMetadata = makeExportMetadata(
    document,
    exportResult.format,
    options.privateLayersLeftOut
  );

  return {
    status,
    metadata,
    exportResult,
    qualityReport,
    findings: allFindings,
    unresolved,
    canDownload: true, // local-only artifact
    generatedAt,
  };
}

export function serializeHandoff(report: HandoffReport): string {
  return JSON.stringify(report, null, 2);
}

/**
 * Byte-stable handoff report: every `generatedAt` is left out, so the same document always
 * serialises to the same bytes. Keys keep the insertion order the generator produces.
 * Timestamps belong in separate, unhashed metadata.
 */
export function serializeHandoffDeterministic(report: HandoffReport): string {
  return JSON.stringify(report, (key, value: unknown) => (key === "generatedAt" ? undefined : value), 2);
}

export function handoffFileName(documentId: Id, revision: number): string {
  return `handoff-${fileNamePart(documentId.value)}-rev${revision}.json`;
}
