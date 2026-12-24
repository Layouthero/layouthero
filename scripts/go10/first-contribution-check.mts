#!/usr/bin/env node
// GO10 — first-contribution path check.
//
//   node scripts/go10/first-contribution-check.mts [--with-required-tests] [--write-md] [--report <file>]
//   node scripts/go10/first-contribution-check.mts --clean-room [--report <file>]
//
// check:       validates docs/contributing/good-first-issues.json, the generated markdown,
//              the CONTRIBUTING flow files and the rights classification, then runs every
//              issue's acceptance test and confirms it still FAILS with the quoted message
//              (the issue is open and reproducible). `--with-required-tests` also runs the
//              required test of each issue that already exists, which must pass today.
// clean-room:  clones HEAD into a temp directory, installs dependencies, and runs the check
//              there with every key/token/secret variable removed from the environment.
//
// Nothing is written to GitHub. Commands run locally; no network is needed after install.
import { spawnSync } from "node:child_process";
import { existsSync, mkdtempSync, readFileSync, rmSync, writeFileSync, mkdirSync } from "node:fs";
import { tmpdir, homedir } from "node:os";
import { dirname, join, resolve } from "node:path";
import { fileURLToPath } from "node:url";
import { classifyContribution } from "../../packages/permissions/src/contributions.ts";
import { FIRST_CONTRIBUTION_LEGAL_GATE, validateFirstIssues } from "../../packages/permissions/src/firstContribution.ts";
import type { FirstIssueDocument } from "../../packages/permissions/src/firstContribution.ts";

const ROOT = dirname(dirname(dirname(fileURLToPath(import.meta.url))));
const ISSUES_JSON = "docs/contributing/good-first-issues.json";
const ISSUES_MD = "docs/contributing/GOOD-FIRST-ISSUES.md";
const SECRET_ENV = /(API_?KEY|TOKEN|SECRET|PASSWORD|CREDENTIAL|ANTHROPIC|OPENAI|GEMINI|GITHUB_|NPM_|AWS_)/i;

function argValue(flag: string): string | undefined {
  const i = process.argv.indexOf(flag);
  return i === -1 ? undefined : process.argv[i + 1];
}
const has = (flag: string) => process.argv.includes(flag);

function scrubbedEnv(): { env: NodeJS.ProcessEnv; removed: string[] } {
  const env: NodeJS.ProcessEnv = {};
  const removed: string[] = [];
  for (const [key, value] of Object.entries(process.env)) {
    if (SECRET_ENV.test(key)) removed.push(key);
    else env[key] = value;
  }
  env.PATH = `${join(homedir(), ".cargo/bin")}:${env.PATH ?? ""}`;
  return { env, removed: removed.sort() };
}

function run(command: string, cwd: string, env: NodeJS.ProcessEnv) {
  const started = Date.now();
  const res = spawnSync("sh", ["-c", command], { cwd, env, encoding: "utf8", maxBuffer: 64 * 1024 * 1024 });
  const output = `${res.stdout ?? ""}${res.stderr ?? ""}`.replace(/\u001b\[[0-9;]*m/g, "");
  return { status: res.status, output, durationMs: Date.now() - started };
}

function renderIssuesMarkdown(doc: FirstIssueDocument): string {
  const lines: string[] = [
    "# Good first issues (DRAFT)",
    "",
    "> Generated from [good-first-issues.json](good-first-issues.json) by `node scripts/go10/first-contribution-check.mts --write-md`. Do not edit by hand.",
    "> These are drafts for maintainers; they are not published as GitHub issues. Each reproduction runs a test that fails on the current tree. The rights process is **not adopted** (legal gate OPEN): see [FIRST-CONTRIBUTION.md](FIRST-CONTRIBUTION.md).",
    "",
  ];
  for (const issue of doc.issues) {
    lines.push(
      `## ${issue.id}: ${issue.title}`,
      "",
      `Labels: ${issue.labels.join(", ")}`,
      "",
      issue.summary,
      "",
      "**Reproduce**",
      "",
      "```sh",
      issue.reproduction.command,
      "```",
      "",
      `- Expected: ${issue.reproduction.expected}`,
      `- Actual: ${issue.reproduction.actual}`,
      `- The failing output contains: \`${issue.reproduction.expectedCurrentFailure}\``,
      "",
      "**Required test**",
      "",
      "```sh",
      issue.requiredTest.command,
      "```",
      "",
      `File: \`${issue.requiredTest.file}\`${issue.requiredTest.isNew ? " (new)" : ""}`,
      "",
      "**Constraints**",
      "",
      ...issue.constraints.map((c) => `- ${c}`),
      "",
      `**Files you will likely touch:** ${issue.filesLikelyTouched.map((f) => `\`${f}\``).join(", ")}`,
      "",
      `**Rights:** ${issue.rights}`,
      "",
    );
  }
  return lines.join("\n");
}

interface IssueResult {
  id: string;
  reproduction: { state: "open-reproduced" | "resolved" | "unexpected-failure"; exitCode: number | null; matched: boolean; durationMs: number };
  requiredTest: { state: "passes" | "fails" | "new-file-skipped" | "not-run"; exitCode: number | null; durationMs: number };
}

function check(): { ok: boolean; report: Record<string, unknown> } {
  const problems: string[] = [];
  const doc = JSON.parse(readFileSync(join(ROOT, ISSUES_JSON), "utf8")) as FirstIssueDocument;
  const validation = validateFirstIssues(doc, (p) => existsSync(join(ROOT, p)));
  problems.push(...validation.problems);

  const md = renderIssuesMarkdown(doc);
  if (has("--write-md")) writeFileSync(join(ROOT, ISSUES_MD), md);
  else if (!existsSync(join(ROOT, ISSUES_MD)) || readFileSync(join(ROOT, ISSUES_MD), "utf8") !== md) {
    problems.push(`${ISSUES_MD} is out of date (run with --write-md)`);
  }

  // The CONTRIBUTING flow the newcomer follows must exist and say the right things.
  const contributing = readFileSync(join(ROOT, "CONTRIBUTING.md"), "utf8");
  const prTemplate = readFileSync(join(ROOT, ".github/PULL_REQUEST_TEMPLATE.md"), "utf8");
  const first = readFileSync(join(ROOT, "docs/contributing/FIRST-CONTRIBUTION.md"), "utf8");
  const flow = {
    contributingStatesAgpl: contributing.includes("AGPL-3.0-only"),
    contributingLinksSetup: contributing.includes("README.md#development"),
    prTemplateHasRightsBox: /\[ \] I have the right to submit .*AGPL-3\.0-only/.test(prTemplate),
    bugTemplateExists: existsSync(join(ROOT, ".github/ISSUE_TEMPLATE/bug_report.yml")),
    firstContributionIsDraft: first.includes("DRAFT") && first.includes("not adopted"),
    firstContributionLinksIssues: first.includes("GOOD-FIRST-ISSUES.md"),
  };
  for (const [name, ok] of Object.entries(flow)) if (!ok) problems.push(`flow check failed: ${name}`);

  // Rights as they stand: a first PR is AGPL-only and outside any alternative offer.
  const rights = classifyContribution({ contributionId: "PR#sample", contributorRef: "contributor-synthetic", grant: "agpl-only", rightsVerification: "author-self" });
  if (!rights.agplOnly || rights.alternativeOfferEligible) problems.push("first contribution must be AGPL-only and not eligible for an alternative offer");

  const { env, removed } = scrubbedEnv();
  const results: IssueResult[] = [];
  for (const issue of doc.issues) {
    const repro = run(issue.reproduction.command, ROOT, env);
    const matched = repro.output.includes(issue.reproduction.expectedCurrentFailure);
    const reproState: IssueResult["reproduction"]["state"] = repro.status === 0 ? "resolved" : matched ? "open-reproduced" : "unexpected-failure";
    if (reproState === "unexpected-failure") problems.push(`${issue.id}: reproduction failed without the quoted message "${issue.reproduction.expectedCurrentFailure}"`);
    if (reproState === "resolved") console.log(`[go10] ${issue.id}: reproduction passes now — the issue looks resolved; retire the draft`);
    let requiredState: IssueResult["requiredTest"]["state"] = "not-run";
    let requiredExit: number | null = null;
    let requiredMs = 0;
    if (has("--with-required-tests")) {
      if (issue.requiredTest.isNew) requiredState = "new-file-skipped";
      else {
        const t = run(issue.requiredTest.command, ROOT, env);
        requiredState = t.status === 0 ? "passes" : "fails";
        requiredExit = t.status;
        requiredMs = t.durationMs;
        if (t.status !== 0) problems.push(`${issue.id}: required test fails on the current tree: ${t.output.slice(-300)}`);
      }
    }
    results.push({
      id: issue.id,
      reproduction: { state: reproState, exitCode: repro.status, matched, durationMs: repro.durationMs },
      requiredTest: { state: requiredState, exitCode: requiredExit, durationMs: requiredMs },
    });
    console.log(`[go10] ${issue.id}: reproduction ${reproState} (exit ${repro.status}, ${repro.durationMs} ms); required test ${requiredState}`);
  }

  // Negative: the whole set ran with every key/token variable removed.
  console.log(`[go10] environment: ${removed.length} key/token/secret variables removed before running (names not recorded in the report)`);
  const ok = problems.length === 0;
  for (const p of problems) console.log(`[go10] PROBLEM: ${p}`);
  console.log(`[go10] ${ok ? "OK" : "FAILED"}: ${doc.issues.length} issues, legal gate ${FIRST_CONTRIBUTION_LEGAL_GATE}`);
  return {
    ok,
    report: {
      schema: "layouthero-go10-check/1",
      generatedAt: new Date().toISOString(),
      legalGate: FIRST_CONTRIBUTION_LEGAL_GATE,
      validation,
      flow,
      firstContributionRights: { agplOnly: rights.agplOnly, alternativeOfferEligible: rights.alternativeOfferEligible, reason: rights.reason },
      secretEnvVariablesRemoved: removed.length,
      node: process.version,
      issues: results,
      problems,
    },
  };
}

function cleanRoom(): number {
  const head = spawnSync("git", ["rev-parse", "HEAD"], { cwd: ROOT, encoding: "utf8" }).stdout.trim();
  const dirty = spawnSync("git", ["status", "--porcelain", "--untracked-files=no"], { cwd: ROOT, encoding: "utf8" }).stdout.trim();
  const tmp = mkdtempSync(join(tmpdir(), "lh-go10-"));
  const copy = join(tmp, "layouthero");
  const { env, removed } = scrubbedEnv();
  const steps: Array<{ command: string; exitCode: number | null; durationMs: number; note?: string }> = [];
  const step = (command: string, cwd: string, note?: string) => {
    const r = run(command, cwd, env);
    const shown = command.split(ROOT).join("<repo>").split(tmp).join("<tmp>");
    steps.push({ command: shown, exitCode: r.status, durationMs: r.durationMs, ...(note ? { note } : {}) });
    console.log(`[go10] clean-room: ${shown} -> exit ${r.status} (${r.durationMs} ms)`);
    return r;
  };
  try {
    step(`git clone -q --no-hardlinks ${JSON.stringify(ROOT)} ${JSON.stringify(copy)}`, tmp);
    step(`git checkout -q ${head}`, copy);
    let install = step("pnpm install --frozen-lockfile --offline", copy);
    if (install.status !== 0) install = step("pnpm install --frozen-lockfile", copy, "offline install failed (store incomplete); networked frozen-lockfile fallback");
    if (install.status !== 0) return finish(false);
    const inner = step(`node scripts/go10/first-contribution-check.mts --with-required-tests --report ${JSON.stringify(join(tmp, "inner-report.json"))}`, copy);
    const innerReport = existsSync(join(tmp, "inner-report.json")) ? JSON.parse(readFileSync(join(tmp, "inner-report.json"), "utf8")) : null;
    return finish(inner.status === 0, innerReport);
  } finally {
    rmSync(tmp, { recursive: true, force: true });
  }

  function finish(ok: boolean, innerReport: unknown = null): number {
    const report = {
      schema: "layouthero-go10-clean-room/1",
      generatedAt: new Date().toISOString(),
      sourceCommit: head,
      workingTreeHadUncommittedTrackedChanges: dirty.length > 0,
      note: "Fresh clone of the committed HEAD; all key/token/secret variables removed; run by the script's author, so not an independent person.",
      secretEnvVariablesRemoved: removed.length,
      steps,
      inner: innerReport,
      ok,
    };
    const out = resolve(argValue("--report") ?? join(ROOT, "docs/production-plan/evidence/GO10/clean-room-report.json"));
    mkdirSync(dirname(out), { recursive: true });
    writeFileSync(out, JSON.stringify(report, null, 2) + "\n");
    console.log(`[go10] clean-room ${ok ? "OK" : "FAILED"} -> ${out.startsWith(ROOT) ? out.slice(ROOT.length + 1) : out}`);
    return ok ? 0 : 1;
  }
}

if (has("--clean-room")) {
  process.exit(cleanRoom());
} else {
  const { ok, report } = check();
  const out = argValue("--report");
  if (out) writeFileSync(resolve(out), JSON.stringify(report, null, 2) + "\n");
  process.exit(ok ? 0 : 1);
}
