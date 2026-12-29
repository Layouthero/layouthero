import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { execFileSync } from "node:child_process";
import { fileURLToPath } from "node:url";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import {
  GIT_APPLY_SCOPE,
  GIT_PUSH_SCOPE,
  approveHandoffProposal,
  buildMappingManifest,
  createDirectoryReadAccess,
  createHandoffProposal,
  createHandoffScopeGate,
  createLocalGitPort,
  createMappingReadGate,
  executeScopedHandoff,
  verifyHandoffPrStatus,
  type ApproveHandoffResult,
  type GitPort,
  type HandoffApproval,
  type HandoffFileChange,
  type HandoffProposal,
  type MappingManifest,
  type RepositoryReadAccess,
  type ValidatedComponentMapping,
} from "./index";

const here = path.dirname(fileURLToPath(import.meta.url));
const repoRoot = path.resolve(here, "../../..");
// Committed C6-04 evidence is regenerated only on request (C6_WRITE=1): a normal run writes to a
// temp dir, because timestamps, durations and fixture commit ids differ on every run.
const evidenceDir =
  process.env.C6_WRITE === "1"
    ? path.join(repoRoot, "docs/acceptance/evidence/C6-04")
    : path.join(os.tmpdir(), "layouthero-c6-04");

const BUTTON_BASE = `export interface ButtonProps {
  label: string;
  variant?: "primary" | "secondary";
}

export function Button(props: ButtonProps): { type: "button"; props: Record<string, unknown> } {
  return {
    type: "button",
    props: {
      "data-variant": props.variant ?? "primary",
      children: props.label,
    },
  };
}
`;

const BUTTON_AFTER = `export interface ButtonProps {
  label: string;
  variant?: "primary" | "secondary";
  size?: "sm" | "md" | "lg";
}

export function Button(props: ButtonProps): { type: "button"; props: Record<string, unknown> } {
  return {
    type: "button",
    props: {
      "data-variant": props.variant ?? "primary",
      "data-size": props.size ?? "md",
      children: props.label,
    },
  };
}
`;

const CARD_V1 = `export interface CardProps {
  title: string;
  children?: unknown;
}

export function Card(props: CardProps): { type: "section"; props: Record<string, unknown> } {
  return {
    type: "section",
    props: {
      "data-title": props.title,
      children: props.children,
    },
  };
}
`;

const CARD_V2 = `export interface CardProps {
  title: string;
  children?: unknown;
  elevation?: "flat" | "raised";
}

export function Card(props: CardProps): { type: "section"; props: Record<string, unknown> } {
  return {
    type: "section",
    props: {
      "data-title": props.title,
      "data-elevation": props.elevation ?? "flat",
      children: props.children,
    },
  };
}
`;

const INDEX_TS = `export { Button } from "./Button";
export { Card } from "./Card";
`;

const AMBIGUOUS_TS = `export { Button } from "./Button";
export { Button } from "./AltButton";
`;

const ALT_BUTTON_TS = `export interface AltButtonProps {
  label: string;
}

export function Button(props: AltButtonProps): { type: "button"; props: Record<string, unknown> } {
  return { type: "button", props: { children: props.label } };
}
`;

const TEST_BASE = `import test from "node:test";
import assert from "node:assert/strict";
import { Button } from "../src/components/Button.ts";

test("Button renders label and default variant", () => {
  const el = Button({ label: "Save" });
  assert.equal(el.type, "button");
  assert.equal(el.props.children, "Save");
  assert.equal(el.props["data-variant"], "primary");
});
`;

const TEST_AFTER = `import test from "node:test";
import assert from "node:assert/strict";
import { Button } from "../src/components/Button.ts";

test("Button renders label and default variant", () => {
  const el = Button({ label: "Save" });
  assert.equal(el.type, "button");
  assert.equal(el.props.children, "Save");
  assert.equal(el.props["data-variant"], "primary");
});

test("Button renders requested size", () => {
  const el = Button({ label: "Save", size: "lg" });
  assert.equal(el.props["data-size"], "lg");
});
`;

interface CmdResult {
  ok: boolean;
  exitCode: number;
  stdout: string;
  stderr: string;
}

function runCommand(command: string, args: string[], cwd: string, input?: string): CmdResult {
  try {
    const stdout = execFileSync(command, args, {
      cwd,
      encoding: "utf8",
      input,
      stdio: ["pipe", "pipe", "pipe"],
      maxBuffer: 16 * 1024 * 1024,
    });
    return { ok: true, exitCode: 0, stdout, stderr: "" };
  } catch (err) {
    const e = err as { status?: number; stdout?: string; stderr?: string; message?: string };
    return {
      ok: false,
      exitCode: typeof e.status === "number" ? e.status : 1,
      stdout: e.stdout ?? "",
      stderr: e.stderr ?? e.message ?? "",
    };
  }
}

function git(cwd: string, args: string[]): CmdResult {
  return runCommand("git", ["-C", cwd, ...args], cwd);
}

function writeRepoFile(root: string, relPath: string, content: string): void {
  const abs = path.join(root, relPath);
  fs.mkdirSync(path.dirname(abs), { recursive: true });
  fs.writeFileSync(abs, content, "utf8");
}

function parseNodeTestSummary(output: string): { tests: number; pass: number; fail: number } {
  const pick = (label: string): number => {
    const match = new RegExp(`^# ${label} (\\d+)$`, "m").exec(output);
    return match?.[1] ? Number(match[1]) : -1;
  };
  return { tests: pick("tests"), pass: pick("pass"), fail: pick("fail") };
}

function requireApproval(result: ApproveHandoffResult): HandoffApproval {
  if (!result.ok) throw new Error(result.message);
  return result.approval;
}

function toMappingEvidence(manifest: MappingManifest): Record<string, unknown> {
  return {
    schema: manifest.schema,
    generatedAt: manifest.generatedAt,
    repository: manifest.repository,
    status: manifest.status,
    exposed: manifest.exposed,
    readOnly: manifest.readOnly,
    summary: manifest.summary,
    unmappedIds: manifest.unmappedIds,
    mappings: manifest.mappings.map((m: ValidatedComponentMapping) => ({
      designId: m.designId,
      repositoryPath: m.repositoryPath,
      exportName: m.exportName,
      props: m.props,
      repositoryProps: m.repositoryProps,
      missingProps: m.missingProps,
      commit: m.commit,
      ref: m.ref,
      currentCommit: m.currentCommit,
      currentRef: m.currentRef,
      validationStatus: m.validationStatus,
      issues: m.issues,
      ...(m.alternatives ? { alternatives: m.alternatives } : {}),
    })),
  };
}

interface ProofState {
  mappingRepoUnchanged?: boolean;
  permissionDeniedCalls?: { refCalls: number; readCalls: number };
  baseRun?: { command: string; exitCode: number; tests: number; pass: number; fail: number };
  preflightRun?: { command: string; exitCode: number; tests: number; pass: number; fail: number };
  appliedRun?: { command: string; exitCode: number; tests: number; pass: number; fail: number };
  permissionDenied?: { status: string; blockCodes: string[]; branchCreated: boolean; worktreeClean: boolean };
  approvalRequired?: { status: string; blockCodes: string[]; branchCreated: boolean };
  approvalMismatch?: { status: string; blockCodes: string[]; branchCreated: boolean };
  testsNotRun?: { status: string; blockCodes: string[]; branchCreated: boolean };
  testsFailed?: { status: string; blockCodes: string[]; branchCreated: boolean };
  branchConflictTargetExists?: { status: string; blockCodes: string[] };
  branchConflictBaseBranch?: { status: string; blockCodes: string[] };
  humanChanges?: { status: string; blockCodes: string[]; humanContentPreserved: boolean; branchCreated: boolean };
  pushNotAuthorized?: { status: string; blockCodes: string[]; pushCalls: number };
  pushPermissionDenied?: { status: string; blockCodes: string[]; pushCalls: number };
  applied?: {
    status: string;
    branchName: string;
    baseCommit: string;
    headCommit: string;
    pushed: boolean;
    appliedFiles: string[];
    currentBranch: string;
    mainUnchanged: boolean;
    worktreeClean: boolean;
    prVerified: boolean;
    prReportedFailure: boolean;
  };
  prStatusOpenVerified?: boolean;
  prStatusThrownReportedFailure?: boolean;
}

const proof: ProofState = {};

describe("C6-04 component mapping and scoped Git handoff", () => {
  const tmpRoot = fs.mkdtempSync(path.join(os.tmpdir(), "layouthero-c6-04-"));
  const fixtureRepo = path.join(tmpRoot, "repo");
  const targetBranch = "handoff/c6-04-button-size";
  let firstCommit = "";
  let secondCommit = "";
  let mappingEvidence: MappingManifest | null = null;

  function initFixtureRepo(): void {
    fs.mkdirSync(fixtureRepo, { recursive: true });
    const init = git(fixtureRepo, ["init", "-q", "-b", "main"]);
    if (!init.ok) throw new Error(`git init failed: ${init.stderr}`);
    for (const [key, value] of [
      ["user.email", "fixture@example.invalid"],
      ["user.name", "LayoutHero Fixture"],
    ] as const) {
      const cfg = git(fixtureRepo, ["config", key, value]);
      if (!cfg.ok) throw new Error(`git config failed: ${cfg.stderr}`);
    }
    writeRepoFile(fixtureRepo, "README.md", "# React-like fixture repository\n\nThrowaway fixture for C6-04.\n");
    writeRepoFile(fixtureRepo, "src/components/Button.ts", BUTTON_BASE);
    writeRepoFile(fixtureRepo, "src/components/Card.ts", CARD_V1);
    writeRepoFile(fixtureRepo, "src/components/index.ts", INDEX_TS);
    writeRepoFile(fixtureRepo, "src/components/Ambiguous.ts", AMBIGUOUS_TS);
    writeRepoFile(fixtureRepo, "src/components/AltButton.ts", ALT_BUTTON_TS);
    writeRepoFile(fixtureRepo, "test/button.test.mjs", TEST_BASE);
    const add = git(fixtureRepo, ["add", "-A"]);
    if (!add.ok) throw new Error(`git add failed: ${add.stderr}`);
    const commit = git(fixtureRepo, ["commit", "-qm", "fixture: base components"]);
    if (!commit.ok) throw new Error(`git commit failed: ${commit.stderr}`);
    firstCommit = git(fixtureRepo, ["rev-parse", "HEAD"]).stdout.trim();

    writeRepoFile(fixtureRepo, "src/components/Card.ts", CARD_V2);
    const add2 = git(fixtureRepo, ["add", "src/components/Card.ts"]);
    if (!add2.ok) throw new Error(`git add failed: ${add2.stderr}`);
    const commit2 = git(fixtureRepo, ["commit", "-qm", "fixture: add Card elevation prop"]);
    if (!commit2.ok) throw new Error(`git commit failed: ${commit2.stderr}`);
    secondCommit = git(fixtureRepo, ["rev-parse", "HEAD"]).stdout.trim();
  }

  beforeAll(() => {
    initFixtureRepo();
  });

  afterAll(() => {
    fs.rmSync(tmpRoot, { recursive: true, force: true });
  });

  describe("component mapping (M6-06 view 63)", () => {
    it("denies mapping exposure without read scope and performs zero repository reads", () => {
      const access = createDirectoryReadAccess(fixtureRepo, { ref: "main", commit: secondCommit });
      let refCalls = 0;
      let readCalls = 0;
      const countingRepo: RepositoryReadAccess = {
        getRef: () => {
          refCalls += 1;
          return access.getRef();
        },
        getCommit: () => {
          refCalls += 1;
          return access.getCommit();
        },
        readFile: (relPath) => {
          readCalls += 1;
          return access.readFile(relPath);
        },
        listFiles: () => {
          readCalls += 1;
          return access.listFiles();
        },
      };
      const manifest = buildMappingManifest({
        documentId: "doc-c6-04",
        designIds: ["design.button"],
        mappings: [
          {
            designId: "design.button",
            path: "src/components/Button.ts",
            exportName: "Button",
            props: ["label"],
            commit: secondCommit,
            ref: "main",
          },
        ],
        repo: countingRepo,
        permission: createMappingReadGate({ actorId: "ai_agent", scopes: ["write"] }),
      });
      expect(manifest.status).toBe("blocked");
      expect(manifest.exposed).toBe(false);
      expect(manifest.repository).toBeNull();
      expect(manifest.mappings).toEqual([]);
      expect(manifest.unmappedIds).toEqual([]);
      expect(manifest.blockedReason).toContain("lacks read scope");
      expect(refCalls).toBe(0);
      expect(readCalls).toBe(0);
      proof.permissionDeniedCalls = { refCalls, readCalls };

      const wrongResource = createMappingReadGate({
        actorId: "designer",
        scopes: ["repo:read"],
        resourceId: "repo-A",
      }).checkRead("repo-B");
      expect(wrongResource.ok).toBe(false);
    });

    it("rejects path escapes and .git reads", () => {
      const access = createDirectoryReadAccess(fixtureRepo, { ref: "main", commit: secondCommit });
      expect(access.readFile("../outside.txt")).toBeNull();
      expect(access.readFile(".git/config")).toBeNull();
      expect(access.readFile("src/components/Button.ts")).toContain("export function Button");
    });

    it("maps stable design IDs with commit/ref, validation statuses and explicit unmapped IDs", () => {
      const access = createDirectoryReadAccess(fixtureRepo, { ref: "main", commit: secondCommit });
      const before = new Map<string, string>();
      for (const file of access.listFiles()) before.set(file, access.readFile(file) ?? "");

      const manifest = buildMappingManifest({
        documentId: "doc-c6-04",
        designIds: [
          "design.button",
          "design.card-barrel",
          "design.card-stale",
          "design.legacy",
          "design.ghost-export",
          "design.ambiguous-export",
          "design.missing-prop",
          "design.dup",
          "design.unmapped",
        ],
        mappings: [
          {
            designId: "design.button",
            path: "src/components/Button.ts",
            exportName: "Button",
            props: ["label", "variant"],
            commit: secondCommit,
            ref: "main",
          },
          {
            designId: "design.card-barrel",
            path: "src/components/index.ts",
            exportName: "Card",
            props: ["title", "children"],
            commit: secondCommit,
            ref: "main",
          },
          {
            designId: "design.card-stale",
            path: "src/components/Card.ts",
            exportName: "Card",
            props: ["title"],
            commit: firstCommit,
            ref: "main",
          },
          {
            designId: "design.legacy",
            path: "src/components/Legacy.ts",
            exportName: "Legacy",
            props: ["label"],
            commit: secondCommit,
            ref: "main",
          },
          {
            designId: "design.ghost-export",
            path: "src/components/Button.ts",
            exportName: "GhostButton",
            props: [],
            commit: secondCommit,
            ref: "main",
          },
          {
            designId: "design.ambiguous-export",
            path: "src/components/Ambiguous.ts",
            exportName: "Button",
            props: ["label"],
            commit: secondCommit,
            ref: "main",
          },
          {
            designId: "design.missing-prop",
            path: "src/components/Card.ts",
            exportName: "Card",
            props: ["title", "footer"],
            commit: secondCommit,
            ref: "main",
          },
          {
            designId: "design.dup",
            path: "src/components/Button.ts",
            exportName: "Button",
            props: ["label"],
            commit: secondCommit,
            ref: "main",
          },
          {
            designId: "design.dup",
            path: "src/components/Card.ts",
            exportName: "Card",
            props: ["title"],
            commit: secondCommit,
            ref: "main",
          },
        ],
        repo: access,
        permission: createMappingReadGate({ actorId: "designer", scopes: ["repo:read"] }),
      });

      expect(manifest.status).toBe("ready");
      expect(manifest.exposed).toBe(true);
      expect(manifest.readOnly).toBe(true);
      expect(manifest.repository).toEqual({ ref: "main", commit: secondCommit });
      expect(manifest.unmappedIds).toEqual(["design.unmapped"]);
      expect(manifest.summary).toEqual({
        designIds: 9,
        mapped: 8,
        valid: 2,
        stale: 2,
        missing: 2,
        ambiguous: 2,
        unmapped: 1,
      });

      const byId = new Map(manifest.mappings.map((m) => [m.designId, m]));
      const button = byId.get("design.button")!;
      expect(button.validationStatus).toBe("valid");
      expect(button.repositoryPath).toBe("src/components/Button.ts");
      expect(button.exportName).toBe("Button");
      expect(button.props).toEqual(["label", "variant"]);
      expect(button.repositoryProps).toEqual(["label", "variant"]);
      expect(button.commit).toBe(secondCommit);
      expect(button.ref).toBe("main");
      expect(button.currentCommit).toBe(secondCommit);
      expect(button.issues).toEqual([]);

      const cardBarrel = byId.get("design.card-barrel")!;
      expect(cardBarrel.validationStatus).toBe("valid");
      expect(cardBarrel.repositoryPath).toBe("src/components/Card.ts");
      expect(cardBarrel.repositoryProps).toEqual(["title", "children", "elevation"]);

      const staleCommit = byId.get("design.card-stale")!;
      expect(staleCommit.validationStatus).toBe("stale");
      expect(staleCommit.commit).toBe(firstCommit);
      expect(staleCommit.currentCommit).toBe(secondCommit);
      expect(staleCommit.issues.map((i) => i.code)).toContain("MAPPING_STALE_COMMIT");

      const legacy = byId.get("design.legacy")!;
      expect(legacy.validationStatus).toBe("missing");
      expect(legacy.issues.map((i) => i.code)).toContain("PATH_MISSING");

      const ghost = byId.get("design.ghost-export")!;
      expect(ghost.validationStatus).toBe("missing");
      expect(ghost.issues.map((i) => i.code)).toContain("EXPORT_MISSING");

      const ambiguousExport = byId.get("design.ambiguous-export")!;
      expect(ambiguousExport.validationStatus).toBe("ambiguous");
      expect(ambiguousExport.issues.map((i) => i.code)).toContain("EXPORT_AMBIGUOUS");

      const missingProp = byId.get("design.missing-prop")!;
      expect(missingProp.validationStatus).toBe("stale");
      expect(missingProp.missingProps).toEqual(["footer"]);
      expect(missingProp.issues.map((i) => i.code)).toContain("PROP_MISSING");

      const dup = byId.get("design.dup")!;
      expect(dup.validationStatus).toBe("ambiguous");
      expect(dup.issues.map((i) => i.code)).toContain("MAPPING_AMBIGUOUS");
      expect(dup.alternatives).toHaveLength(2);

      // Mapping never rewrites the repository: files and git worktree are unchanged.
      const after = new Map<string, string>();
      for (const file of access.listFiles()) after.set(file, access.readFile(file) ?? "");
      expect(after).toEqual(before);
      expect(git(fixtureRepo, ["status", "--porcelain"]).stdout.trim()).toBe("");
      expect(git(fixtureRepo, ["rev-parse", "main"]).stdout.trim()).toBe(secondCommit);
      proof.mappingRepoUnchanged = true;
      mappingEvidence = manifest;
    });
  });

  describe("scoped Git handoff (M6-06 view 65)", () => {
    function proposedChanges(): { beforeButton: string; beforeTest: string } {
      const localPort = createLocalGitPort(fixtureRepo);
      return {
        beforeButton: localPort.readWorkingFile("src/components/Button.ts") ?? "",
        beforeTest: localPort.readWorkingFile("test/button.test.mjs") ?? "",
      };
    }

    function buildProposal(
      tests: HandoffProposal["tests"],
      input?: { id?: string; targetBranchName?: string; extraFile?: boolean },
    ): HandoffProposal {
      const { beforeButton, beforeTest } = proposedChanges();
      const files: HandoffFileChange[] = [
        { path: "src/components/Button.ts", before: beforeButton, after: BUTTON_AFTER },
        { path: "test/button.test.mjs", before: beforeTest, after: TEST_AFTER },
      ];
      if (input?.extraFile) {
        files.push({
          path: "src/extra.ts",
          before: null,
          after: "export const extra = 1;\n",
        });
      }
      return createHandoffProposal({
        id: input?.id ?? "c6-04-button-size",
        taskId: "C6-04",
        baseBranch: "main",
        baseCommit: secondCommit,
        targetBranch: input?.targetBranchName ?? targetBranch,
        files,
        tests,
      });
    }

    function fullGate(): ReturnType<typeof createHandoffScopeGate> {
      return createHandoffScopeGate({
        actorId: "designer",
        scopes: ["repo:read", GIT_APPLY_SCOPE, GIT_PUSH_SCOPE],
      });
    }

    it("blocks on permission denied before any Git mutation", () => {
      const proposal = buildProposal([{ command: "node --test test/button.test.mjs", status: "passed", exitCode: 0 }]);
      const approval = requireApproval(
        approveHandoffProposal(proposal, {
          approvalId: "appr-denied",
          approver: "reviewer-1",
          explicitApproval: true,
          now: "2026-12-19T00:00:00.000Z",
        }),
      );
      const result = executeScopedHandoff({
        proposal,
        approval,
        permission: createHandoffScopeGate({ actorId: "viewer", scopes: ["repo:read"] }),
        git: createLocalGitPort(fixtureRepo),
      });
      expect(result.status).toBe("blocked");
      expect(result.blocks.map((b) => b.code)).toEqual(["PERMISSION_DENIED"]);
      expect(result.pushed).toBe(false);
      const localPort = createLocalGitPort(fixtureRepo);
      expect(localPort.listBranches()).toEqual(["main"]);
      expect(localPort.isWorktreeClean()).toBe(true);
      proof.permissionDenied = {
        status: result.status,
        blockCodes: result.blocks.map((b) => b.code),
        branchCreated: localPort.listBranches().includes(targetBranch),
        worktreeClean: localPort.isWorktreeClean(),
      };
    });

    it("blocks without explicit approval and on unapproved diff or target", () => {
      const proposal = buildProposal([{ command: "node --test test/button.test.mjs", status: "passed", exitCode: 0 }]);
      const localPort = createLocalGitPort(fixtureRepo);

      const noApproval = executeScopedHandoff({
        proposal,
        permission: fullGate(),
        git: localPort,
      });
      expect(noApproval.status).toBe("blocked");
      expect(noApproval.blocks.map((b) => b.code)).toEqual(["APPROVAL_REQUIRED"]);

      const noExplicit = approveHandoffProposal(proposal, {
        approvalId: "appr-no-explicit",
        approver: "reviewer-1",
        explicitApproval: false,
      });
      expect(noExplicit.ok).toBe(false);
      if (!noExplicit.ok) expect(noExplicit.code).toBe("EXPLICIT_APPROVAL_REQUIRED");

      const emptyApprover = approveHandoffProposal(proposal, {
        approvalId: "appr-empty",
        approver: "   ",
        explicitApproval: true,
      });
      expect(emptyApprover.ok).toBe(false);
      if (!emptyApprover.ok) expect(emptyApprover.code).toBe("APPROVER_REQUIRED");

      const otherProposal = buildProposal(
        [{ command: "node --test test/button.test.mjs", status: "passed", exitCode: 0 }],
        { id: "c6-04-other", extraFile: true },
      );
      expect(otherProposal.patchDigest).not.toBe(proposal.patchDigest);
      const approvalForOther = requireApproval(
        approveHandoffProposal(otherProposal, {
          approvalId: "appr-other",
          approver: "reviewer-1",
          explicitApproval: true,
        }),
      );
      const mismatched = executeScopedHandoff({
        proposal,
        approval: approvalForOther,
        permission: fullGate(),
        git: localPort,
      });
      expect(mismatched.status).toBe("blocked");
      expect(mismatched.blocks.map((b) => b.code)).toEqual(["APPROVAL_MISMATCH"]);
      expect(localPort.listBranches()).toEqual(["main"]);
      expect(localPort.isWorktreeClean()).toBe(true);
      proof.approvalRequired = {
        status: noApproval.status,
        blockCodes: noApproval.blocks.map((b) => b.code),
        branchCreated: localPort.listBranches().includes(targetBranch),
      };
      proof.approvalMismatch = {
        status: mismatched.status,
        blockCodes: mismatched.blocks.map((b) => b.code),
        branchCreated: localPort.listBranches().includes(targetBranch),
      };
    });

    it("blocks when tests were not run or failed", () => {
      const localPort = createLocalGitPort(fixtureRepo);
      const notRunProposal = buildProposal([{ command: "node --test test/button.test.mjs", status: "not-run" }]);
      const notRunApproval = requireApproval(
        approveHandoffProposal(notRunProposal, {
          approvalId: "appr-not-run",
          approver: "reviewer-1",
          explicitApproval: true,
        }),
      );
      const notRun = executeScopedHandoff({
        proposal: notRunProposal,
        approval: notRunApproval,
        permission: fullGate(),
        git: localPort,
      });
      expect(notRun.status).toBe("blocked");
      expect(notRun.blocks.map((b) => b.code)).toEqual(["TESTS_NOT_RUN"]);

      const failedProposal = buildProposal([
        { command: "node --test test/button.test.mjs", status: "failed", exitCode: 1 },
      ]);
      const failedApproval = requireApproval(
        approveHandoffProposal(failedProposal, {
          approvalId: "appr-failed",
          approver: "reviewer-1",
          explicitApproval: true,
        }),
      );
      const failed = executeScopedHandoff({
        proposal: failedProposal,
        approval: failedApproval,
        permission: fullGate(),
        git: localPort,
      });
      expect(failed.status).toBe("blocked");
      expect(failed.blocks.map((b) => b.code)).toEqual(["TESTS_FAILED"]);
      expect(localPort.listBranches()).toEqual(["main"]);
      proof.testsNotRun = {
        status: notRun.status,
        blockCodes: notRun.blocks.map((b) => b.code),
        branchCreated: localPort.listBranches().includes(targetBranch),
      };
      proof.testsFailed = {
        status: failed.status,
        blockCodes: failed.blocks.map((b) => b.code),
        branchCreated: localPort.listBranches().includes(targetBranch),
      };
    });

    it("blocks on branch conflict: existing target branch or protected base branch", () => {
      const proposal = buildProposal([{ command: "node --test test/button.test.mjs", status: "passed", exitCode: 0 }]);
      const approval = requireApproval(
        approveHandoffProposal(proposal, {
          approvalId: "appr-branch",
          approver: "reviewer-1",
          explicitApproval: true,
        }),
      );
      const localPort = createLocalGitPort(fixtureRepo);
      const conflictBranch = "conflict/c6-04-existing";
      const created = git(fixtureRepo, ["branch", conflictBranch, secondCommit]);
      if (!created.ok) throw new Error(`branch setup failed: ${created.stderr}`);
      const conflictProposal = buildProposal(
        [{ command: "node --test test/button.test.mjs", status: "passed", exitCode: 0 }],
        { targetBranchName: conflictBranch },
      );
      const conflictApproval = requireApproval(
        approveHandoffProposal(conflictProposal, {
          approvalId: "appr-branch-existing",
          approver: "reviewer-1",
          explicitApproval: true,
        }),
      );
      const existsResult = executeScopedHandoff({
        proposal: conflictProposal,
        approval: conflictApproval,
        permission: fullGate(),
        git: localPort,
      });
      expect(existsResult.status).toBe("blocked");
      expect(existsResult.blocks.map((b) => b.code)).toEqual(["BRANCH_CONFLICT"]);
      expect(existsResult.blocks[0]?.message).toContain("already exists");

      const baseProposal = buildProposal(
        [{ command: "node --test test/button.test.mjs", status: "passed", exitCode: 0 }],
        { targetBranchName: "main", id: "c6-04-base-target" },
      );
      const baseApproval = requireApproval(
        approveHandoffProposal(baseProposal, {
          approvalId: "appr-branch-base",
          approver: "reviewer-1",
          explicitApproval: true,
        }),
      );
      const baseResult = executeScopedHandoff({
        proposal: baseProposal,
        approval: baseApproval,
        permission: fullGate(),
        git: localPort,
      });
      expect(baseResult.status).toBe("blocked");
      expect(baseResult.blocks.map((b) => b.code)).toEqual(["BRANCH_CONFLICT"]);
      expect(baseResult.blocks[0]?.message).toContain("equals base branch");
      expect(approval.approvedTargetBranch).toBe(targetBranch);
      proof.branchConflictTargetExists = {
        status: existsResult.status,
        blockCodes: existsResult.blocks.map((b) => b.code),
      };
      proof.branchConflictBaseBranch = {
        status: baseResult.status,
        blockCodes: baseResult.blocks.map((b) => b.code),
      };
      const deleted = git(fixtureRepo, ["branch", "-D", conflictBranch]);
      if (!deleted.ok) throw new Error(`branch cleanup failed: ${deleted.stderr}`);
    });

    it("blocks overwrite of human changes and preserves them", () => {
      const proposal = buildProposal([{ command: "node --test test/button.test.mjs", status: "passed", exitCode: 0 }]);
      const approval = requireApproval(
        approveHandoffProposal(proposal, {
          approvalId: "appr-human",
          approver: "reviewer-1",
          explicitApproval: true,
        }),
      );
      const humanContent = `${BUTTON_BASE}\n// human edit: keep this comment\n`;
      writeRepoFile(fixtureRepo, "src/components/Button.ts", humanContent);
      try {
        const localPort = createLocalGitPort(fixtureRepo);
        const result = executeScopedHandoff({
          proposal,
          approval,
          permission: fullGate(),
          git: localPort,
        });
        expect(result.status).toBe("blocked");
        expect(result.blocks.map((b) => b.code)).toEqual(["WOULD_OVERWRITE_HUMAN_CHANGES"]);
        expect(localPort.listBranches()).toEqual(["main"]);
        expect(fs.readFileSync(path.join(fixtureRepo, "src/components/Button.ts"), "utf8")).toBe(humanContent);
        proof.humanChanges = {
          status: result.status,
          blockCodes: result.blocks.map((b) => b.code),
          humanContentPreserved: true,
          branchCreated: localPort.listBranches().includes(targetBranch),
        };
      } finally {
        writeRepoFile(fixtureRepo, "src/components/Button.ts", BUTTON_BASE);
      }
      expect(createLocalGitPort(fixtureRepo).isWorktreeClean()).toBe(true);
    });

    it("never pushes when unauthorized and requires push permission", () => {
      const proposal = buildProposal([{ command: "node --test test/button.test.mjs", status: "passed", exitCode: 0 }]);
      const approvalNoPush = requireApproval(
        approveHandoffProposal(proposal, {
          approvalId: "appr-no-push",
          approver: "reviewer-1",
          explicitApproval: true,
          pushAuthorized: false,
        }),
      );
      const approvalPush = requireApproval(
        approveHandoffProposal(proposal, {
          approvalId: "appr-push",
          approver: "reviewer-1",
          explicitApproval: true,
          pushAuthorized: true,
        }),
      );
      const localPort = createLocalGitPort(fixtureRepo);
      const pushCalls: string[] = [];
      const countingPort: GitPort = {
        ...localPort,
        push: (branch) => {
          pushCalls.push(branch);
          return localPort.push(branch);
        },
      };
      const unauthorized = executeScopedHandoff({
        proposal,
        approval: approvalNoPush,
        permission: fullGate(),
        git: countingPort,
        request: { push: true },
      });
      expect(unauthorized.status).toBe("blocked");
      expect(unauthorized.blocks.map((b) => b.code)).toEqual(["PUSH_NOT_AUTHORIZED"]);
      expect(pushCalls).toEqual([]);

      const applyOnlyGate = createHandoffScopeGate({ actorId: "designer", scopes: [GIT_APPLY_SCOPE] });
      const deniedPush = executeScopedHandoff({
        proposal,
        approval: approvalPush,
        permission: applyOnlyGate,
        git: countingPort,
        request: { push: true },
      });
      expect(deniedPush.status).toBe("blocked");
      expect(deniedPush.blocks.map((b) => b.code)).toEqual(["PERMISSION_DENIED"]);
      expect(pushCalls).toEqual([]);
      expect(localPort.listBranches()).toEqual(["main"]);
      proof.pushNotAuthorized = {
        status: unauthorized.status,
        blockCodes: unauthorized.blocks.map((b) => b.code),
        pushCalls: pushCalls.length,
      };
      proof.pushPermissionDenied = {
        status: deniedPush.status,
        blockCodes: deniedPush.blocks.map((b) => b.code),
        pushCalls: pushCalls.length,
      };
    });

    it("applies the approved patch to the target branch and passes real tests in the temp repo", () => {
      const localPort = createLocalGitPort(fixtureRepo);
      const proposalDraft = buildProposal([]);

      // Preflight: clone the fixture repo, run base tests, apply the patch and run patched tests.
      const preflightDir = path.join(tmpRoot, "preflight");
      const clone = runCommand("git", ["clone", "-q", fixtureRepo, preflightDir], tmpRoot);
      expect(clone.ok).toBe(true);
      const baseRun = runCommand("node", ["--test", "--test-reporter=tap", "test/button.test.mjs"], preflightDir);
      expect(baseRun.ok).toBe(true);
      const baseSummary = parseNodeTestSummary(baseRun.stdout);
      expect(baseSummary).toMatchObject({ tests: 1, pass: 1, fail: 0 });
      proof.baseRun = {
        command: "node --test test/button.test.mjs",
        exitCode: baseRun.exitCode,
        ...baseSummary,
      };

      const applyPreflight = runCommand("git", ["apply", "--whitespace=nowarn", "-"], preflightDir, proposalDraft.patch);
      expect(applyPreflight.ok, applyPreflight.stderr).toBe(true);
      const preflightRun = runCommand("node", ["--test", "--test-reporter=tap", "test/button.test.mjs"], preflightDir);
      expect(preflightRun.ok, `${preflightRun.stdout}\n${preflightRun.stderr}`).toBe(true);
      const preflightSummary = parseNodeTestSummary(preflightRun.stdout);
      expect(preflightSummary).toMatchObject({ tests: 2, pass: 2, fail: 0 });
      proof.preflightRun = {
        command: "node --test test/button.test.mjs",
        exitCode: preflightRun.exitCode,
        ...preflightSummary,
      };
      fs.rmSync(preflightDir, { recursive: true, force: true });

      // Build the proposal with real test proof from the preflight run.
      const proposal = buildProposal([
        {
          command: "node --test test/button.test.mjs",
          status: "passed",
          exitCode: preflightRun.exitCode,
          outputTail: preflightRun.stdout.trim().split("\n").slice(-8).join("\n"),
        },
      ]);
      expect(proposal.patch).toBe(proposalDraft.patch);
      expect(proposal.patchDigest).toBe(proposalDraft.patchDigest);

      const approval = requireApproval(
        approveHandoffProposal(proposal, {
          approvalId: "appr-apply",
          approver: "reviewer-1",
          explicitApproval: true,
          pushAuthorized: false,
          now: "2026-12-19T00:00:00.000Z",
        }),
      );

      const result = executeScopedHandoff({
        proposal,
        approval,
        permission: createHandoffScopeGate({ actorId: "designer", scopes: [GIT_APPLY_SCOPE] }),
        git: localPort,
      });
      expect(result.status).toBe("applied");
      expect(result.blocks).toEqual([]);
      expect(result.pushed).toBe(false);
      expect(result.branch?.name).toBe(targetBranch);
      expect(result.branch?.baseCommit).toBe(secondCommit);
      expect(result.branch?.headCommit).toMatch(/^[0-9a-f]{40}$/);
      expect(result.branch?.headCommit).not.toBe(secondCommit);
      expect(result.appliedFiles).toEqual(["src/components/Button.ts", "test/button.test.mjs"]);
      expect(result.prStatus?.verified).toBe(false);
      expect(result.prStatus?.reportedFailure).toBe(true);
      expect(result.prStatus?.state).toBe("failed");

      // Verify the temp repo state on the approved target branch.
      expect(localPort.currentBranch()).toBe(targetBranch);
      expect(localPort.resolveRef("main")).toBe(secondCommit);
      expect(localPort.isWorktreeClean()).toBe(true);
      expect(localPort.readWorkingFile("src/components/Button.ts")).toBe(BUTTON_AFTER);
      expect(localPort.readWorkingFile("test/button.test.mjs")).toBe(TEST_AFTER);

      // Real build/test command in the temp repo on the patched branch.
      const appliedRun = runCommand("node", ["--test", "--test-reporter=tap", "test/button.test.mjs"], fixtureRepo);
      expect(appliedRun.ok, `${appliedRun.stdout}\n${appliedRun.stderr}`).toBe(true);
      const appliedSummary = parseNodeTestSummary(appliedRun.stdout);
      expect(appliedSummary).toMatchObject({ tests: 2, pass: 2, fail: 0 });
      proof.appliedRun = {
        command: "node --test test/button.test.mjs",
        exitCode: appliedRun.exitCode,
        ...appliedSummary,
      };
      proof.applied = {
        status: result.status,
        branchName: result.branch?.name ?? "",
        baseCommit: result.branch?.baseCommit ?? "",
        headCommit: result.branch?.headCommit ?? "",
        pushed: result.pushed,
        appliedFiles: result.appliedFiles ?? [],
        currentBranch: localPort.currentBranch(),
        mainUnchanged: localPort.resolveRef("main") === secondCommit,
        worktreeClean: localPort.isWorktreeClean(),
        prVerified: result.prStatus?.verified === true,
        prReportedFailure: result.prStatus?.reportedFailure === true,
      };
    });

    it("verifies PR status when available and reports failure otherwise", () => {
      const openPort: Pick<GitPort, "getPrStatus"> = {
        getPrStatus: (branch) => ({
          state: "open",
          url: `https://example.invalid/pr/${branch}`,
          detail: "stub PR open",
        }),
      };
      const openStatus = verifyHandoffPrStatus(openPort, targetBranch);
      expect(openStatus.verified).toBe(true);
      expect(openStatus.reportedFailure).toBe(false);
      expect(openStatus.state).toBe("open");
      expect(openStatus.url).toContain("example.invalid");
      proof.prStatusOpenVerified = openStatus.verified;

      const throwingPort: Pick<GitPort, "getPrStatus"> = {
        getPrStatus: () => {
          throw new Error("provider unavailable");
        },
      };
      const thrown = verifyHandoffPrStatus(throwingPort, targetBranch);
      expect(thrown.verified).toBe(false);
      expect(thrown.reportedFailure).toBe(true);
      expect(thrown.state).toBe("failed");
      expect(thrown.detail).toContain("provider unavailable");
      proof.prStatusThrownReportedFailure = thrown.reportedFailure;
    });
  });

  it("writes real C6-04 evidence files and README from test results", () => {
    expect(mappingEvidence).not.toBeNull();
    expect(proof.applied).toBeDefined();
    expect(proof.appliedRun).toBeDefined();
    expect(proof.baseRun).toBeDefined();
    expect(proof.preflightRun).toBeDefined();
    expect(proof.mappingRepoUnchanged).toBe(true);

    const manifest = mappingEvidence as MappingManifest;
    const mappingJson = {
      schema: manifest.schema,
      source:
        "throwaway git fixture repo under os.tmpdir() (React-like Button/Card components and exports); cleaned up after tests",
      ...toMappingEvidence(manifest),
    };
    const proofJson = {
      schema: "layouthero-c6-04-patch-and-ci-proof-v1",
      generatedAt: new Date().toISOString(),
      fixture: "throwaway git fixture repo under os.tmpdir() (React-like components and node:test suite); cleaned up after tests",
      fixtureCommits: { firstCommit, secondCommit },
      mappingRepoUnchanged: proof.mappingRepoUnchanged,
      permissionDeniedMapping: proof.permissionDeniedCalls,
      proposal: {
        taskId: "C6-04",
        baseBranch: "main",
        targetBranch,
        baseCommit: secondCommit,
        files: ["src/components/Button.ts", "test/button.test.mjs"],
        override:
          "Adds size prop to Button and a node:test check for data-size; generated unified diff applied with git apply.",
      },
      testRuns: {
        base: proof.baseRun,
        preflightPatched: proof.preflightRun,
        appliedBranch: proof.appliedRun,
      },
      blockingChecks: {
        permissionDenied: proof.permissionDenied,
        approvalRequired: proof.approvalRequired,
        approvalMismatch: proof.approvalMismatch,
        testsNotRun: proof.testsNotRun,
        testsFailed: proof.testsFailed,
        branchConflictTargetExists: proof.branchConflictTargetExists,
        branchConflictBaseBranch: proof.branchConflictBaseBranch,
        humanChanges: proof.humanChanges,
        pushNotAuthorized: proof.pushNotAuthorized,
        pushPermissionDenied: proof.pushPermissionDenied,
      },
      appliedHandoff: proof.applied,
      prStatus: {
        localPortVerified: proof.applied?.prVerified,
        localPortReportedFailure: proof.applied?.prReportedFailure,
        stubOpenPrVerified: proof.prStatusOpenVerified,
        thrownProviderReportedFailure: proof.prStatusThrownReportedFailure,
      },
      limits: [
        "No real GitHub PR, remote, or push was executed; the PR status check reports failure for the local port and was only verified against a stub provider.",
        "The repository fixture is a throwaway React-like fixture created under os.tmpdir(), not the LayoutHero repository and not a production React app.",
        "The fixture test runs with node --test using Node type stripping; no pnpm install or React dependency installation was run.",
        "UI views 63 and 65 are not wired or viewed; this evidence covers package-level logic and generated data only.",
        "The component mapper parses a documented subset of TypeScript/TSX exports and flat props interfaces; complex generics or external prop type imports are not resolved.",
      ],
    };

    fs.mkdirSync(evidenceDir, { recursive: true });
    const mappingPath = path.join(evidenceDir, "mapping-manifest.json");
    const proofPath = path.join(evidenceDir, "patch-and-ci-proof.json");
    fs.writeFileSync(mappingPath, JSON.stringify(mappingJson, null, 2) + "\n", "utf8");
    fs.writeFileSync(proofPath, JSON.stringify(proofJson, null, 2) + "\n", "utf8");

    const byStatus = (status: string): ValidatedComponentMapping[] =>
      manifest.mappings.filter((m) => m.validationStatus === status);
    const readme = `# C6-04 — Real component mapping and scoped Git handoff

Status: automated gate complete with a throwaway fixture repository. No real GitHub PR or push was executed. No tag, release, or beta claim is made.

## Scope

- Component mapping (M6-06 view 63): stable design IDs mapped to repository path/export/props with recorded commit/ref and validation status (\`valid\`, \`stale\`, \`missing\`, \`ambiguous\`).
- Read permission check (scope \`repo:read\`) runs before any repository read; denied requests return a blocked manifest with no mapping data and zero repository reads.
- Unmapped design IDs are listed explicitly (\`unmappedIds\`). Missing path, missing export, ambiguous symbol, duplicate mapping candidates, missing props and outdated commit/ref are flagged.
- The mapper is read-only: it never rewrites repository files or Git state.
- Scoped Git handoff (M6-06 view 65): deterministic unified diff generation, explicit approval bound to patch digest/target branch/base commit, and execution that blocks on permission denied, unapproved diff, tests not run, tests failed, branch conflict and human changes.
- No unauthorized push: push requires explicit request, approval \`pushAuthorized\`, and scope \`git:push\`. PR status is verified or reported as failed.

## Code

- \`packages/handoff/src/mapping.ts\` — component mapping manifest, permission gate, read-only repository access, export/props parser.
- \`packages/handoff/src/gitHandoff.ts\` — proposal/patch generation, approval binding, blocking checks, local Git port, PR status verification.
- \`packages/handoff/src/permissionTypes.ts\` — shared read-permission decision type.
- \`packages/handoff/src/index.ts\` — exports.
- Tests: \`packages/handoff/src/c6-04.test.ts\`.

## Mapping evidence (real results)

Generated into \`mapping-manifest.json\` from the temp fixture repository (\`main\` at \`${secondCommit}\`, first commit \`${firstCommit}\`):

- Design IDs: ${manifest.summary.designIds}; mapped: ${manifest.summary.mapped}; unmapped: ${manifest.summary.unmapped} (${manifest.unmappedIds.join(", ")}).
- Valid: ${manifest.summary.valid} (${byStatus("valid").map((m) => m.designId).join(", ")}).
- Stale: ${manifest.summary.stale} (${byStatus("stale").map((m) => m.designId).join(", ")}).
- Missing: ${manifest.summary.missing} (${byStatus("missing").map((m) => m.designId).join(", ")}).
- Ambiguous: ${manifest.summary.ambiguous} (${byStatus("ambiguous").map((m) => m.designId).join(", ")}).
- Permission denied probe: blocked, exposed=false, repository reads=${proof.permissionDeniedCalls?.readCalls ?? -1}, ref/commit reads=${proof.permissionDeniedCalls?.refCalls ?? -1}.
- Repository unchanged after mapping: ${proof.mappingRepoUnchanged ? "yes" : "no"} (file contents identical, git worktree clean, \`main\` unchanged).

## Patch and CI proof (real results)

Generated into \`patch-and-ci-proof.json\` from the temp fixture repository and cleaned up after tests:

- Base test run (\`${proof.baseRun?.command}\`): exit ${proof.baseRun?.exitCode}, tests ${proof.baseRun?.tests}, pass ${proof.baseRun?.pass}, fail ${proof.baseRun?.fail}.
- Preflight patched test run in a temp clone (\`${proof.preflightRun?.command}\`): exit ${proof.preflightRun?.exitCode}, tests ${proof.preflightRun?.tests}, pass ${proof.preflightRun?.pass}, fail ${proof.preflightRun?.fail}.
- Applied handoff: status=${proof.applied?.status}, branch=\`${proof.applied?.branchName}\`, base=${
      proof.applied?.baseCommit
    }, head=${proof.applied?.headCommit}; applied files: ${proof.applied?.appliedFiles.join(", ")}.
- Post-apply test run on the approved branch (\`${proof.appliedRun?.command}\`): exit ${proof.appliedRun?.exitCode}, tests ${proof.appliedRun?.tests}, pass ${proof.appliedRun?.pass}, fail ${proof.appliedRun?.fail}.
- Branch and repository checks: current branch \`${proof.applied?.currentBranch}\`; \`main\` unchanged=${proof.applied?.mainUnchanged ? "yes" : "no"}; worktree clean=${proof.applied?.worktreeClean ? "yes" : "no"}; pushed=${proof.applied?.pushed ? "yes" : "no"}.
- Blocking checks: permission denied=${proof.permissionDenied?.blockCodes.join(",")}; approval required=${proof.approvalRequired?.blockCodes.join(",")}; approval mismatch=${proof.approvalMismatch?.blockCodes.join(",")}; tests not run=${proof.testsNotRun?.blockCodes.join(",")}; tests failed=${proof.testsFailed?.blockCodes.join(",")}; branch conflict (target exists)=${proof.branchConflictTargetExists?.blockCodes.join(",")}; branch conflict (base branch)=${proof.branchConflictBaseBranch?.blockCodes.join(",")}; human changes=${proof.humanChanges?.blockCodes.join(",")} (human content preserved=${proof.humanChanges?.humanContentPreserved ? "yes" : "no"}); unauthorized push=${proof.pushNotAuthorized?.blockCodes.join(",")} (push calls=${proof.pushNotAuthorized?.pushCalls}); push scope denied=${proof.pushPermissionDenied?.blockCodes.join(",")} (push calls=${proof.pushPermissionDenied?.pushCalls}).
- PR status: local port verified=${proof.applied?.prVerified ? "yes" : "no"}, reported failure=${proof.applied?.prReportedFailure ? "yes" : "no"}; stub open PR verified=${proof.prStatusOpenVerified ? "yes" : "no"}; thrown provider reported failure=${proof.prStatusThrownReportedFailure ? "yes" : "no"}.

## Evidence files

- \`docs/acceptance/evidence/C6-04/mapping-manifest.json\`
- \`docs/acceptance/evidence/C6-04/patch-and-ci-proof.json\`
- \`docs/acceptance/evidence/C6-04/README.md\`

## Commands

\`pnpm --filter @layouthero/handoff run test\`
\`pnpm --filter @layouthero/handoff run lint\`

## Known limits

- No real GitHub PR, remote, or push was executed. The local Git port has no PR provider and reports the PR status check as failed; verification success was exercised with a stub provider only.
- The fixture repository is a throwaway React-like fixture created under \`os.tmpdir()\` and cleaned up after the tests. It is not the LayoutHero repository and not a production React application.
- Tests in the fixture run with \`node --test\` and Node type stripping. No \`pnpm install\` was run, inside or outside the fixture.
- UI views 63 and 65 are not wired or viewed; this evidence covers package-level logic and generated data only.
- The mapping parser supports a documented subset of TypeScript/TSX exports and flat props interfaces; complex generics, default-export aliases or externally imported prop types are not resolved.
- The fixture patch modifies \`src/components/Button.ts\` and \`test/button.test.mjs\`; the commit is created only in the temp fixture repository.
`;
    fs.writeFileSync(path.join(evidenceDir, "README.md"), readme, "utf8");
    expect(fs.existsSync(mappingPath)).toBe(true);
    expect(fs.existsSync(proofPath)).toBe(true);
    expect(fs.existsSync(path.join(evidenceDir, "README.md"))).toBe(true);
  });
});
