// Handoff types — M4-03.
// Export report, metadata, diagnostics, unresolved findings. Local download only.
import type { QualityOptions } from "@layouthero/quality";
import type { Id } from "@layouthero/core";
import type { ExportResult } from "@layouthero/export";
import type { QualityReport } from "@layouthero/quality";

export type HandoffStatus = "complete" | "partial" | "blocked";

export interface ExportMetadata {
  documentId: Id;
  revision: number;
  format: string;
  generatedAt: string;
  sourceRevision: number;
  sourceDocumentId: Id;
}

export interface HandoffFinding {
  ruleId: string;
  severity: "error" | "warning" | "info";
  nodeId?: Id;
  message: string;
  source: "quality" | "export";
  suggestion?: string;
  revision: number;
}

export interface UnresolvedFinding {
  ruleId: string;
  severity: "error" | "warning";
  nodeId?: Id;
  message: string;
  reason: string; // why it remains unresolved
  exception?: string; // documented exception reason
}

export interface HandoffReport {
  status: HandoffStatus;
  metadata: ExportMetadata;
  exportResult: ExportResult;
  qualityReport: QualityReport;
  findings: HandoffFinding[];
  unresolved: UnresolvedFinding[];
  canDownload: boolean; // local-only artifact, no remote push
  generatedAt: string;
}

export interface HandoffOptions {
  includeQuality?: boolean;
  includeExport?: boolean;
  includeUnresolved?: boolean;
  failOnErrors?: boolean;
  /** Audit inputs (known assets, engine layout), the same ones the Review view passes. */
  qualityOptions?: QualityOptions;
}

export const DEFAULT_HANDOFF_OPTIONS: Required<Omit<HandoffOptions, "qualityOptions">> = {
  includeQuality: true,
  includeExport: true,
  includeUnresolved: true,
  failOnErrors: true,
};
