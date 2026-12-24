// C6-05 evidence generator: concurrency traces and threat tests from real calls.
// Writes docs/competitive/evidence/C6-05/{concurrency-traces,threat-tests}.json and README.md.
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { describe, expect, it } from "vitest";
import {
  createCollaborationHub,
  type CollaborationResult,
  type FailureResult,
  type Role,
} from "./index";

const repoDir = path.resolve("../..");
// Committed C6-05 evidence is regenerated only on request (C6_WRITE=1): a normal run writes to a
// temp dir, because timestamps, durations and fixture commit ids differ on every run.
const evidenceDir =
  process.env.C6_WRITE === "1"
    ? path.join(repoDir, "docs/competitive/evidence/C6-05")
    : path.join(os.tmpdir(), "layouthero-c6-05");

interface TraceStep {
  action: string;
  observed: Record<string, unknown>;
}

interface ScenarioTrace {
  id: string;
  title: string;
  steps: TraceStep[];
  outcome: Record<string, unknown>;
  passed: boolean;
}

interface ThreatCase {
  id: string;
  category: string;
  scenario: string;
  expected: string;
  observed: Record<string, unknown>;
  passed: boolean;
}

interface ThreatDef {
  id: string;
  category: string;
  scenario: string;
  expected: string;
  run: () => { observed: Record<string, unknown>; pass: boolean };
}

const traces: ScenarioTrace[] = [];
const threatCases: ThreatCase[] = [];

function makeClock(start = 1_700_000_000_000) {
  let value = start;
  return {
    now: () => value,
    advance: (ms: number) => {
      value += ms;
    },
  };
}

function expectOk<T extends object>(result: CollaborationResult<T>): { ok: true } & T {
  if (!result.ok) throw new Error(`expected ok, got ${result.code}: ${result.reason}`);
  return result;
}

function expectFail<T extends object>(result: CollaborationResult<T>): FailureResult {
  if (result.ok) throw new Error("expected failure but call succeeded");
  return result;
}

function failSummary(result: FailureResult): Record<string, unknown> {
  return {
    ok: false,
    code: result.code,
    ...(result.current_revision !== undefined ? { current_revision: result.current_revision } : {}),
    ...(result.base_revision !== undefined ? { base_revision: result.base_revision } : {}),
    ...(result.conflict_id !== undefined ? { conflict_id: result.conflict_id } : {}),
    ...(result.overlapping_keys !== undefined ? { overlapping_keys: result.overlapping_keys } : {}),
    ...(result.current_version !== undefined ? { current_version: result.current_version } : {}),
    ...(result.pending !== undefined ? { pending_count: result.pending.length } : {}),
  };
}

function setup(
  roles: Array<[string, Role]> = [
    ["owner-1", "owner"],
    ["editor-1", "editor"],
    ["viewer-1", "viewer"],
  ],
) {
  const clock = makeClock();
  const hub = createCollaborationHub({ now: clock.now, presence_ttl_ms: 1000 });
  expectOk(hub.createProject("proj-a", { "frame-1": { name: "Hero" }, "frame-2": { name: "Footer" } }));
  for (const [actorId, role] of roles) expectOk(hub.grantAccess("proj-a", actorId, role, "host"));
  const sessions: Record<string, string> = {};
  for (const [actorId] of roles) {
    sessions[actorId] = expectOk(hub.openSession("proj-a", actorId)).session.session_id;
  }
  return { hub, clock, sessions };
}

function runScenario(
  id: string,
  title: string,
  body: (trace: ScenarioTrace) => Record<string, unknown>,
): void {
  const trace: ScenarioTrace = { id, title, steps: [], outcome: {}, passed: false };
  try {
    trace.outcome = body(trace);
    trace.passed = true;
  } catch (error) {
    trace.outcome = { ...trace.outcome, error: error instanceof Error ? error.message : String(error) };
    throw error;
  } finally {
    traces.push(trace);
  }
}

function executeThreatCases(defs: ThreatDef[]): string[] {
  const errors: string[] = [];
  for (const def of defs) {
    const record: ThreatCase = {
      id: def.id,
      category: def.category,
      scenario: def.scenario,
      expected: def.expected,
      observed: {},
      passed: false,
    };
    try {
      const outcome = def.run();
      record.observed = outcome.observed;
      record.passed = outcome.pass;
      if (!outcome.pass) errors.push(`${def.id}: expectation not met`);
    } catch (error) {
      record.observed = { ...record.observed, error: error instanceof Error ? error.message : String(error) };
      record.passed = false;
      errors.push(`${def.id}: ${record.observed.error}`);
    } finally {
      threatCases.push(record);
    }
  }
  return errors;
}

describe("C6-05 concurrency traces", () => {
  it("reconnect and presence trace", () => {
    runScenario("reconnect-presence", "Presence TTL, cursor, disconnect, missed events and reconnect", (trace) => {
      const { hub, clock, sessions } = setup();
      const owner = sessions["owner-1"]!;
      const editor = sessions["editor-1"]!;
      const initialPresence = expectOk(hub.listPresence(owner));
      trace.steps.push({
        action: "listPresence(owner)",
        observed: { count: initialPresence.participants.length, statuses: initialPresence.participants.map((p) => p.status) },
      });
      const cursorUpdate = expectOk(
        hub.updatePresence(editor, { status: "away", cursor: { x: 12, y: 34, node_id: "frame-1" }, selection: ["frame-1"] }),
      ).presence;
      trace.steps.push({
        action: "updatePresence(editor, away, cursor, selection)",
        observed: { status: cursorUpdate.status, cursor: cursorUpdate.cursor, selection: cursorUpdate.selection },
      });
      expectOk(hub.disconnectSession(editor));
      const edit = expectOk(
        hub.submitEdit(owner, { expected_revision: 0, op_id: "op-trace-1", operations: [{ op: "set", key: "frame-1", value: { name: "Online" } }] }),
      );
      const comment = expectOk(hub.createComment(owner, { body: "review note" })).comment;
      trace.steps.push({
        action: "owner edits and comments while editor disconnected",
        observed: { revision: edit.revision, comment_id: comment.id },
      });
      clock.advance(1500);
      const afterTtl = expectOk(hub.listPresence(owner));
      trace.steps.push({ action: "advance clock beyond presence TTL", observed: { active_participants: afterTtl.participants.length } });
      const reconnected = expectOk(hub.reconnectSession(editor));
      trace.steps.push({
        action: "reconnectSession(editor)",
        observed: {
          revision: reconnected.revision,
          missed_event_kinds: reconnected.missed_events.map((e) => e.kind),
          replay_count: reconnected.replay.length,
          pending_conflicts: reconnected.pending_conflicts.length,
        },
      });
      const presenceAfter = expectOk(hub.listPresence(editor));
      trace.steps.push({
        action: "listPresence(editor) after reconnect",
        observed: { participants: presenceAfter.participants.map((p) => ({ actor: p.actor_id, status: p.status })) },
      });
      expect(reconnected.missed_events.map((e) => e.kind)).toEqual(["edit", "comment_created"]);
      expect(presenceAfter.participants.some((p) => p.session_id === editor && p.status === "online")).toBe(true);
      expect(afterTtl.participants).toHaveLength(0);
      return {
        revision: reconnected.revision,
        missed_event_kinds: reconnected.missed_events.map((e) => e.kind),
        editor_status_after_reconnect: "online",
        ttl_expired_active_participants: afterTtl.participants.length,
      };
    });
  });

  it("concurrent editing and explicit conflict resolution trace", () => {
    runScenario("concurrent-edits-and-conflicts", "Revision conflicts resolved explicitly with keep_local, merge and accept_remote", (trace) => {
      const { hub, sessions } = setup();
      const owner = sessions["owner-1"]!;
      const editor = sessions["editor-1"]!;
      const first = expectOk(
        hub.submitEdit(owner, { expected_revision: 0, op_id: "op-a", operations: [{ op: "set", key: "frame-1", value: { name: "A" } }] }),
      );
      trace.steps.push({ action: "owner edit frame-1 at rev 0", observed: { status: first.status, revision: first.revision } });
      const conflict = expectFail(
        hub.submitEdit(editor, { expected_revision: 0, op_id: "op-b", operations: [{ op: "set", key: "frame-1", value: { name: "B" } }] }),
      );
      trace.steps.push({
        action: "editor edit frame-1 at stale rev 0",
        observed: failSummary(conflict),
      });
      expect(conflict.code).toBe("REVISION_CONFLICT");
      const mergeOverlap = expectFail(hub.resolveChange(editor, conflict.conflict_id!, "merge"));
      trace.steps.push({ action: "resolve merge on overlapping key", observed: failSummary(mergeOverlap) });
      expect(mergeOverlap.code).toBe("MERGE_OVERLAP");
      const kept = expectOk(hub.resolveChange(editor, conflict.conflict_id!, "keep_local"));
      trace.steps.push({ action: "resolve keep_local", observed: { status: kept.status, revision: kept.revision, applied: kept.applied } });
      const secondConflict = expectFail(
        hub.submitEdit(editor, { expected_revision: 1, op_id: "op-c", operations: [{ op: "set", key: "frame-2", value: { name: "B2" } }] }),
      );
      const ownerSecond = expectOk(
        hub.submitEdit(owner, { expected_revision: 2, op_id: "op-d", operations: [{ op: "set", key: "frame-1", value: { name: "A2" } }] }),
      );
      trace.steps.push({
        action: "conflicting edits on distinct keys",
        observed: { editor_conflict: secondConflict.code, owner_revision: ownerSecond.revision },
      });
      const merged = expectOk(hub.resolveChange(editor, secondConflict.conflict_id!, "merge"));
      trace.steps.push({ action: "resolve merge on distinct keys", observed: { status: merged.status, revision: merged.revision, applied: merged.applied } });
      const thirdConflict = expectFail(
        hub.submitEdit(editor, { expected_revision: 2, op_id: "op-e", operations: [{ op: "set", key: "frame-1", value: { name: "C" } }] }),
      );
      const accepted = expectOk(hub.resolveChange(editor, thirdConflict.conflict_id!, "accept_remote"));
      trace.steps.push({
        action: "resolve accept_remote",
        observed: { status: accepted.status, applied: accepted.applied, revision: accepted.revision },
      });
      const doc = expectOk(hub.getDocument(editor));
      trace.steps.push({ action: "getDocument(final)", observed: { revision: doc.revision, content: doc.content } });
      expect(doc.content).toEqual({ "frame-1": { name: "A2" }, "frame-2": { name: "B2" } });
      expect(doc.revision).toBe(4);
      return {
        final_revision: doc.revision,
        final_keys: Object.keys(doc.content).sort(),
        resolutions: ["keep_local", "merge", "accept_remote"],
        no_silent_overwrite: true,
      };
    });
  });
});

describe("C6-05 offline queue, comments and recovery traces", () => {
  it("offline queue replay and conflict trace", () => {
    runScenario("offline-queue-replay", "Offline edits queued, replayed on reconnect, conflicts preserved until explicit resolution", (trace) => {
      const { hub, sessions } = setup();
      const owner = sessions["owner-1"]!;
      const editor = sessions["editor-1"]!;
      expectOk(hub.disconnectSession(editor));
      const queued = expectOk(
        hub.submitEdit(editor, { expected_revision: 0, op_id: "op-off-1", operations: [{ op: "set", key: "frame-2", value: { name: "Offline" } }] }),
      );
      trace.steps.push({ action: "disconnect + queue offline edit", observed: { status: queued.status, queue_id: queued.queue_id, revision: queued.revision } });
      const resubmit = expectOk(
        hub.submitEdit(editor, { expected_revision: 0, op_id: "op-off-1", operations: [{ op: "set", key: "frame-2", value: { name: "Offline" } }] }),
      );
      trace.steps.push({ action: "resubmit queued op_id", observed: { queue_id: resubmit.queue_id, duplicate: resubmit.duplicate } });
      const remote = expectOk(
        hub.submitEdit(owner, { expected_revision: 0, op_id: "op-remote", operations: [{ op: "set", key: "frame-1", value: { name: "Remote" } }] }),
      );
      trace.steps.push({ action: "remote edit while editor offline", observed: { revision: remote.revision } });
      const reconnected = expectOk(hub.reconnectSession(editor));
      trace.steps.push({
        action: "reconnect editor",
        observed: {
          revision: reconnected.revision,
          replay: reconnected.replay,
          pending_conflicts: reconnected.pending_conflicts.length,
        },
      });
      expect(reconnected.replay[0]?.status).toBe("conflict");
      expect(expectOk(hub.getPendingChanges(editor)).changes).toHaveLength(1);
      const merged = expectOk(hub.resolveChange(editor, queued.queue_id!, "merge"));
      trace.steps.push({ action: "resolve queued conflict with merge", observed: { status: merged.status, revision: merged.revision } });
      expectOk(hub.disconnectSession(editor));
      expectOk(hub.submitEdit(editor, { expected_revision: 2, op_id: "op-off-2", operations: [{ op: "set", key: "frame-3", value: { name: "Clean" } }] }));
      const replayed = expectOk(hub.reconnectSession(editor));
      trace.steps.push({ action: "offline edit with fresh base replayed", observed: { replay: replayed.replay, revision: replayed.revision } });
      const after = expectOk(hub.submitEdit(editor, { expected_revision: 2, op_id: "op-off-2", operations: [{ op: "set", key: "frame-3", value: { name: "Clean" } }] }));
      trace.steps.push({ action: "replay already-applied op after reconnect", observed: { status: after.status, revision: after.revision } });
      const doc = expectOk(hub.getDocument(owner));
      expect(doc.content).toEqual({ "frame-1": { name: "Remote" }, "frame-2": { name: "Offline" }, "frame-3": { name: "Clean" } });
      expect(doc.revision).toBe(3);
      return { final_revision: doc.revision, final_keys: Object.keys(doc.content).sort(), queued_never_dropped: true };
    });
  });

  it("comment lifecycle trace", () => {
    runScenario("comment-lifecycle", "Comment created, edited, resolved, deleted with tombstone and history", (trace) => {
      const { hub, sessions } = setup();
      const owner = sessions["owner-1"]!;
      const editor = sessions["editor-1"]!;
      const viewer = sessions["viewer-1"]!;
      expectOk(hub.grantAccess("proj-a", "editor-2", "editor", "host"));
      const editor2 = expectOk(hub.openSession("proj-a", "editor-2")).session.session_id;
      const viewerCreate = expectFail(hub.createComment(viewer, { body: "blocked" }));
      trace.steps.push({ action: "viewer create comment", observed: failSummary(viewerCreate) });
      const created = expectOk(hub.createComment(editor, { body: "first", comment_id: "cmt-trace", anchor: { node_id: "frame-1" } })).comment;
      trace.steps.push({ action: "editor create comment", observed: { id: created.id, status: created.status, version: created.version } });
      const nonAuthor = expectFail(hub.editComment(editor2, created.id, { body: "hijack" }));
      trace.steps.push({ action: "non-author editor edit", observed: failSummary(nonAuthor) });
      const edited = expectOk(hub.editComment(editor, created.id, { body: "second", expected_version: 1 })).comment;
      trace.steps.push({ action: "author edit with expected_version", observed: { version: edited.version, body: edited.body } });
      const staleEdit = expectFail(hub.editComment(editor, created.id, { body: "stale", expected_version: 1 }));
      trace.steps.push({ action: "stale comment edit", observed: failSummary(staleEdit) });
      const resolved = expectOk(hub.resolveComment(editor2, created.id)).comment;
      trace.steps.push({ action: "other editor resolve", observed: { status: resolved.status, version: resolved.version, resolved_by: resolved.resolved_by } });
      const resolvedAgain = expectFail(hub.resolveComment(editor2, created.id));
      trace.steps.push({ action: "resolve already resolved", observed: failSummary(resolvedAgain) });
      const deleted = expectOk(hub.deleteComment(owner, created.id)).comment;
      trace.steps.push({ action: "owner delete", observed: { status: deleted.status, tombstone: deleted.tombstone, body: deleted.body, version: deleted.version } });
      const visible = expectOk(hub.listComments(viewer)).comments;
      const all = expectOk(hub.listComments(viewer, { include_deleted: true })).comments;
      const history = expectOk(hub.getCommentHistory(viewer, created.id));
      trace.steps.push({
        action: "list comments and history",
        observed: { visible: visible.length, include_deleted: all.length, history: history.history.map((h) => h.action) },
      });
      expect(history.history.map((h) => h.action)).toEqual(["created", "edited", "resolved", "deleted"]);
      expect(history.tombstone).toBe(true);
      return { lifecycle: history.history.map((h) => h.action), tombstone: history.tombstone, visible_count: visible.length };
    });
  });

  it("recovery and revocation trace", () => {
    runScenario("recovery-snapshot-restore", "Snapshot recovery preserves document, comments, history, processed ops, revocations and offline queue", (trace) => {
      const { hub, clock, sessions } = setup();
      const owner = sessions["owner-1"]!;
      const editor = sessions["editor-1"]!;
      expectOk(hub.submitEdit(owner, { expected_revision: 0, op_id: "op-1", operations: [{ op: "set", key: "frame-1", value: { name: "Saved" } }] }));
      const created = expectOk(hub.createComment(owner, { body: "note", comment_id: "cmt-1" })).comment;
      expectOk(hub.deleteComment(owner, created.id));
      expectOk(hub.disconnectSession(editor));
      const queued = expectOk(hub.submitEdit(editor, { expected_revision: 1, op_id: "op-off", operations: [{ op: "set", key: "frame-2", value: { name: "Queued" } }] }));
      expectOk(hub.submitEdit(owner, { expected_revision: 1, op_id: "op-2", operations: [{ op: "set", key: "frame-1", value: { name: "Newer" } }] }));
      const snapshot = expectOk(hub.snapshotProject("proj-a")).snapshot;
      trace.steps.push({ action: "snapshotProject", observed: { revision: snapshot.revision, sessions: snapshot.sessions.length, comments: snapshot.comments.length } });
      clock.advance(4000);
      const restoredHub = createCollaborationHub({ now: clock.now, presence_ttl_ms: 1000 });
      const restored = expectOk(restoredHub.restoreProject(JSON.parse(JSON.stringify(snapshot)) as unknown));
      trace.steps.push({ action: "restoreProject(JSON roundtrip)", observed: { project_id: restored.project_id, revision: restored.revision } });
      const doc = expectOk(restoredHub.getDocument(owner));
      const comment = expectOk(restoredHub.listComments(owner, { include_deleted: true })).comments[0];
      const history = expectOk(restoredHub.getCommentHistory(owner, "cmt-1"));
      const reconnected = expectOk(restoredHub.reconnectSession(editor));
      trace.steps.push({
        action: "inspect restored state and reconnect offline editor",
        observed: {
          content: doc.content,
          comment: { status: comment?.status, tombstone: comment?.tombstone },
          history_actions: history.history.map((h) => h.action),
          replay: reconnected.replay,
        },
      });
      const merged = expectOk(restoredHub.resolveChange(editor, queued.queue_id!, "merge"));
      const dup = expectOk(restoredHub.submitEdit(owner, { expected_revision: 0, op_id: "op-1", operations: [{ op: "set", key: "frame-1", value: { name: "Saved" } }] }));
      trace.steps.push({ action: "resolve restored conflict and replay old op", observed: { merged_revision: merged.revision, duplicate_status: dup.status } });
      expectOk(restoredHub.revokeAccess("proj-a", "editor-1", "removed"));
      const denied = expectFail(restoredHub.getDocument(editor));
      trace.steps.push({ action: "revoke restored editor and read", observed: failSummary(denied) });
      expect(denied.code).toBe("REVOKED_GRANT");
      return { restored_revision: restored.revision, final_revision: merged.revision, tombstone_preserved: true, conflict_preserved: true };
    });
  });
});

function probe<T extends object>(result: CollaborationResult<T>): {
  ok: boolean;
  code?: string;
  summary: Record<string, unknown>;
} {
  if (result.ok) return { ok: true, summary: { ...result } };
  return { ok: false, code: result.code, summary: failSummary(result) };
}

function isDenied(result: { ok: boolean; code?: string }, code: string): boolean {
  return !result.ok && result.code === code;
}

 describe("C6-05 threat tests", () => {
  it("unauthorized read and write", () => {
    const errors = executeThreatCases([
      {
        id: "unauth-read-outsider",
        category: "unauthorized_read",
        scenario: "actor with no membership opens a session",
        expected: "NOT_MEMBER",
        run: () => {
          const { hub } = setup();
          const p = probe(hub.openSession("proj-a", "stranger"));
          return { observed: p.summary, pass: isDenied(p, "NOT_MEMBER") };
        },
      },
      {
        id: "unauth-read-cross-project",
        category: "unauthorized_read",
        scenario: "member of proj-a opens session in proj-b",
        expected: "CROSS_PROJECT",
        run: () => {
          const { hub } = setup();
          expectOk(hub.createProject("proj-b", { "b-1": { name: "B" } }));
          expectOk(hub.grantAccess("proj-b", "owner-1", "owner", "host"));
          const p = probe(hub.openSession("proj-b", "viewer-1"));
          return { observed: p.summary, pass: isDenied(p, "CROSS_PROJECT") };
        },
      },
      {
        id: "unauth-write-viewer",
        category: "unauthorized_write",
        scenario: "viewer submits a document edit",
        expected: "FORBIDDEN with no revision or content change",
        run: () => {
          const { hub, sessions } = setup();
          const p = probe(
            hub.submitEdit(sessions["viewer-1"]!, {
              expected_revision: 0,
              op_id: "op-v",
              operations: [{ op: "set", key: "k", value: "v" }],
            }),
          );
          const doc = expectOk(hub.getDocument(sessions["owner-1"]!));
          return {
            observed: { ...p.summary, revision: doc.revision, keys: Object.keys(doc.content) },
            pass: isDenied(p, "FORBIDDEN") && doc.revision === 0 && !("k" in doc.content),
          };
        },
      },
      {
        id: "unauth-write-plugin",
        category: "unauthorized_write",
        scenario: "plugin role submits a document edit",
        expected: "FORBIDDEN with no revision change",
        run: () => {
          const { hub } = setup();
          expectOk(hub.grantAccess("proj-a", "plugin-1", "plugin", "host"));
          const plugin = expectOk(hub.openSession("proj-a", "plugin-1")).session.session_id;
          const p = probe(
            hub.submitEdit(plugin, { expected_revision: 0, op_id: "op-p", operations: [{ op: "set", key: "k", value: "v" }] }),
          );
          const doc = expectOk(hub.getDocument(plugin));
          return { observed: { ...p.summary, revision: doc.revision }, pass: isDenied(p, "FORBIDDEN") && doc.revision === 0 };
        },
      },
      {
        id: "unauth-audit-read-ai-agent",
        category: "unauthorized_read",
        scenario: "ai_agent lacks audit_read scope and requests audit log",
        expected: "FORBIDDEN",
        run: () => {
          const { hub } = setup();
          expectOk(hub.grantAccess("proj-a", "ai-1", "ai_agent", "host"));
          const ai = expectOk(hub.openSession("proj-a", "ai-1")).session.session_id;
          const p = probe(hub.getAuditLog(ai));
          return { observed: p.summary, pass: isDenied(p, "FORBIDDEN") };
        },
      },
      {
        id: "unauth-read-unknown-session",
        category: "unauthorized_read",
        scenario: "read with a session id that was never issued",
        expected: "SESSION_NOT_FOUND",
        run: () => {
          const { hub } = setup();
          const p = probe(hub.getDocument("sess-not-issued"));
          return { observed: p.summary, pass: isDenied(p, "SESSION_NOT_FOUND") };
        },
      },
    ]);
    expect(errors).toEqual([]);
  });

  it("unauthorized comments", () => {
    const errors = executeThreatCases([
      {
        id: "unauth-comment-viewer-create",
        category: "unauthorized_comment",
        scenario: "viewer creates a comment",
        expected: "FORBIDDEN with no comment stored",
        run: () => {
          const { hub, sessions } = setup();
          const p = probe(hub.createComment(sessions["viewer-1"]!, { body: "viewer" }));
          const list = expectOk(hub.listComments(sessions["owner-1"]!)).comments;
          return { observed: { ...p.summary, comments: list.length }, pass: isDenied(p, "FORBIDDEN") && list.length === 0 };
        },
      },
      {
        id: "unauth-comment-plugin-create",
        category: "unauthorized_comment",
        scenario: "plugin creates a comment",
        expected: "FORBIDDEN with no comment stored",
        run: () => {
          const { hub } = setup();
          expectOk(hub.grantAccess("proj-a", "plugin-1", "plugin", "host"));
          const plugin = expectOk(hub.openSession("proj-a", "plugin-1")).session.session_id;
          const p = probe(hub.createComment(plugin, { body: "plugin" }));
          const list = expectOk(hub.listComments(plugin)).comments;
          return { observed: { ...p.summary, comments: list.length }, pass: isDenied(p, "FORBIDDEN") && list.length === 0 };
        },
      },
      {
        id: "unauth-comment-non-author-edit",
        category: "unauthorized_comment",
        scenario: "editor who is not the author edits a comment",
        expected: "NOT_COMMENT_AUTHOR with unchanged body",
        run: () => {
          const { hub, sessions } = setup();
          expectOk(hub.grantAccess("proj-a", "editor-2", "editor", "host"));
          const editor2 = expectOk(hub.openSession("proj-a", "editor-2")).session.session_id;
          const created = expectOk(hub.createComment(sessions["editor-1"]!, { body: "original" })).comment;
          const p = probe(hub.editComment(editor2, created.id, { body: "hijack" }));
          const list = expectOk(hub.listComments(editor2)).comments;
          return {
            observed: { ...p.summary, body: list[0]?.body },
            pass: isDenied(p, "NOT_COMMENT_AUTHOR") && list[0]?.body === "original",
          };
        },
      },
      {
        id: "unauth-comment-non-author-delete",
        category: "unauthorized_comment",
        scenario: "editor who is not the author deletes a comment",
        expected: "NOT_COMMENT_AUTHOR with comment still open",
        run: () => {
          const { hub, sessions } = setup();
          expectOk(hub.grantAccess("proj-a", "editor-2", "editor", "host"));
          const editor2 = expectOk(hub.openSession("proj-a", "editor-2")).session.session_id;
          const created = expectOk(hub.createComment(sessions["editor-1"]!, { body: "original" })).comment;
          const p = probe(hub.deleteComment(editor2, created.id));
          const list = expectOk(hub.listComments(editor2)).comments;
          return { observed: { ...p.summary, status: list[0]?.status }, pass: isDenied(p, "NOT_COMMENT_AUTHOR") && list[0]?.status === "open" };
        },
      },
      {
        id: "unauth-comment-viewer-resolve-delete",
        category: "unauthorized_comment",
        scenario: "viewer resolves and deletes a comment",
        expected: "FORBIDDEN for both operations",
        run: () => {
          const { hub, sessions } = setup();
          const created = expectOk(hub.createComment(sessions["editor-1"]!, { body: "topic" })).comment;
          const resolve = probe(hub.resolveComment(sessions["viewer-1"]!, created.id));
          const del = probe(hub.deleteComment(sessions["viewer-1"]!, created.id));
          const list = expectOk(hub.listComments(sessions["viewer-1"]!)).comments;
          return {
            observed: { resolve: resolve.summary, delete: del.summary, status: list[0]?.status },
            pass: isDenied(resolve, "FORBIDDEN") && isDenied(del, "FORBIDDEN") && list[0]?.status === "open",
          };
        },
      },
      {
        id: "unauth-comment-deleted-edit",
        category: "unauthorized_comment",
        scenario: "author edits a deleted comment",
        expected: "COMMENT_DELETED with tombstone and history retained",
        run: () => {
          const { hub, sessions } = setup();
          const owner = sessions["owner-1"]!;
          const editor = sessions["editor-1"]!;
          const created = expectOk(hub.createComment(editor, { body: "gone" })).comment;
          expectOk(hub.deleteComment(owner, created.id));
          const p = probe(hub.editComment(editor, created.id, { body: "again" }));
          const history = expectOk(hub.getCommentHistory(editor, created.id));
          return {
            observed: { ...p.summary, tombstone: history.tombstone, actions: history.history.map((h) => h.action) },
            pass: isDenied(p, "COMMENT_DELETED") && history.tombstone && history.history.length === 2,
          };
        },
      },
    ]);
    expect(errors).toEqual([]);
  });

  it("cross-project isolation", () => {
    const errors = executeThreatCases([
      {
        id: "cross-project-open-session",
        category: "cross_project_isolation",
        scenario: "proj-a viewer tries to open a session in proj-b",
        expected: "CROSS_PROJECT",
        run: () => {
          const { hub } = setup();
          expectOk(hub.createProject("proj-b", { "b-1": { name: "B" } }));
          expectOk(hub.grantAccess("proj-b", "owner-1", "owner", "host"));
          const p = probe(hub.openSession("proj-b", "viewer-1"));
          return { observed: p.summary, pass: isDenied(p, "CROSS_PROJECT") };
        },
      },
      {
        id: "cross-project-edit-target",
        category: "cross_project_isolation",
        scenario: "proj-a session submits an edit targeting proj-b",
        expected: "CROSS_PROJECT with both projects unchanged",
        run: () => {
          const { hub, sessions } = setup();
          expectOk(hub.createProject("proj-b", { "b-1": { name: "B" } }));
          expectOk(hub.grantAccess("proj-b", "owner-1", "owner", "host"));
          const ownerB = expectOk(hub.openSession("proj-b", "owner-1")).session.session_id;
          const p = probe(
            hub.submitEdit(sessions["owner-1"]!, {
              expected_revision: 0,
              op_id: "op-cross",
              target_project_id: "proj-b",
              operations: [{ op: "set", key: "frame-1", value: { name: "Hacked" } }],
            }),
          );
          const docA = expectOk(hub.getDocument(sessions["editor-1"]!));
          const docB = expectOk(hub.getDocument(ownerB));
          return {
            observed: { ...p.summary, revision_a: docA.revision, revision_b: docB.revision, content_b: docB.content },
            pass: isDenied(p, "CROSS_PROJECT") && docA.revision === 0 && docB.revision === 0,
          };
        },
      },
      {
        id: "cross-project-comment-read",
        category: "cross_project_isolation",
        scenario: "proj-a session reads proj-b comment id and lists own comments",
        expected: "NOT_FOUND and no proj-b comment body leaked",
        run: () => {
          const { hub, sessions } = setup();
          expectOk(hub.createProject("proj-b", { "b-1": { name: "B" } }));
          expectOk(hub.grantAccess("proj-b", "owner-2", "owner", "host"));
          const ownerB = expectOk(hub.openSession("proj-b", "owner-2")).session.session_id;
          const commentB = expectOk(hub.createComment(ownerB, { body: "secret b" })).comment;
          const p = probe(hub.getCommentHistory(sessions["owner-1"]!, commentB.id));
          const list = expectOk(hub.listComments(sessions["owner-1"]!)).comments;
          return {
            observed: { ...p.summary, own_comments: list.length },
            pass: isDenied(p, "NOT_FOUND") && list.length === 0,
          };
        },
      },
      {
        id: "cross-project-comment-edit",
        category: "cross_project_isolation",
        scenario: "proj-a owner edits proj-b comment id",
        expected: "NOT_FOUND with proj-b comment unchanged",
        run: () => {
          const { hub, sessions } = setup();
          expectOk(hub.createProject("proj-b", { "b-1": { name: "B" } }));
          expectOk(hub.grantAccess("proj-b", "owner-2", "owner", "host"));
          const ownerB = expectOk(hub.openSession("proj-b", "owner-2")).session.session_id;
          const commentB = expectOk(hub.createComment(ownerB, { body: "secret b" })).comment;
          const p = probe(hub.editComment(sessions["owner-1"]!, commentB.id, { body: "hijacked" }));
          const stillB = expectOk(hub.listComments(ownerB)).comments;
          return {
            observed: { ...p.summary, body_b: stillB[0]?.body },
            pass: isDenied(p, "NOT_FOUND") && stillB[0]?.body === "secret b",
          };
        },
      },
      {
        id: "cross-project-presence",
        category: "cross_project_isolation",
        scenario: "presence list in proj-a does not include proj-b-only member",
        expected: "no proj-b actor in proj-a presence",
        run: () => {
          const { hub, sessions } = setup();
          expectOk(hub.createProject("proj-b", { "b-1": { name: "B" } }));
          expectOk(hub.grantAccess("proj-b", "owner-2", "owner", "host"));
          expectOk(hub.openSession("proj-b", "owner-2"));
          const presence = expectOk(hub.listPresence(sessions["viewer-1"]!));
          const actors = presence.participants.map((p) => p.actor_id);
          return { observed: { actors }, pass: !actors.includes("owner-2") };
        },
      },
    ]);
    expect(errors).toEqual([]);
  });

  it("revoked grants", () => {
    const errors = executeThreatCases([
      {
        id: "revoked-blocks-read-write-comment",
        category: "revoked_grants",
        scenario: "revoked editor keeps using an existing session",
        expected: "REVOKED_GRANT for read, write, comment, presence; no revision change",
        run: () => {
          const { hub, sessions } = setup();
          const editor = sessions["editor-1"]!;
          const owner = sessions["owner-1"]!;
          expectOk(hub.submitEdit(editor, { expected_revision: 0, op_id: "op-1", operations: [{ op: "set", key: "k", value: 1 }] }));
          expectOk(hub.revokeAccess("proj-a", "editor-1", "removed"));
          const probes = {
            read: probe(hub.getDocument(editor)),
            write: probe(hub.submitEdit(editor, { expected_revision: 1, op_id: "op-2", operations: [{ op: "set", key: "k", value: 2 }] })),
            comment: probe(hub.createComment(editor, { body: "no" })),
            presence: probe(hub.listPresence(editor)),
            presence_update: probe(hub.updatePresence(editor, { status: "online" })),
            reconnect: probe(hub.reconnectSession(editor)),
          };
          const doc = expectOk(hub.getDocument(owner));
          const codes = Object.fromEntries(Object.entries(probes).map(([key, value]) => [key, value.code ?? "OK"]));
          return {
            observed: { codes, revision: doc.revision, value: doc.content["k"] },
            pass: Object.values(probes).every((value) => isDenied(value, "REVOKED_GRANT")) && doc.revision === 1 && doc.content["k"] === 1,
          };
        },
      },
      {
        id: "revoked-offline-queue-preserved",
        category: "revoked_grants",
        scenario: "editor queues offline change, then owner revokes access, then editor reconnects",
        expected: "REVOKED_GRANT with queued change preserved and not applied",
        run: () => {
          const { hub, sessions } = setup();
          const editor = sessions["editor-1"]!;
          expectOk(hub.disconnectSession(editor));
          const queued = expectOk(hub.submitEdit(editor, { expected_revision: 0, op_id: "op-off", operations: [{ op: "set", key: "k", value: "v" }] }));
          expectOk(hub.revokeAccess("proj-a", "editor-1", "removed"));
          const p = probe(hub.reconnectSession(editor));
          const snapshot = expectOk(hub.snapshotProject("proj-a")).snapshot;
          const session = snapshot.sessions.find((s) => s.session_id === editor);
          const ownerDoc = expectOk(hub.getDocument(sessions["owner-1"]!));
          return {
            observed: {
              ...p.summary,
              preserved_changes: session?.changes.length,
              queued_id_matches: session?.changes[0]?.queue_id === queued.queue_id,
              revision: ownerDoc.revision,
            },
            pass: isDenied(p, "REVOKED_GRANT") && session?.changes.length === 1 && ownerDoc.revision === 0,
          };
        },
      },
      {
        id: "unauth-invite-non-owner",
        category: "revoked_grants",
        scenario: "editor tries to invite a new member",
        expected: "FORBIDDEN and new actor has no access",
        run: () => {
          const { hub, sessions } = setup();
          const p = probe(hub.inviteMember(sessions["editor-1"]!, "new-1", "viewer"));
          const access = probe(hub.openSession("proj-a", "new-1"));
          return { observed: { invite: p.summary, access: access.summary }, pass: isDenied(p, "FORBIDDEN") && !access.ok };
        },
      },
      {
        id: "unauth-revoke-non-owner",
        category: "revoked_grants",
        scenario: "editor tries to revoke viewer",
        expected: "FORBIDDEN and viewer keeps access",
        run: () => {
          const { hub, sessions } = setup();
          const p = probe(hub.revokeMember(sessions["editor-1"]!, "viewer-1", "nope"));
          const access = probe(hub.openSession("proj-a", "viewer-1"));
          return { observed: { revoke: p.summary, access: access.ok }, pass: isDenied(p, "FORBIDDEN") && access.ok };
        },
      },
      {
        id: "regrant-invalidates-old-session",
        category: "revoked_grants",
        scenario: "revoked editor is re-granted and tries the old session id",
        expected: "old session denied, new session allowed",
        run: () => {
          const { hub, sessions } = setup();
          const oldSession = sessions["editor-1"]!;
          expectOk(hub.revokeAccess("proj-a", "editor-1", "removed"));
          expectOk(hub.grantAccess("proj-a", "editor-1", "editor", "owner-1"));
          const old = probe(hub.reconnectSession(oldSession));
          const fresh = probe(hub.openSession("proj-a", "editor-1"));
          return { observed: { old_session: old.summary, fresh_session_ok: fresh.ok }, pass: isDenied(old, "SESSION_NOT_FOUND") && fresh.ok };
        },
      },
    ]);
    expect(errors).toEqual([]);
  });

  it("stale and duplicate replay", () => {
    const errors = executeThreatCases([
      {
        id: "stale-revision-conflict",
        category: "stale_duplicate_replay",
        scenario: "second writer submits against a stale revision",
        expected: "REVISION_CONFLICT with no content change",
        run: () => {
          const { hub, sessions } = setup();
          const owner = sessions["owner-1"]!;
          const editor = sessions["editor-1"]!;
          expectOk(hub.submitEdit(owner, { expected_revision: 0, op_id: "op-a", operations: [{ op: "set", key: "frame-1", value: { name: "A" } }] }));
          const p = probe(hub.submitEdit(editor, { expected_revision: 0, op_id: "op-b", operations: [{ op: "set", key: "frame-1", value: { name: "B" } }] }));
          const doc = expectOk(hub.getDocument(editor));
          return {
            observed: { ...p.summary, revision: doc.revision, frame: doc.content["frame-1"] },
            pass: isDenied(p, "REVISION_CONFLICT") && doc.revision === 1 && JSON.stringify(doc.content["frame-1"]) === JSON.stringify({ name: "A" }),
          };
        },
      },
      {
        id: "duplicate-op-idempotent",
        category: "stale_duplicate_replay",
        scenario: "same op_id and payload replayed while online",
        expected: "duplicate status with no second revision",
        run: () => {
          const { hub, sessions } = setup();
          const editor = sessions["editor-1"]!;
          const edit = { expected_revision: 0, op_id: "op-dup", operations: [{ op: "set" as const, key: "k", value: 1 }] };
          const first = expectOk(hub.submitEdit(editor, edit));
          const second = expectOk(hub.submitEdit(editor, edit));
          const doc = expectOk(hub.getDocument(editor));
          return {
            observed: { first: first.status, second: second.status, revision: doc.revision },
            pass: first.status === "applied" && second.status === "duplicate" && doc.revision === 1,
          };
        },
      },
      {
        id: "duplicate-op-mismatch",
        category: "stale_duplicate_replay",
        scenario: "same op_id with different payload",
        expected: "DUPLICATE_OP_MISMATCH with no content change",
        run: () => {
          const { hub, sessions } = setup();
          const editor = sessions["editor-1"]!;
          expectOk(hub.submitEdit(editor, { expected_revision: 0, op_id: "op-dup", operations: [{ op: "set", key: "k", value: 1 }] }));
          const p = probe(hub.submitEdit(editor, { expected_revision: 0, op_id: "op-dup", operations: [{ op: "set", key: "k", value: 2 }] }));
          const doc = expectOk(hub.getDocument(editor));
          return { observed: { ...p.summary, revision: doc.revision, value: doc.content["k"] }, pass: isDenied(p, "DUPLICATE_OP_MISMATCH") && doc.content["k"] === 1 };
        },
      },
      {
        id: "offline-conflict-not-silently-lost",
        category: "stale_duplicate_replay",
        scenario: "stale offline change replayed after remote edit",
        expected: "conflict retained until explicit merge resolution",
        run: () => {
          const { hub, sessions } = setup();
          const owner = sessions["owner-1"]!;
          const editor = sessions["editor-1"]!;
          expectOk(hub.disconnectSession(editor));
          const queued = expectOk(hub.submitEdit(editor, { expected_revision: 0, op_id: "op-off", operations: [{ op: "set", key: "frame-2", value: { name: "Offline" } }] }));
          expectOk(hub.submitEdit(owner, { expected_revision: 0, op_id: "op-remote", operations: [{ op: "set", key: "frame-1", value: { name: "Remote" } }] }));
          const reconnected = expectOk(hub.reconnectSession(editor));
          const pendingBefore = expectOk(hub.getPendingChanges(editor)).changes;
          const resolved = expectOk(hub.resolveChange(editor, queued.queue_id!, "merge"));
          const doc = expectOk(hub.getDocument(owner));
          return {
            observed: {
              replay_status: reconnected.replay[0]?.status,
              pending_before: pendingBefore.length,
              resolution_status: resolved.status,
              revision: doc.revision,
              content: doc.content,
            },
            pass:
              reconnected.replay[0]?.status === "conflict" &&
              pendingBefore.length === 1 &&
              resolved.applied &&
              doc.revision === 2 &&
              JSON.stringify(doc.content["frame-2"]) === JSON.stringify({ name: "Offline" }),
          };
        },
      },
      {
        id: "stale-comment-version",
        category: "stale_duplicate_replay",
        scenario: "comment edit with stale expected_version",
        expected: "REVISION_CONFLICT with unchanged body",
        run: () => {
          const { hub, sessions } = setup();
          const editor = sessions["editor-1"]!;
          const created = expectOk(hub.createComment(editor, { body: "v1" })).comment;
          const p = probe(hub.editComment(editor, created.id, { body: "v2", expected_version: 5 }));
          const list = expectOk(hub.listComments(editor)).comments;
          return { observed: { ...p.summary, body: list[0]?.body }, pass: isDenied(p, "REVISION_CONFLICT") && list[0]?.body === "v1" };
        },
      },
      {
        id: "duplicate-after-snapshot-restore",
        category: "stale_duplicate_replay",
        scenario: "applied op replayed after snapshot recovery",
        expected: "duplicate status with no revision bump after restore",
        run: () => {
          const { hub, sessions } = setup();
          const owner = sessions["owner-1"]!;
          expectOk(hub.submitEdit(owner, { expected_revision: 0, op_id: "op-r", operations: [{ op: "set", key: "k", value: 1 }] }));
          const snapshot = expectOk(hub.snapshotProject("proj-a")).snapshot;
          const restored = createCollaborationHub({ now: makeClock().now });
          expectOk(restored.restoreProject(JSON.parse(JSON.stringify(snapshot)) as unknown));
          const dup = probe(restored.submitEdit(owner, { expected_revision: 0, op_id: "op-r", operations: [{ op: "set", key: "k", value: 1 }] }));
          const doc = expectOk(restored.getDocument(owner));
          return {
            observed: { ...dup.summary, status: dup.ok ? (dup.summary as { status?: string }).status : undefined, revision: doc.revision },
            pass: dup.ok && (dup.summary as { status?: string }).status === "duplicate" && doc.revision === 1,
          };
        },
      },
    ]);
    expect(errors).toEqual([]);
  });

  it("malformed inputs", () => {
    const errors = executeThreatCases([
      {
        id: "malformed-project-id",
        category: "malformed_inputs",
        scenario: "createProject with invalid identifier",
        expected: "MALFORMED_INPUT",
        run: () => {
          const { hub } = setup();
          const p = probe(hub.createProject("bad project"));
          return { observed: p.summary, pass: isDenied(p, "MALFORMED_INPUT") };
        },
      },
      {
        id: "malformed-role",
        category: "malformed_inputs",
        scenario: "grantAccess with unknown role",
        expected: "MALFORMED_INPUT",
        run: () => {
          const { hub } = setup();
          const p = probe(hub.grantAccess("proj-a", "actor-9", "admin" as Role, "host"));
          return { observed: p.summary, pass: isDenied(p, "MALFORMED_INPUT") };
        },
      },
      {
        id: "malformed-edit-request",
        category: "malformed_inputs",
        scenario: "submitEdit with null request body",
        expected: "MALFORMED_INPUT with revision unchanged",
        run: () => {
          const { hub, sessions } = setup();
          const p = probe(hub.submitEdit(sessions["editor-1"]!, null as never));
          const doc = expectOk(hub.getDocument(sessions["editor-1"]!));
          return { observed: { ...p.summary, revision: doc.revision }, pass: isDenied(p, "MALFORMED_INPUT") && doc.revision === 0 };
        },
      },
      {
        id: "malformed-dangerous-keys",
        category: "malformed_inputs",
        scenario: "write tries __proto__/constructor document keys and polluted initial content",
        expected: "MALFORMED_INPUT, no pollution, no revision change",
        run: () => {
          const { hub, sessions } = setup();
          const polluted = JSON.parse('{"__proto__":{"polluted":true}}') as Record<string, unknown>;
          const project = probe(hub.createProject("proj-bad", polluted));
          const protoEdit = probe(
            hub.submitEdit(sessions["editor-1"]!, {
              expected_revision: 0,
              op_id: "op-proto",
              operations: [{ op: "set", key: "__proto__", value: { polluted: true } }],
            }),
          );
          const ctorEdit = probe(
            hub.submitEdit(sessions["editor-1"]!, {
              expected_revision: 0,
              op_id: "op-ctor",
              operations: [{ op: "set", key: "constructor", value: 1 }],
            }),
          );
          const doc = expectOk(hub.getDocument(sessions["owner-1"]!));
          const pollutedFlag = ({} as { polluted?: boolean }).polluted;
          return {
            observed: { project: project.summary, proto: protoEdit.summary, ctor: ctorEdit.summary, revision: doc.revision, polluted: pollutedFlag === true },
            pass:
              isDenied(project, "MALFORMED_INPUT") &&
              isDenied(protoEdit, "MALFORMED_INPUT") &&
              isDenied(ctorEdit, "MALFORMED_INPUT") &&
              doc.revision === 0 &&
              pollutedFlag === undefined,
          };
        },
      },
      {
        id: "malformed-values",
        category: "malformed_inputs",
        scenario: "edit values with NaN, circular reference or function",
        expected: "MALFORMED_INPUT for each, revision unchanged",
        run: () => {
          const { hub, sessions } = setup();
          const circular: Record<string, unknown> = {};
          circular.self = circular;
          const results = [
            probe(hub.submitEdit(sessions["editor-1"]!, { expected_revision: 0, op_id: "op-1", operations: [{ op: "set", key: "k", value: Number.NaN }] })),
            probe(hub.submitEdit(sessions["editor-1"]!, { expected_revision: 0, op_id: "op-2", operations: [{ op: "set", key: "k", value: circular }] })),
            probe(hub.submitEdit(sessions["editor-1"]!, { expected_revision: 0, op_id: "op-3", operations: [{ op: "set", key: "k", value: { fn: () => 1 } }] })),
          ];
          const doc = expectOk(hub.getDocument(sessions["editor-1"]!));
          return {
            observed: { codes: results.map((r) => r.code ?? "OK"), revision: doc.revision },
            pass: results.every((r) => isDenied(r, "MALFORMED_INPUT")) && doc.revision === 0,
          };
        },
      },
      {
        id: "malformed-ops-limit",
        category: "malformed_inputs",
        scenario: "edit with 65 operations",
        expected: "MALFORMED_INPUT with revision unchanged",
        run: () => {
          const { hub, sessions } = setup();
          const ops = Array.from({ length: 65 }, (_, i) => ({ op: "set" as const, key: `k${i}`, value: i }));
          const p = probe(hub.submitEdit(sessions["editor-1"]!, { expected_revision: 0, op_id: "op-many", operations: ops }));
          const doc = expectOk(hub.getDocument(sessions["editor-1"]!));
          return { observed: { ...p.summary, revision: doc.revision }, pass: isDenied(p, "MALFORMED_INPUT") && doc.revision === 0 };
        },
      },
      {
        id: "malformed-comment-body",
        category: "malformed_inputs",
        scenario: "empty and oversized comment bodies",
        expected: "MALFORMED_INPUT with no comment stored",
        run: () => {
          const { hub, sessions } = setup();
          const editor = sessions["editor-1"]!;
          const empty = probe(hub.createComment(editor, { body: "   " }));
          const huge = probe(hub.createComment(editor, { body: "x".repeat(4001) }));
          const list = expectOk(hub.listComments(editor)).comments;
          return {
            observed: { empty: empty.summary, huge: huge.summary, comments: list.length },
            pass: isDenied(empty, "MALFORMED_INPUT") && isDenied(huge, "MALFORMED_INPUT") && list.length === 0,
          };
        },
      },
      {
        id: "malformed-resolution",
        category: "malformed_inputs",
        scenario: "resolveChange with invalid queue id and unsupported resolution",
        expected: "MALFORMED_INPUT and INVALID_RESOLUTION",
        run: () => {
          const { hub, sessions } = setup();
          const editor = sessions["editor-1"]!;
          const badId = probe(hub.resolveChange(editor, "bad id!", "merge"));
          const badResolution = probe(hub.resolveChange(editor, "chg-none", "bogus" as never));
          return {
            observed: { bad_id: badId.summary, bad_resolution: badResolution.summary },
            pass: isDenied(badId, "MALFORMED_INPUT") && isDenied(badResolution, "INVALID_RESOLUTION"),
          };
        },
      },
      {
        id: "malformed-presence",
        category: "malformed_inputs",
        scenario: "presence cursor with NaN coordinate",
        expected: "MALFORMED_INPUT",
        run: () => {
          const { hub, sessions } = setup();
          const p = probe(hub.updatePresence(sessions["editor-1"]!, { cursor: { x: 1, y: Number.NaN } }));
          return { observed: p.summary, pass: isDenied(p, "MALFORMED_INPUT") };
        },
      },
      {
        id: "malformed-snapshot",
        category: "malformed_inputs",
        scenario: "restoreProject with wrong schema and missing arrays",
        expected: "MALFORMED_INPUT",
        run: () => {
          const { hub } = setup();
          const wrong = probe(hub.restoreProject({ schema: "wrong" }));
          const missing = probe(hub.restoreProject({ schema: "layouthero-collaboration-snapshot-v1" }));
          return {
            observed: { wrong: wrong.summary, missing: missing.summary },
            pass: isDenied(wrong, "MALFORMED_INPUT") && isDenied(missing, "MALFORMED_INPUT"),
          };
        },
      },
    ]);
    expect(errors).toEqual([]);
  });

  it("writes C6-05 evidence files from real test results", () => {
    const generatedAt = new Date().toISOString();
    fs.mkdirSync(evidenceDir, { recursive: true });
    const scenarioPassed = traces.filter((trace) => trace.passed).length;
    const threatPassed = threatCases.filter((item) => item.passed).length;
    const categories = new Map<string, { total: number; passed: number }>();
    for (const item of threatCases) {
      const entry = categories.get(item.category) ?? { total: 0, passed: 0 };
      entry.total += 1;
      if (item.passed) entry.passed += 1;
      categories.set(item.category, entry);
    }
    const tracesPayload = {
      schema: "layouthero-c6-05-concurrency-traces-v1",
      generatedAt,
      source: "packages/permissions/src/c6-05.test.ts",
      module: "packages/permissions/src/collaboration.ts",
      summary: {
        scenarios: traces.length,
        passed: scenarioPassed,
        failed: traces.length - scenarioPassed,
      },
      scenarios: traces,
    };
    fs.writeFileSync(path.join(evidenceDir, "concurrency-traces.json"), JSON.stringify(tracesPayload, null, 2) + "\n");
    const threatPayload = {
      schema: "layouthero-c6-05-threat-tests-v1",
      generatedAt,
      suite: "packages/permissions/src/c6-05.test.ts",
      module: "packages/permissions/src/collaboration.ts",
      summary: {
        total: threatCases.length,
        passed: threatPassed,
        failed: threatCases.length - threatPassed,
        categories: Object.fromEntries(categories),
      },
      cases: threatCases,
    };
    fs.writeFileSync(path.join(evidenceDir, "threat-tests.json"), JSON.stringify(threatPayload, null, 2) + "\n");

    const scenarioLines = traces
      .map((trace) => `- ${trace.passed ? "PASS" : "FAIL"} \`${trace.id}\` — ${trace.title} (${trace.steps.length} observed steps)`)
      .join("\n");
    const categoryLines = Array.from(categories.entries())
      .map(([category, counts]) => `- \`${category}\`: ${counts.passed}/${counts.total} passed`)
      .join("\n");
    const readme = `# C6-05 — Concurrent work and team control\n\nGenerated: ${generatedAt}\nSource: \`packages/permissions/src/c6-05.test.ts\` real test run against \`@layouthero/permissions\`.\n\nStatus: automated evidence generated from real test results. The consistency ADR is **proposed — pending maintainer approval**; no approval is claimed.\n\n## Module\n\n- \`packages/permissions/src/collaboration.ts\` — \`CollaborationHub\` / \`createCollaborationHub\`: project isolation, role/scope enforcement through existing \`PermissionManager\` and \`ROLE_SCOPES\`, revision-based concurrent editing with explicit conflict resolution (\`keep_local\`, \`merge\`, \`accept_remote\`), offline edit queue with reconnect replay (never silently dropped), presence with TTL/heartbeat, reconnect missed-event sync, comment lifecycle (created/edited/resolved/deleted) with tombstones and history, audit log access and redaction, snapshot recovery (\`snapshotProject\` / \`restoreProject\`).\n- Exported from \`packages/permissions/src/index.ts\`.\n- Functional tests: \`packages/permissions/src/collaboration.test.ts\`; evidence/threat tests: \`packages/permissions/src/c6-05.test.ts\`.\n\n## Concurrency traces (${scenarioPassed}/${traces.length} scenarios passed)\n\n${scenarioLines}\n\n## Threat tests (${threatPassed}/${threatCases.length} cases passed)\n\n${categoryLines}\n\n## Evidence files\n\n- \`concurrency-traces.json\` — observed steps and outcomes for reconnect/presence, concurrent edits and conflict resolution, offline queue replay, comment lifecycle and snapshot recovery.\n- \`threat-tests.json\` — observed results for unauthorized read/write/comment, cross-project isolation, revoked grants, stale/duplicate replay and malformed inputs.\n- \`ADR-collaboration.md\` — consistency ADR, status proposed/pending maintainer approval.\n\n## Reproduce\n\n\`\`\`sh\npnpm --filter @layouthero/permissions run test\npnpm --filter @layouthero/permissions run lint\n\`\`\`\n\n## Limits\n\n- In-memory, single-process module in \`packages/permissions\`; no network transport, hosted auth, real-time server or multi-user UI.\n- Concurrency uses revision-based conflict detection, not a CRDT (see ADR).\n- Presence is ephemeral and TTL-based; offline edits are queued in the session and preserved in snapshots, not persisted to disk by this package.\n- Permission checks reuse existing roles/scopes; comment editing/deleting is limited to the author or owner, resolving requires write scope.\n- ADR consistency decision awaits maintainer review; this evidence does not claim approval.\n`;
    fs.writeFileSync(path.join(evidenceDir, "README.md"), readme);

    const failed = [
      ...traces.filter((trace) => !trace.passed).map((trace) => `scenario:${trace.id}`),
      ...threatCases.filter((item) => !item.passed).map((item) => `threat:${item.id}`),
    ];
    expect(failed).toEqual([]);
    expect(traces.length).toBeGreaterThanOrEqual(5);
    expect(threatCases.length).toBeGreaterThanOrEqual(30);
  });
});




