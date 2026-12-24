// C5-02 — telemetry/billing line scanner (pure, exported for tests).
//
// TELEMETRY_PATTERNS flag code shapes that send or enable tracking. The bare
// word pattern `/\btelemetry\b/i` is kept as a catch-all, but a small set of
// DECLARATION_EXCLUSIONS silences it for exact, file-scoped lines that only
// declare or describe telemetry as absent / opt-in (data-flow register
// entries). An exclusion:
//   * applies to the bare-word pattern only: sendBeacon, analytics SDK names,
//     etc. are still reported on the same line;
//   * is scoped to one file and matches the whole trimmed line (anchored);
//   * carries a written reason.
// Never exclude a directory or package. New telemetry code elsewhere, or any
// other line in these files, is still flagged.

export const TELEMETRY_WORD = /\btelemetry\b/i;

export const TELEMETRY_PATTERNS = [
  /sendBeacon/i,
  /google-analytics|googletagmanager|gtag\s*\(/i,
  /mixpanel|posthog|amplitude|hotjar|fullstory|plausible|matomo|piwik/i,
  /segment\.(io|analytics)|analytics\.js/i,
  TELEMETRY_WORD,
  // Code shapes the word pattern misses (camelCase identifiers): sendTelemetry(, telemetryClient(, trackEvent(.
  /\w*telemetry\w*\s*\(|\btrackEvent\s*\(/i,
];

export const BILLING_PATTERNS = [/stripe|paypal|paddle|chargebee|recurly|braintree/i];

export const DECLARATION_EXCLUSIONS = [
  {
    file: "packages/provider/src/returnMeasurement.ts",
    line: /^category: "telemetry",$/,
    reason: "SE06 register entry for opt-in return measurement (GO18): category label only, definitions are disabled by default and nothing is sent.",
  },
  {
    file: "packages/secrets/src/dataFlows.ts",
    line: /^\| "telemetry"$/,
    reason: "Type union member naming the data-flow category.",
  },
  {
    file: "packages/secrets/src/dataFlows.ts",
    line: /^id: "telemetry",$/,
    reason: "Register entry id for the telemetry data flow, which is declared absent.",
  },
  {
    file: "packages/secrets/src/dataFlows.ts",
    line: /^category: "telemetry",$/,
    reason: "Category label of the absent telemetry flow entry.",
  },
  {
    file: "packages/secrets/src/dataFlows.ts",
    line: /^description: "No analytics or usage telemetry is collected or sent at this revision\.",$/,
    reason: "Statement that telemetry is NOT collected.",
  },
  {
    file: "packages/secrets/src/dataFlows.ts",
    line: /^purpose: "Not applicable \(no telemetry\)\.",$/,
    reason: "Statement that the telemetry flow is not applicable.",
  },
  {
    file: "packages/secrets/src/dataFlows.ts",
    line: /^"Verify by absence of telemetry endpoints in the codebase and default-off network policy; any future flow must be registered before shipping\.",$/,
    reason: "Verification note describing the absence check.",
  },
  {
    file: "packages/secrets/src/dataFlows.ts",
    line: /^"Local-only processing; verify QUALITY\.md self-host config \(access_log off\) and absence of telemetry calls\.",$/,
    reason: "Verification note for a local-only flow: asks for absence of telemetry calls.",
  },
];

/** True when this exact line is an allowed declaration for the bare-word pattern. */
export function isDeclarationExcluded(relFile, trimmedLine, pattern) {
  if (pattern !== TELEMETRY_WORD) return false;
  return DECLARATION_EXCLUSIONS.some((e) => e.file === relFile && e.line.test(trimmedLine));
}

/** Scan one file's text. `relFile` is the repo-relative path with forward slashes. */
export function scanText(relFile, text, patterns) {
  const matches = [];
  text.split("\n").forEach((line, i) => {
    const trimmed = line.trim();
    // Skip comment-only lines: "no telemetry" documentation is not telemetry.
    if (trimmed.startsWith("//") || trimmed.startsWith("#") || trimmed.startsWith("*") || trimmed.startsWith("/*")) return;
    for (const pattern of patterns) {
      if (pattern.test(line) && !isDeclarationExcluded(relFile, trimmed, pattern)) {
        matches.push({ file: relFile, line: i + 1, text: trimmed.slice(0, 200), pattern: String(pattern) });
      }
    }
  });
  return matches;
}
