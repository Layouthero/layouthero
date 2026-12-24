// Release artifact secret scanner — SE12 (M5-03).
// Scans release artifact contents for credentials before publication.
// Reuses the credential-leak patterns from ./endpoint for token detection and
// adds release-specific patterns (PEM private keys, cloud access keys,
// secret-like assignments). Findings block the release gate.

import { isCredentialLeak } from "./endpoint";

export interface SecretFinding {
  path: string;
  line: number;
  rule: string;
  /** Matched text is never stored in full — only a masked preview. */
  preview: string;
}

export interface ReleaseScanResult {
  ok: boolean;
  scannedFiles: number;
  findings: SecretFinding[];
}

const RELEASE_PATTERNS: Array<{ rule: string; pattern: RegExp }> = [
  { rule: "pem-private-key", pattern: /-----BEGIN (?:RSA |EC |OPENSSH |DSA )?PRIVATE KEY-----/g },
  { rule: "aws-access-key", pattern: /\b(?:AKIA|ASIA)[0-9A-Z]{16}\b/g },
  { rule: "github-token", pattern: /\bgh[pousr]_[A-Za-z0-9]{20,}\b/g },
  { rule: "slack-token", pattern: /\bxox[baprs]-[A-Za-z0-9-]{10,}\b/g },
  {
    rule: "secret-assignment",
    pattern:
      /\b(?:api[_-]?key|secret[_-]?key|client[_-]?secret|access[_-]?token|private[_-]?key|password)\s*[:=]\s*["']?[A-Za-z0-9_\-./+=]{16,}/gi,
  },
];

function maskPreview(match: string): string {
  if (match.length <= 8) return "[MASKED]";
  return `${match.slice(0, 4)}…[MASKED ${match.length} chars]`;
}

/** Scan one artifact's text content. Line numbers are 1-based. */
export function scanArtifact(path: string, content: string): SecretFinding[] {
  const findings: SecretFinding[] = [];
  const lines = content.split("\n");
  for (let i = 0; i < lines.length; i += 1) {
    const line = lines[i]!;
    for (const { rule, pattern } of RELEASE_PATTERNS) {
      pattern.lastIndex = 0;
      let match: RegExpExecArray | null;
      while ((match = pattern.exec(line)) !== null) {
        findings.push({ path, line: i + 1, rule, preview: maskPreview(match[0]) });
        if (match.index === pattern.lastIndex) pattern.lastIndex += 1;
      }
    }
    // Credential leak detection (shared patterns) on the full line — patterns
    // like "Bearer <token>" and "user:pass@host" span multiple tokens.
    if (isCredentialLeak(line)) {
      findings.push({ path, line: i + 1, rule: "credential-leak", preview: maskPreview(line.trim()) });
    }
  }
  return findings;
}

export function scanReleaseArtifacts(files: Array<{ path: string; content: string }>): ReleaseScanResult {
  const findings: SecretFinding[] = [];
  for (const file of files) {
    findings.push(...scanArtifact(file.path, file.content));
  }
  return { ok: findings.length === 0, scannedFiles: files.length, findings };
}
