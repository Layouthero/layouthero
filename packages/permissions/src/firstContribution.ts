// First-contribution path — GO10 (M5-05).
// Self-contained on purpose (no imports) so scripts/go10 can load it with Node type stripping.
// Validates the machine-readable "good first issue" drafts and states how a
// first outside contribution is classified. The legal gate stays OPEN: the
// CLA-vs-DCO decision of SE03 (docs/legal/CLA-DRAFT.md) is a maintainer
// decision, so a first contribution is treated as AGPL-only and is never
// eligible for an alternative offer until a separate permission is recorded.

/** Status of the rights process this module describes; changing it needs a maintainer decision. */
export const FIRST_CONTRIBUTION_LEGAL_GATE = "OPEN" as const;

/** Paths a first issue must not ask a newcomer to change (legal, release, CI, dependency and policy files). */
export const FIRST_ISSUE_DENIED_PATHS: readonly string[] = [
  "LICENSE",
  "LICENSES/",
  "LICENSING.md",
  "SECURITY.md",
  "GOVERNANCE.md",
  "CONTRIBUTING.md",
  "pnpm-lock.yaml",
  "Cargo.lock",
  "package.json",
  ".github/",
  "docs/legal/",
  "docs/security/",
  "design/",
];

export const MAX_FILES_PER_FIRST_ISSUE = 3;
export const REQUIRED_FIRST_ISSUE_COUNT = 3;

export interface FirstIssueDraft {
  id: string;
  title: string;
  labels: string[];
  summary: string;
  reproduction: {
    /** Test file that fails on the current tree and passes once the issue is fixed. */
    acceptanceTest: string;
    command: string;
    /** Text that must appear in the failing output today. */
    expectedCurrentFailure: string;
    expected: string;
    actual: string;
  };
  /** `isNew`: the contributor creates this file; its directory must exist. */
  requiredTest: { file: string; command: string; isNew?: boolean };
  constraints: string[];
  filesLikelyTouched: string[];
  /** Must be false: the whole set works without a paid key or an account. */
  needsPaidKey: boolean;
  rights: string;
}

export interface FirstIssueDocument {
  schema: string;
  legalGate: string;
  issues: FirstIssueDraft[];
}

export interface FirstIssueValidation {
  ok: boolean;
  problems: string[];
}

const SECRET_LIKE = /(sk-[A-Za-z0-9_-]{16,}|ghp_[A-Za-z0-9]{20,}|AKIA[0-9A-Z]{16}|-----BEGIN [A-Z ]*PRIVATE KEY-----)/;

function isDenied(path: string): boolean {
  return FIRST_ISSUE_DENIED_PATHS.some((denied) => (denied.endsWith("/") ? path.startsWith(denied) : path === denied));
}

function nonEmpty(value: unknown): value is string {
  return typeof value === "string" && value.trim().length > 0;
}

export function validateFirstIssues(doc: unknown, fileExists: (path: string) => boolean = () => true): FirstIssueValidation {
  const problems: string[] = [];
  const root = (doc ?? {}) as Partial<FirstIssueDocument>;
  if (root.schema !== "layouthero-good-first-issues/1") problems.push("unknown schema");
  if (root.legalGate !== FIRST_CONTRIBUTION_LEGAL_GATE) problems.push("legalGate must stay OPEN until the maintainer decides (SE03)");
  const issues = Array.isArray(root.issues) ? root.issues : [];
  if (issues.length < REQUIRED_FIRST_ISSUE_COUNT) problems.push(`need at least ${REQUIRED_FIRST_ISSUE_COUNT} issues, found ${issues.length}`);
  const ids = new Set<string>();
  for (const issue of issues) {
    const where = issue?.id ?? "<no id>";
    const add = (message: string) => problems.push(`${where}: ${message}`);
    if (!/^gfi-\d{2}$/.test(issue?.id ?? "")) add("id must look like gfi-01");
    if (ids.has(issue?.id)) add("duplicate id");
    ids.add(issue?.id);
    if (!nonEmpty(issue?.title)) add("title missing");
    if (!nonEmpty(issue?.summary)) add("summary missing");
    if (!Array.isArray(issue?.labels) || !issue.labels.includes("good first issue")) add('label "good first issue" missing');
    const repro = issue?.reproduction;
    if (!repro || !nonEmpty(repro.command) || !nonEmpty(repro.acceptanceTest) || !nonEmpty(repro.expectedCurrentFailure) || !nonEmpty(repro.expected) || !nonEmpty(repro.actual)) {
      add("reproduction needs command, acceptanceTest, expected, actual and expectedCurrentFailure");
    } else if (!fileExists(repro.acceptanceTest)) add(`acceptance test ${repro.acceptanceTest} does not exist`);
    const test = issue?.requiredTest;
    if (!test || !nonEmpty(test.file) || !nonEmpty(test.command)) add("requiredTest needs file and command");
    else {
      const target = test.isNew ? test.file.slice(0, Math.max(0, test.file.lastIndexOf("/"))) || "." : test.file;
      if (!fileExists(target)) add(`required test ${test.isNew ? "directory" : "file"} ${target} does not exist`);
    }
    if (!Array.isArray(issue?.constraints) || issue.constraints.length === 0) add("constraints missing");
    const files = Array.isArray(issue?.filesLikelyTouched) ? issue.filesLikelyTouched : [];
    if (files.length === 0) add("filesLikelyTouched missing");
    if (files.length > MAX_FILES_PER_FIRST_ISSUE) add(`touches ${files.length} files, more than ${MAX_FILES_PER_FIRST_ISSUE}`);
    for (const file of files) {
      if (isDenied(file)) add(`${file} is a legal, release, CI or policy path and is not for a first issue`);
      else if (!fileExists(file) && !(test?.isNew && test.file === file)) add(`${file} does not exist`);
    }
    if (issue?.needsPaidKey !== false) add("needsPaidKey must be false");
    if (!nonEmpty(issue?.rights) || !issue.rights.includes("AGPL-3.0-only")) add("rights note must state AGPL-3.0-only");
    if (SECRET_LIKE.test(JSON.stringify(issue ?? {}))) add("looks like it contains a credential");
    if (/(API[_-]?KEY|\bTOKEN\b|paid plan|subscription)/i.test(`${repro?.command ?? ""} ${test?.command ?? ""}`)) add("commands must not mention keys, tokens or paid plans");
  }
  return { ok: problems.length === 0, problems };
}
