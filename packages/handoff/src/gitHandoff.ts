// Scoped Git handoff — C6-04 (M6-06, view 65).
// Pure diff/patch generation, explicit approval binding, blocking checks and
// local Git port. Never pushes without explicit approval and push scope.
import { createHash } from "node:crypto";
import { execFileSync } from "node:child_process";
import fs from "node:fs";
import path from "node:path";
import { isSafeRepoPath } from "./mapping";

export const GIT_APPLY_SCOPE = "git:apply";
export const GIT_PUSH_SCOPE = "git:push";

export interface HandoffPermissionDecision {
  ok: true;
}

export type HandoffPermissionResult = HandoffPermissionDecision | { ok: false; reason: string };

export interface HandoffPermissionGate {
  check(scope: string, resource: string): HandoffPermissionResult;
}

/** Explicit scope gate; deny by default. */
export function createHandoffScopeGate(options: {
  actorId: string;
  scopes: readonly string[];
}): HandoffPermissionGate {
  return {
    check(scope: string, _resource: string): HandoffPermissionResult {
      if (!options.scopes.includes(scope)) {
        return { ok: false, reason: `actor '${options.actorId}' lacks scope '${scope}'` };
      }
      return { ok: true };
    },
  };
}

export interface HandoffFileChange {
  path: string;
  /** Expected repository content before the change; null for a new file. */
  before: string | null;
  after: string;
}

export interface HandoffTestProof {
  command: string;
  status: "not-run" | "passed" | "failed";
  exitCode?: number;
  outputTail?: string;
}

export interface HandoffProposal {
  id: string;
  taskId: string;
  baseBranch: string;
  baseCommit: string;
  targetBranch: string;
  files: HandoffFileChange[];
  patch: string;
  patchDigest: string;
  commitMessage: string;
  tests: HandoffTestProof[];
}

export interface CreateHandoffProposalInput {
  id: string;
  taskId: string;
  baseBranch: string;
  baseCommit: string;
  targetBranch: string;
  files: HandoffFileChange[];
  tests?: HandoffTestProof[];
  commitMessage?: string;
}

export interface HandoffApproval {
  approvalId: string;
  approver: string;
  explicitApproval: true;
  approvedAt: string;
  approvedPatchDigest: string;
  approvedTargetBranch: string;
  approvedBaseCommit: string;
  pushAuthorized: boolean;
}

export type HandoffBlockCode =
  | "INVALID_REQUEST"
  | "PERMISSION_DENIED"
  | "APPROVAL_REQUIRED"
  | "APPROVAL_MISMATCH"
  | "PATCH_DIGEST_MISMATCH"
  | "TESTS_NOT_RUN"
  | "TESTS_FAILED"
  | "BRANCH_CONFLICT"
  | "WORKTREE_DIRTY"
  | "WOULD_OVERWRITE_HUMAN_CHANGES"
  | "PUSH_NOT_AUTHORIZED"
  | "BRANCH_CREATE_FAILED"
  | "PATCH_APPLY_FAILED"
  | "APPLY_VERIFICATION_FAILED"
  | "COMMIT_FAILED"
  | "PUSH_FAILED";

export interface HandoffBlock {
  code: HandoffBlockCode;
  message: string;
}

export interface GitPortResult {
  ok: boolean;
  error?: string;
}

export interface GitCommitPortResult extends GitPortResult {
  commit?: string;
}

export interface GitPrStatus {
  state: "open" | "merged" | "closed" | "none" | "failed";
  url?: string;
  detail?: string;
}

export interface GitPort {
  currentBranch(): string;
  resolveRef(ref: string): string | null;
  listBranches(): string[];
  isWorktreeClean(): boolean;
  readWorkingFile(relPath: string): string | null;
  createBranch(branch: string, atCommit: string): GitPortResult;
  applyPatch(patch: string): GitPortResult;
  commit(message: string): GitCommitPortResult;
  push(branch: string): GitPortResult;
  getPrStatus(branch: string): GitPrStatus;
}

export interface PrStatusVerification {
  verified: boolean;
  state: GitPrStatus["state"];
  branch: string;
  url?: string;
  detail: string;
  reportedFailure: boolean;
}

export interface HandoffExecutionRequest {
  push?: boolean;
  verifyPrStatus?: boolean;
  resourceId?: string;
}

export interface HandoffExecutionInput {
  proposal: HandoffProposal;
  approval?: HandoffApproval;
  permission: HandoffPermissionGate;
  git: GitPort;
  request?: HandoffExecutionRequest;
}

export interface HandoffExecutionResult {
  status: "applied" | "blocked" | "failed";
  blocks: HandoffBlock[];
  approvalId?: string;
  patchDigest?: string;
  branch?: { name: string; baseCommit: string; headCommit?: string };
  appliedFiles?: string[];
  pushed: boolean;
  prStatus?: PrStatusVerification;
}

function hashPatch(patch: string): string {
  return createHash("sha256").update(patch, "utf8").digest("hex");
}

export function isSafeBranchName(branch: string): boolean {
  if (!branch || branch.startsWith("-") || branch.endsWith("/") || branch.startsWith("/")) {
    return false;
  }
  if (branch.includes("..") || branch.includes("//") || branch.includes("\\") || branch.includes(" ")) {
    return false;
  }
  if (branch.endsWith(".lock") || branch.endsWith(".")) return false;
  return /^[A-Za-z0-9._/-]+$/.test(branch);
}

function splitLines(text: string): string[] {
  if (text === "") return [];
  const normalized = text.replaceAll("\r\n", "\n");
  const lines = normalized.split("\n");
  if (lines[lines.length - 1] === "") lines.pop();
  return lines;
}

interface DiffOp {
  type: " " | "-" | "+";
  line: string;
}

function computeLineOps(a: string[], b: string[]): DiffOp[] {
  const n = a.length;
  const m = b.length;
  const dp: number[][] = Array.from({ length: n + 1 }, () => new Array<number>(m + 1).fill(0));
  for (let i = n - 1; i >= 0; i--) {
    for (let j = m - 1; j >= 0; j--) {
      dp[i]![j] = a[i] === b[j] ? dp[i + 1]![j + 1]! + 1 : Math.max(dp[i + 1]![j]!, dp[i]![j + 1]!);
    }
  }
  const ops: DiffOp[] = [];
  let i = 0;
  let j = 0;
  while (i < n && j < m) {
    if (a[i] === b[j]) {
      ops.push({ type: " ", line: a[i]! });
      i += 1;
      j += 1;
    } else if (dp[i + 1]![j]! >= dp[i]![j + 1]!) {
      ops.push({ type: "-", line: a[i]! });
      i += 1;
    } else {
      ops.push({ type: "+", line: b[j]! });
      j += 1;
    }
  }
  while (i < n) {
    ops.push({ type: "-", line: a[i]! });
    i += 1;
  }
  while (j < m) {
    ops.push({ type: "+", line: b[j]! });
    j += 1;
  }
  return ops;
}

interface HunkRange {
  start: number;
  end: number;
}

function buildHunks(ops: DiffOp[], context = 3): Array<{ header: string; lines: string[] }> {
  const changeIndices: number[] = [];
  for (let idx = 0; idx < ops.length; idx++) {
    if (ops[idx]!.type !== " ") changeIndices.push(idx);
  }
  if (changeIndices.length === 0) return [];
  const ranges: HunkRange[] = [];
  for (const idx of changeIndices) {
    const start = Math.max(0, idx - context);
    const end = Math.min(ops.length, idx + context + 1);
    const last = ranges[ranges.length - 1];
    if (last && start <= last.end) {
      last.end = Math.max(last.end, end);
    } else {
      ranges.push({ start, end });
    }
  }
  const hunks: Array<{ header: string; lines: string[] }> = [];
  for (const range of ranges) {
    let oldBefore = 0;
    let newBefore = 0;
    for (let idx = 0; idx < range.start; idx++) {
      if (ops[idx]!.type !== "+") oldBefore += 1;
      if (ops[idx]!.type !== "-") newBefore += 1;
    }
    let oldCount = 0;
    let newCount = 0;
    const lines: string[] = [];
    for (let idx = range.start; idx < range.end; idx++) {
      const op = ops[idx]!;
      if (op.type !== "+") oldCount += 1;
      if (op.type !== "-") newCount += 1;
      lines.push(`${op.type}${op.line}`);
    }
    const oldStart = oldCount === 0 ? oldBefore : oldBefore + 1;
    const newStart = newCount === 0 ? newBefore : newBefore + 1;
    hunks.push({
      header: `@@ -${oldStart},${oldCount} +${newStart},${newCount} @@`,
      lines,
    });
  }
  return hunks;
}

function filePatch(change: HandoffFileChange): string {
  const parts: string[] = [];
  parts.push(`diff --git a/${change.path} b/${change.path}`);
  if (change.before === null) {
    parts.push("new file mode 100644");
    const afterLines = splitLines(change.after);
    parts.push("--- /dev/null");
    parts.push(`+++ b/${change.path}`);
    parts.push(`@@ -0,0 +1,${afterLines.length} @@`);
    for (const line of afterLines) parts.push(`+${line}`);
    return parts.join("\n") + "\n";
  }
  const beforeLines = splitLines(change.before);
  const afterLines = splitLines(change.after);
  const ops = computeLineOps(beforeLines, afterLines);
  const hunks = buildHunks(ops);
  if (hunks.length === 0) return "";
  parts.push(`--- a/${change.path}`);
  parts.push(`+++ b/${change.path}`);
  for (const hunk of hunks) {
    parts.push(hunk.header);
    parts.push(...hunk.lines);
  }
  return parts.join("\n") + "\n";
}

/** Generate a deterministic unified diff for the proposed file changes. */
export function generateUnifiedPatch(files: readonly HandoffFileChange[]): string {
  return files.map(filePatch).filter((part) => part.length > 0).join("");
}

export function patchDigest(patch: string): string {
  return hashPatch(patch);
}

export function createHandoffProposal(input: CreateHandoffProposalInput): HandoffProposal {
  if (!input.id.trim() || !input.taskId.trim()) {
    throw new Error("Proposal id and taskId are required.");
  }
  if (!isSafeBranchName(input.baseBranch) || !isSafeBranchName(input.targetBranch)) {
    throw new Error("Base and target branch names must be safe branch names.");
  }
  if (!input.baseCommit.trim()) throw new Error("baseCommit is required.");
  if (input.files.length === 0) throw new Error("At least one file change is required.");
  const seen = new Set<string>();
  for (const file of input.files) {
    if (!isSafeRepoPath(file.path)) {
      throw new Error(`Unsafe repository path in proposal: '${file.path}'.`);
    }
    if (seen.has(file.path)) {
      throw new Error(`Duplicate file path in proposal: '${file.path}'.`);
    }
    seen.add(file.path);
    if (file.before === null && file.after.length === 0) {
      throw new Error(`New file '${file.path}' has no content.`);
    }
  }
  const patch = generateUnifiedPatch(input.files);
  if (patch.length === 0) throw new Error("Proposal diff is empty.");
  return {
    id: input.id,
    taskId: input.taskId,
    baseBranch: input.baseBranch,
    baseCommit: input.baseCommit,
    targetBranch: input.targetBranch,
    files: input.files.map((f) => ({ ...f })),
    patch,
    patchDigest: hashPatch(patch),
    commitMessage: input.commitMessage ?? `handoff(${input.taskId}): ${input.id}`,
    tests: (input.tests ?? []).map((t) => ({ ...t })),
  };
}

export type ApproveHandoffResult =
  | { ok: true; approval: HandoffApproval }
  | { ok: false; code: "APPROVER_REQUIRED" | "EXPLICIT_APPROVAL_REQUIRED"; message: string };

export interface ApproveHandoffInput {
  approvalId: string;
  approver: string;
  explicitApproval: boolean;
  pushAuthorized?: boolean;
  now?: string;
}

/** Bind an approval to one patch digest, target branch and base commit. */
export function approveHandoffProposal(
  proposal: HandoffProposal,
  input: ApproveHandoffInput,
): ApproveHandoffResult {
  if (!input.approver.trim()) {
    return { ok: false, code: "APPROVER_REQUIRED", message: "Approval requires a non-empty approver." };
  }
  if (input.explicitApproval !== true) {
    return {
      ok: false,
      code: "EXPLICIT_APPROVAL_REQUIRED",
      message: "Approval requires explicitApproval: true.",
    };
  }
  return {
    ok: true,
    approval: {
      approvalId: input.approvalId,
      approver: input.approver.trim(),
      explicitApproval: true,
      approvedAt: input.now ?? new Date().toISOString(),
      approvedPatchDigest: proposal.patchDigest,
      approvedTargetBranch: proposal.targetBranch,
      approvedBaseCommit: proposal.baseCommit,
      pushAuthorized: input.pushAuthorized === true,
    },
  };
}

export function verifyHandoffPrStatus(
  port: Pick<GitPort, "getPrStatus">,
  branch: string,
): PrStatusVerification {
  try {
    const status = port.getPrStatus(branch);
    if (status.state === "open" || status.state === "merged") {
      return {
        verified: true,
        state: status.state,
        branch,
        ...(status.url !== undefined ? { url: status.url } : {}),
        detail: status.detail ?? `PR status ${status.state}`,
        reportedFailure: false,
      };
    }
    return {
      verified: false,
      state: status.state,
      branch,
      ...(status.url !== undefined ? { url: status.url } : {}),
      detail:
        status.detail ??
        (status.state === "failed"
          ? "PR status check failed."
          : `No verified PR found for branch (state: ${status.state}).`),
      reportedFailure: true,
    };
  } catch (err) {
    const message = err instanceof Error ? err.message : String(err);
    return {
      verified: false,
      state: "failed",
      branch,
      detail: `PR status check failed: ${message}`,
      reportedFailure: true,
    };
  }
}

function blocked(
  blocks: HandoffBlock[],
  extra: Partial<HandoffExecutionResult> = {},
): HandoffExecutionResult {
  return { status: "blocked", blocks, pushed: false, ...extra };
}

/**
 * Execute a scoped handoff. All checks run before any mutation:
 * permission, explicit approval, patch binding, tests, branch state and
 * human changes. Push happens only when explicitly requested, approved and
 * permitted. PR status is verified or reported as failed.
 */
export function executeScopedHandoff(input: HandoffExecutionInput): HandoffExecutionResult {
  const { proposal, approval, permission, git } = input;
  const request = input.request ?? {};
  const resource = request.resourceId ?? "repository";

  // 1. Permission check.
  const applyDecision = permission.check(GIT_APPLY_SCOPE, resource);
  if (!applyDecision.ok) {
    return blocked([{ code: "PERMISSION_DENIED", message: applyDecision.reason }], {
      patchDigest: proposal.patchDigest,
    });
  }
  if (request.push === true) {
    const pushDecision = permission.check(GIT_PUSH_SCOPE, resource);
    if (!pushDecision.ok) {
      return blocked([{ code: "PERMISSION_DENIED", message: pushDecision.reason }], {
        patchDigest: proposal.patchDigest,
      });
    }
  }

  // 2. Explicit approval.
  if (!approval || approval.explicitApproval !== true || !approval.approver.trim()) {
    return blocked(
      [
        {
          code: "APPROVAL_REQUIRED",
          message: "Explicit approval is required before applying a handoff diff.",
        },
      ],
      { patchDigest: proposal.patchDigest },
    );
  }

  // 3. Patch and approval binding.
  if (hashPatch(proposal.patch) !== proposal.patchDigest) {
    return blocked(
      [
        {
          code: "PATCH_DIGEST_MISMATCH",
          message: "Proposal patch digest does not match proposal.patch.",
        },
      ],
      { approvalId: approval.approvalId },
    );
  }
  const mismatchReasons: string[] = [];
  if (approval.approvedPatchDigest !== proposal.patchDigest) {
    mismatchReasons.push("approved patch digest does not match the proposal diff");
  }
  if (approval.approvedTargetBranch !== proposal.targetBranch) {
    mismatchReasons.push("approved target branch does not match the proposal target branch");
  }
  if (approval.approvedBaseCommit !== proposal.baseCommit) {
    mismatchReasons.push("approved base commit does not match the proposal base commit");
  }
  if (mismatchReasons.length > 0) {
    return blocked(
      [
        {
          code: "APPROVAL_MISMATCH",
          message: `Unapproved diff or target: ${mismatchReasons.join("; ")}.`,
        },
      ],
      { approvalId: approval.approvalId, patchDigest: proposal.patchDigest },
    );
  }

  // 4. Tests must have run and passed.
  const relevantTests = proposal.tests;
  if (relevantTests.length === 0 || relevantTests.some((t) => t.status === "not-run")) {
    return blocked(
      [
        {
          code: "TESTS_NOT_RUN",
          message: "Tests were not run for this proposal; run tests before Git handoff.",
        },
      ],
      { approvalId: approval.approvalId, patchDigest: proposal.patchDigest },
    );
  }
  if (relevantTests.some((t) => t.status === "failed")) {
    return blocked(
      [
        {
          code: "TESTS_FAILED",
          message: "Proposal tests failed; fix failures before Git handoff.",
        },
      ],
      { approvalId: approval.approvalId, patchDigest: proposal.patchDigest },
    );
  }
  if (!relevantTests.some((t) => t.status === "passed")) {
    return blocked(
      [
        {
          code: "TESTS_NOT_RUN",
          message: "No passed test proof is attached to this proposal.",
        },
      ],
      { approvalId: approval.approvalId, patchDigest: proposal.patchDigest },
    );
  }

  // 5. Push authorization is checked before any mutation.
  if (request.push === true && approval.pushAuthorized !== true) {
    return blocked(
      [
        {
          code: "PUSH_NOT_AUTHORIZED",
          message: "Push was requested but the approval does not authorize push.",
        },
      ],
      { approvalId: approval.approvalId, patchDigest: proposal.patchDigest },
    );
  }

  // 6. Branch state checks.
  const branchConflicts: string[] = [];
  if (proposal.targetBranch === proposal.baseBranch) {
    branchConflicts.push("target branch equals base branch");
  }
  const branches = git.listBranches();
  if (branches.includes(proposal.targetBranch)) {
    branchConflicts.push(`target branch '${proposal.targetBranch}' already exists`);
  }
  const baseTip = git.resolveRef(proposal.baseBranch);
  if (baseTip !== proposal.baseCommit) {
    branchConflicts.push(
      `base branch '${proposal.baseBranch}' is at '${baseTip ?? "missing"}' but proposal expects '${proposal.baseCommit}'`,
    );
  }
  const head = git.resolveRef("HEAD");
  if (head !== proposal.baseCommit) {
    branchConflicts.push(
      `repository HEAD is at '${head ?? "missing"}' but proposal expects '${proposal.baseCommit}'`,
    );
  }
  if (branchConflicts.length > 0) {
    return blocked(
      [{ code: "BRANCH_CONFLICT", message: branchConflicts.join("; ") + "." }],
      { approvalId: approval.approvalId, patchDigest: proposal.patchDigest },
    );
  }

  // 7. Human changes and clean worktree checks.
  if (!git.isWorktreeClean()) {
    const fileConflicts: string[] = [];
    for (const change of proposal.files) {
      const current = git.readWorkingFile(change.path);
      if (change.before === null) {
        if (current !== null) fileConflicts.push(`${change.path} already exists`);
      } else if (current !== change.before) {
        fileConflicts.push(`${change.path} differs from the proposal base`);
      }
    }
    if (fileConflicts.length > 0) {
      return blocked(
        [
          {
            code: "WOULD_OVERWRITE_HUMAN_CHANGES",
            message: `Refusing to overwrite human changes: ${fileConflicts.join("; ")}.`,
          },
        ],
        { approvalId: approval.approvalId, patchDigest: proposal.patchDigest },
      );
    }
    return blocked(
      [
        {
          code: "WORKTREE_DIRTY",
          message: "Working tree has uncommitted changes; clean it before scoped handoff.",
        },
      ],
      { approvalId: approval.approvalId, patchDigest: proposal.patchDigest },
    );
  }
  for (const change of proposal.files) {
    const current = git.readWorkingFile(change.path);
    const expected = change.before;
    if (current !== expected) {
      return blocked(
        [
          {
            code: "WOULD_OVERWRITE_HUMAN_CHANGES",
            message: `Refusing to overwrite human changes: '${change.path}' does not match the proposal base.`,
          },
        ],
        { approvalId: approval.approvalId, patchDigest: proposal.patchDigest },
      );
    }
  }

  // 8. Apply: create target branch, apply patch, verify and commit.
  const created = git.createBranch(proposal.targetBranch, proposal.baseCommit);
  if (!created.ok) {
    return {
      status: "failed",
      blocks: [
        {
          code: "BRANCH_CREATE_FAILED",
          message: created.error ?? `Could not create branch '${proposal.targetBranch}'.`,
        },
      ],
      approvalId: approval.approvalId,
      patchDigest: proposal.patchDigest,
      pushed: false,
    };
  }
  const applied = git.applyPatch(proposal.patch);
  if (!applied.ok) {
    return {
      status: "failed",
      blocks: [
        {
          code: "PATCH_APPLY_FAILED",
          message: applied.error ?? "Patch application failed.",
        },
      ],
      approvalId: approval.approvalId,
      patchDigest: proposal.patchDigest,
      branch: { name: proposal.targetBranch, baseCommit: proposal.baseCommit },
      pushed: false,
    };
  }
  for (const change of proposal.files) {
    const actual = git.readWorkingFile(change.path);
    if (actual !== change.after) {
      return {
        status: "failed",
        blocks: [
          {
            code: "APPLY_VERIFICATION_FAILED",
            message: `Applied content of '${change.path}' does not match the approved diff.`,
          },
        ],
        approvalId: approval.approvalId,
        patchDigest: proposal.patchDigest,
        branch: { name: proposal.targetBranch, baseCommit: proposal.baseCommit },
        pushed: false,
      };
    }
  }
  const committed = git.commit(proposal.commitMessage);
  if (!committed.ok) {
    return {
      status: "failed",
      blocks: [
        {
          code: "COMMIT_FAILED",
          message: committed.error ?? "Commit failed after applying the approved patch.",
        },
      ],
      approvalId: approval.approvalId,
      patchDigest: proposal.patchDigest,
      branch: { name: proposal.targetBranch, baseCommit: proposal.baseCommit },
      pushed: false,
    };
  }

  const appliedFiles = proposal.files.map((f) => f.path);
  let pushed = false;
  if (request.push === true) {
    const pushResult = git.push(proposal.targetBranch);
    if (!pushResult.ok) {
      return {
        status: "failed",
        blocks: [
          {
            code: "PUSH_FAILED",
            message: pushResult.error ?? "Push failed.",
          },
        ],
        approvalId: approval.approvalId,
        patchDigest: proposal.patchDigest,
        branch: {
          name: proposal.targetBranch,
          baseCommit: proposal.baseCommit,
          ...(committed.commit !== undefined ? { headCommit: committed.commit } : {}),
        },
        appliedFiles,
        pushed: false,
      };
    }
    pushed = true;
  }

  const result: HandoffExecutionResult = {
    status: "applied",
    blocks: [],
    approvalId: approval.approvalId,
    patchDigest: proposal.patchDigest,
    branch: {
      name: proposal.targetBranch,
      baseCommit: proposal.baseCommit,
      ...(committed.commit !== undefined ? { headCommit: committed.commit } : {}),
    },
    appliedFiles,
    pushed,
  };
  if (request.verifyPrStatus !== false) {
    result.prStatus = verifyHandoffPrStatus(git, proposal.targetBranch);
  }
  return result;
}

function runGit(repoDir: string, args: string[], input?: string): { ok: boolean; stdout: string; error: string } {
  try {
    const stdout = execFileSync("git", ["-C", repoDir, ...args], {
      encoding: "utf8",
      input,
      stdio: ["pipe", "pipe", "pipe"],
      maxBuffer: 16 * 1024 * 1024,
    });
    return { ok: true, stdout: stdout.trim(), error: "" };
  } catch (err) {
    const e = err as { stderr?: string | Buffer; message?: string };
    const stderr = typeof e.stderr === "string" ? e.stderr : e.stderr ? e.stderr.toString("utf8") : "";
    return { ok: false, stdout: "", error: (stderr.trim() || e.message || "git command failed").trim() };
  }
}

function isSafeRef(ref: string): boolean {
  return ref.length > 0 && !ref.startsWith("-") && !/\s/.test(ref) && !ref.includes("\0");
}

/** Local Git CLI port scoped to one explicit repository directory. */
export function createLocalGitPort(repoDir: string): GitPort {
  const root = path.resolve(repoDir);
  return {
    currentBranch(): string {
      const result = runGit(root, ["rev-parse", "--abbrev-ref", "HEAD"]);
      return result.ok ? result.stdout : "";
    },
    resolveRef(ref: string): string | null {
      if (!isSafeRef(ref)) return null;
      const result = runGit(root, ["rev-parse", "--verify", `${ref}^{commit}`]);
      return result.ok && result.stdout ? result.stdout : null;
    },
    listBranches(): string[] {
      const result = runGit(root, ["for-each-ref", "--format=%(refname:short)", "refs/heads"]);
      if (!result.ok) return [];
      return result.stdout
        .split("\n")
        .map((line) => line.trim())
        .filter((line) => line.length > 0);
    },
    isWorktreeClean(): boolean {
      const result = runGit(root, ["status", "--porcelain"]);
      return result.ok && result.stdout === "";
    },
    readWorkingFile(relPath: string): string | null {
      if (!isSafeRepoPath(relPath)) return null;
      const abs = path.resolve(root, relPath);
      if (abs !== root && !abs.startsWith(root + path.sep)) return null;
      try {
        return fs.readFileSync(abs, "utf8");
      } catch {
        return null;
      }
    },
    createBranch(branch: string, atCommit: string): GitPortResult {
      if (!isSafeBranchName(branch) || !isSafeRef(atCommit)) {
        return { ok: false, error: "Invalid branch name or commit." };
      }
      const result = runGit(root, ["checkout", "-b", branch, atCommit]);
      return result.ok ? { ok: true } : { ok: false, error: result.error };
    },
    applyPatch(patch: string): GitPortResult {
      const result = runGit(root, ["apply", "--whitespace=nowarn", "-"], patch);
      return result.ok ? { ok: true } : { ok: false, error: result.error };
    },
    commit(message: string): GitCommitPortResult {
      const add = runGit(root, ["add", "-A"]);
      if (!add.ok) return { ok: false, error: add.error };
      const commit = runGit(root, ["commit", "-m", message]);
      if (!commit.ok) return { ok: false, error: commit.error };
      const head = runGit(root, ["rev-parse", "HEAD"]);
      return head.ok && head.stdout ? { ok: true, commit: head.stdout } : { ok: true };
    },
    push(branch: string): GitPortResult {
      if (!isSafeBranchName(branch)) return { ok: false, error: "Invalid branch name." };
      const result = runGit(root, ["push", "-u", "origin", branch]);
      return result.ok ? { ok: true } : { ok: false, error: result.error };
    },
    getPrStatus(_branch: string): GitPrStatus {
      return {
        state: "failed",
        detail: "No PR provider configured for local Git port (no GitHub PR was created).",
      };
    },
  };
}
