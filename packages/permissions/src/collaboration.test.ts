import { describe, expect, it } from "vitest";
import {
  createCollaborationHub,
  type CollaborationResult,
  type FailureResult,
  type Role,
} from "./index";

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

function setup(roles: Array<[string, Role]> = [["owner-1", "owner"], ["editor-1", "editor"], ["viewer-1", "viewer"]]) {
  const clock = makeClock();
  const hub = createCollaborationHub({ now: clock.now, presence_ttl_ms: 1000 });
  expectOk(hub.createProject("proj-a", { "frame-1": { name: "Hero" }, "frame-2": { name: "Footer" } }));
  for (const [actorId, role] of roles) {
    expectOk(hub.grantAccess("proj-a", actorId, role, "host"));
  }
  const sessions: Record<string, string> = {};
  for (const [actorId] of roles) {
    sessions[actorId] = expectOk(hub.openSession("proj-a", actorId)).session.session_id;
  }
  return { hub, clock, sessions };
}

describe("C6-05 collaboration — roles and scopes", () => {
  it("enforces existing ROLE_SCOPES for read, write, comments and audit", () => {
    const { hub, sessions } = setup([
      ["owner-1", "owner"],
      ["editor-1", "editor"],
      ["viewer-1", "viewer"],
      ["plugin-1", "plugin"],
      ["ai-1", "ai_agent"],
    ]);
    // Every role has preview, so read works.
    for (const id of Object.values(sessions)) {
      expect(expectOk(hub.getDocument(id)).revision).toBe(0);
    }
    // Viewer and plugin lack write scope.
    expect(expectFail(hub.submitEdit(sessions["viewer-1"]!, { expected_revision: 0, op_id: "op-v", operations: [{ op: "set", key: "k", value: 1 }] })).code).toBe("FORBIDDEN");
    expect(expectFail(hub.submitEdit(sessions["plugin-1"]!, { expected_revision: 0, op_id: "op-p", operations: [{ op: "set", key: "k", value: 1 }] })).code).toBe("FORBIDDEN");
    // Editor and ai_agent have write scope.
    expect(expectOk(hub.submitEdit(sessions["editor-1"]!, { expected_revision: 0, op_id: "op-e", operations: [{ op: "set", key: "k", value: "e" }] })).status).toBe("applied");
    expect(expectOk(hub.submitEdit(sessions["ai-1"]!, { expected_revision: 1, op_id: "op-a", operations: [{ op: "set", key: "k2", value: "a" }] })).status).toBe("applied");
    // Comments require write scope.
    expect(expectFail(hub.createComment(sessions["viewer-1"]!, { body: "viewer comment" })).code).toBe("FORBIDDEN");
    expect(expectFail(hub.createComment(sessions["plugin-1"]!, { body: "plugin comment" })).code).toBe("FORBIDDEN");
    expect(expectOk(hub.createComment(sessions["editor-1"]!, { body: "editor comment" })).comment.id).toBeTruthy();
    expect(expectOk(hub.createComment(sessions["ai-1"]!, { body: "agent comment" })).comment.status).toBe("open");
    // audit_read scope: viewer/owner/editor have it, ai_agent/plugin do not.
    expect(expectOk(hub.getAuditLog(sessions["viewer-1"]!)).entries.length).toBeGreaterThan(0);
    expect(expectFail(hub.getAuditLog(sessions["ai-1"]!)).code).toBe("FORBIDDEN");
    expect(expectFail(hub.getAuditLog(sessions["plugin-1"]!)).code).toBe("FORBIDDEN");
  });

  it("only owner can invite or revoke members", () => {
    const { hub, sessions } = setup();
    expect(expectFail(hub.inviteMember(sessions["editor-1"]!, "new-1", "viewer")).code).toBe("FORBIDDEN");
    expect(expectFail(hub.revokeMember(sessions["viewer-1"]!, "editor-1", "nope")).code).toBe("FORBIDDEN");
    expect(expectOk(hub.inviteMember(sessions["owner-1"]!, "new-1", "editor")).role).toBe("editor");
    expect(expectOk(hub.openSession("proj-a", "new-1")).session.role).toBe("editor");
    expect(expectOk(hub.revokeMember(sessions["owner-1"]!, "new-1", "done")).revoked).toBe(true);
    expect(expectFail(hub.openSession("proj-a", "new-1")).code).toBe("REVOKED_GRANT");
  });
});

describe("C6-05 collaboration — presence and reconnect", () => {
  it("tracks presence with heartbeat TTL and disconnect state", () => {
    const { hub, clock, sessions } = setup();
    const owner = sessions["owner-1"]!;
    const editor = sessions["editor-1"]!;
    let participants = expectOk(hub.listPresence(owner)).participants;
    expect(participants).toHaveLength(3);
    expect(participants.every((p) => p.status === "online")).toBe(true);

    const updated = expectOk(
      hub.updatePresence(editor, {
        status: "away",
        cursor: { x: 10, y: 20, node_id: "frame-1" },
        selection: ["frame-1", "frame-2", "frame-2"],
      }),
    ).presence;
    expect(updated.status).toBe("away");
    expect(updated.selection).toEqual(["frame-1", "frame-2"]);
    participants = expectOk(hub.listPresence(owner)).participants;
    expect(participants.find((p) => p.session_id === editor)?.cursor).toEqual({ x: 10, y: 20, node_id: "frame-1" });

    // Advance beyond TTL: presence expires and is hidden from active list.
    clock.advance(1500);
    expect(expectOk(hub.listPresence(owner)).participants).toHaveLength(0);
    expect(expectOk(hub.listPresence(owner, { include_offline: true })).participants.every((p) => p.status === "offline")).toBe(true);
    // Heartbeat restores presence.
    expectOk(hub.updatePresence(editor, { status: "online" }));
    expect(expectOk(hub.listPresence(owner)).participants).toHaveLength(1);

    expectOk(hub.disconnectSession(editor));
    expect(expectFail(hub.updatePresence(editor, { status: "online" })).code).toBe("SESSION_OFFLINE");
    const all = expectOk(hub.listPresence(owner, { include_offline: true })).participants;
    expect(all.find((p) => p.session_id === editor)?.status).toBe("offline");
    expectFail(hub.disconnectSession("bad session id!"));
  });

  it("reconnect returns missed events and restores online presence", () => {
    const { hub, sessions } = setup();
    const owner = sessions["owner-1"]!;
    const editor = sessions["editor-1"]!;
    expectOk(hub.disconnectSession(editor));
    expectOk(hub.submitEdit(owner, { expected_revision: 0, op_id: "op-1", operations: [{ op: "set", key: "frame-1", value: { name: "New" } }] }));
    const comment = expectOk(hub.createComment(owner, { body: "please review" })).comment;
    const reconnected = expectOk(hub.reconnectSession(editor));
    expect(reconnected.revision).toBe(1);
    expect(reconnected.missed_events.map((e) => e.kind)).toEqual(["edit", "comment_created"]);
    expect(reconnected.missed_events[1]?.comment_id).toBe(comment.id);
    expect(reconnected.replay).toEqual([]);
    expect(expectOk(hub.listPresence(editor)).participants.find((p) => p.session_id === editor)?.status).toBe("online");
  });
});

describe("C6-05 collaboration — concurrent edits and conflicts", () => {
  it("detects stale revisions and resolves explicitly without silent overwrite", () => {
    const { hub, sessions } = setup();
    const owner = sessions["owner-1"]!;
    const editor = sessions["editor-1"]!;
    expectOk(hub.submitEdit(owner, { expected_revision: 0, op_id: "op-a", operations: [{ op: "set", key: "frame-1", value: { name: "A" } }] }));
    // Editor still edits against revision 0 -> conflict, no mutation.
    const conflict = expectFail(
      hub.submitEdit(editor, { expected_revision: 0, op_id: "op-b", operations: [{ op: "set", key: "frame-1", value: { name: "B" } }] }),
    );
    expect(conflict.code).toBe("REVISION_CONFLICT");
    expect(conflict.current_revision).toBe(1);
    expect(conflict.base_revision).toBe(0);
    const conflictId = conflict.conflict_id!;
    expect(expectOk(hub.getDocument(editor)).content["frame-1"]).toEqual({ name: "A" });

    // Merge on overlapping key fails and keeps the pending change.
    const mergeFail = expectFail(hub.resolveChange(editor, conflictId, "merge"));
    expect(mergeFail.code).toBe("MERGE_OVERLAP");
    expect(mergeFail.overlapping_keys).toEqual(["frame-1"]);
    expect(expectOk(hub.getDocument(editor)).revision).toBe(1);

    // Explicit keep_local overwrites on a new revision and records resolution.
    const kept = expectOk(hub.resolveChange(editor, conflictId, "keep_local"));
    expect(kept.status).toBe("applied");
    expect(kept.revision).toBe(2);
    expect(expectOk(hub.getDocument(editor)).content["frame-1"]).toEqual({ name: "B" });
    const history = expectOk(hub.getHistory(editor)).entries;
    expect(history.at(-1)).toMatchObject({ revision: 2, resolution: "keep_local", actor_id: "editor-1" });
    expect(expectFail(hub.resolveChange(editor, conflictId, "keep_local")).code).toBe("ALREADY_RESOLVED");

    // Non-overlapping conflict resolves with merge, preserving both changes.
    const stale = expectFail(
      hub.submitEdit(editor, { expected_revision: 1, op_id: "op-c", operations: [{ op: "set", key: "frame-2", value: { name: "B2" } }] }),
    );
    expect(stale.code).toBe("REVISION_CONFLICT");
    expectOk(hub.submitEdit(owner, { expected_revision: 2, op_id: "op-d", operations: [{ op: "set", key: "frame-1", value: { name: "A2" } }] }));
    const merged = expectOk(hub.resolveChange(editor, stale.conflict_id!, "merge"));
    expect(merged.applied).toBe(true);
    expect(merged.revision).toBe(4);
    expect(expectOk(hub.getDocument(owner)).content).toEqual({
      "frame-1": { name: "A2" },
      "frame-2": { name: "B2" },
    });

    // accept_remote discards local change explicitly and keeps the record.
    const stale2 = expectFail(
      hub.submitEdit(editor, { expected_revision: 2, op_id: "op-e", operations: [{ op: "set", key: "frame-1", value: { name: "C" } }] }),
    );
    const accepted = expectOk(hub.resolveChange(editor, stale2.conflict_id!, "accept_remote"));
    expect(accepted.applied).toBe(false);
    expect(accepted.revision).toBe(4);
    expect(expectOk(hub.getDocument(editor)).content["frame-1"]).toEqual({ name: "A2" });
    const changes = expectOk(hub.getChangeHistory(editor)).changes;
    expect(changes.find((c) => c.queue_id === stale2.conflict_id)).toMatchObject({
      status: "resolved_remote",
      resolution: "accept_remote",
    });
  });

  it("handles duplicate replay and idempotency mismatches", () => {
    const { hub, sessions } = setup();
    const editor = sessions["editor-1"]!;
    const first = expectOk(hub.submitEdit(editor, { expected_revision: 0, op_id: "op-dup", operations: [{ op: "set", key: "k", value: 1 }] }));
    expect(first.revision).toBe(1);
    const duplicate = expectOk(hub.submitEdit(editor, { expected_revision: 0, op_id: "op-dup", operations: [{ op: "set", key: "k", value: 1 }] }));
    expect(duplicate.status).toBe("duplicate");
    expect(expectOk(hub.getDocument(editor)).revision).toBe(1);
    const mismatch = expectFail(hub.submitEdit(editor, { expected_revision: 0, op_id: "op-dup", operations: [{ op: "set", key: "k", value: 2 }] }));
    expect(mismatch.code).toBe("DUPLICATE_OP_MISMATCH");
    expect(expectFail(hub.submitEdit(sessions["owner-1"]!, { expected_revision: 0, op_id: "op-dup", operations: [{ op: "set", key: "k", value: 1 }] })).code).toBe("DUPLICATE_OP_MISMATCH");
    expect(expectOk(hub.getDocument(editor)).revision).toBe(1);
    expect(expectFail(hub.resolveChange(editor, "chg-missing", "keep_local")).code).toBe("NOT_FOUND");
    expect(expectFail(hub.resolveChange(editor, "chg-x", "bogus" as never)).code).toBe("INVALID_RESOLUTION");
  });
});

describe("C6-05 collaboration — offline queue and recovery", () => {
  it("queues offline edits, replays on reconnect, and never drops conflicts", () => {
    const { hub, sessions } = setup();
    const owner = sessions["owner-1"]!;
    const editor = sessions["editor-1"]!;
    expectOk(hub.disconnectSession(editor));
    const queued = expectOk(
      hub.submitEdit(editor, { expected_revision: 0, op_id: "op-off-1", operations: [{ op: "set", key: "frame-2", value: { name: "Offline" } }] }),
    );
    expect(queued.status).toBe("queued");
    expect(queued.queue_id).toBeTruthy();
    // Offline edit has no document effect and is retained in pending queue.
    expect(expectOk(hub.getDocument(owner)).revision).toBe(0);
    expect(expectOk(hub.getPendingChanges(editor)).changes).toHaveLength(1);
    // Resubmitting same queued op is idempotent.
    const resubmit = expectOk(
      hub.submitEdit(editor, { expected_revision: 0, op_id: "op-off-1", operations: [{ op: "set", key: "frame-2", value: { name: "Offline" } }] }),
    );
    expect(resubmit.queue_id).toBe(queued.queue_id);
    expect(expectOk(hub.getPendingChanges(editor)).changes).toHaveLength(1);

    // Remote change makes the queued base stale.
    expectOk(hub.submitEdit(owner, { expected_revision: 0, op_id: "op-remote", operations: [{ op: "set", key: "frame-1", value: { name: "Remote" } }] }));
    const reconnected = expectOk(hub.reconnectSession(editor));
    expect(reconnected.revision).toBe(1);
    expect(reconnected.replay).toHaveLength(1);
    expect(reconnected.replay[0]).toMatchObject({
      status: "conflict",
      conflict_id: queued.queue_id,
      base_revision: 0,
      current_revision: 1,
    });
    expect(reconnected.pending_conflicts).toHaveLength(1);
    expect(expectOk(hub.getPendingChanges(editor)).changes).toHaveLength(1);
    expect(expectOk(hub.getDocument(owner)).content["frame-2"]).toEqual({ name: "Footer" });

    // Explicit merge applies non-overlapping offline change.
    const resolved = expectOk(hub.resolveChange(editor, queued.queue_id!, "merge"));
    expect(resolved.applied).toBe(true);
    expect(resolved.revision).toBe(2);
    expect(expectOk(hub.getDocument(owner)).content).toEqual({
      "frame-1": { name: "Remote" },
      "frame-2": { name: "Offline" },
    });

    // Offline edits with a fresh base apply directly on reconnect.
    expectOk(hub.disconnectSession(editor));
    expectOk(hub.submitEdit(editor, { expected_revision: 2, op_id: "op-off-2", operations: [{ op: "set", key: "frame-3", value: { name: "Clean" } }] }));
    const replayed = expectOk(hub.reconnectSession(editor));
    expect(replayed.replay).toEqual([{ queue_id: expect.any(String), op_id: "op-off-2", status: "applied", revision: 3 }]);
    expect(expectOk(hub.getDocument(editor)).content["frame-3"]).toEqual({ name: "Clean" });
    // Replaying the same op after reconnect is a duplicate, not a second apply.
    const after = expectOk(hub.submitEdit(editor, { expected_revision: 2, op_id: "op-off-2", operations: [{ op: "set", key: "frame-3", value: { name: "Clean" } }] }));
    expect(after.status).toBe("duplicate");
    expect(expectOk(hub.getDocument(editor)).revision).toBe(3);
  });

  it("recovers full state from a JSON snapshot including tombstones and pending changes", () => {
    const { hub, clock, sessions } = setup();
    const owner = sessions["owner-1"]!;
    const editor = sessions["editor-1"]!;
    expectOk(hub.submitEdit(owner, { expected_revision: 0, op_id: "op-1", operations: [{ op: "set", key: "frame-1", value: { name: "Saved" } }] }));
    const created = expectOk(hub.createComment(owner, { body: "first", comment_id: "cmt-1", anchor: { node_id: "frame-1", x: 1, y: 2 } })).comment;
    expectOk(hub.editComment(owner, created.id, { body: "second" }));
    expectOk(hub.deleteComment(owner, created.id));
    expectOk(hub.grantAccess("proj-a", "revoked-1", "editor", "host"));
    expectOk(hub.revokeAccess("proj-a", "revoked-1", "left team"));
    expectOk(hub.disconnectSession(editor));
    const queued = expectOk(hub.submitEdit(editor, { expected_revision: 1, op_id: "op-off", operations: [{ op: "set", key: "frame-2", value: { name: "Queued" } }] }));
    expectOk(hub.submitEdit(owner, { expected_revision: 1, op_id: "op-2", operations: [{ op: "set", key: "frame-1", value: { name: "Newer" } }] }));

    const snapshot = expectOk(hub.snapshotProject("proj-a")).snapshot;
    const roundtrip = JSON.parse(JSON.stringify(snapshot)) as unknown;

    clock.advance(5000);
    const restoredHub = createCollaborationHub({ now: clock.now, presence_ttl_ms: 1000 });
    const restored = expectOk(restoredHub.restoreProject(roundtrip));
    expect(restored.revision).toBe(2);
    expect(expectFail(restoredHub.restoreProject(roundtrip)).code).toBe("PROJECT_EXISTS");

    const doc = expectOk(restoredHub.getDocument(owner));
    expect(doc.content["frame-1"]).toEqual({ name: "Newer" });
    const allComments = expectOk(restoredHub.listComments(owner, { include_deleted: true })).comments;
    expect(allComments[0]).toMatchObject({ id: "cmt-1", status: "deleted", tombstone: true, body: "" });
    const commentHistory = expectOk(restoredHub.getCommentHistory(owner, "cmt-1"));
    expect(commentHistory.history.map((h) => h.action)).toEqual(["created", "edited", "deleted"]);
    expect(commentHistory.history[1]?.previous_body).toBe("first");
    // Revoked member stays revoked after restore.
    expect(expectFail(restoredHub.openSession("proj-a", "revoked-1")).code).toBe("REVOKED_GRANT");
    // Duplicate protection survives restore.
    const dup = expectOk(restoredHub.submitEdit(owner, { expected_revision: 0, op_id: "op-1", operations: [{ op: "set", key: "frame-1", value: { name: "Saved" } }] }));
    expect(dup.status).toBe("duplicate");
    expect(expectOk(restoredHub.getDocument(owner)).revision).toBe(2);

    // Pending offline change survives restore and replays with explicit conflict.
    const reconnected = expectOk(restoredHub.reconnectSession(editor));
    expect(reconnected.replay[0]).toMatchObject({ status: "conflict", conflict_id: queued.queue_id });
    expect(reconnected.pending_conflicts).toHaveLength(1);
    expect(expectOk(restoredHub.resolveChange(editor, queued.queue_id!, "merge")).applied).toBe(true);
    expect(expectOk(restoredHub.getDocument(owner)).content["frame-2"]).toEqual({ name: "Queued" });
  });

  it("isolates projects and blocks cross-project access", () => {
    const { hub, sessions } = setup();
    const owner = sessions["owner-1"]!;
    expectOk(hub.createProject("proj-b", { "b-1": { name: "Other" } }));
    expectOk(hub.grantAccess("proj-b", "owner-1", "owner", "host"));
    expectOk(hub.grantAccess("proj-b", "editor-1", "editor", "host"));
    const ownerB = expectOk(hub.openSession("proj-b", "owner-1")).session.session_id;
    const editorB = expectOk(hub.openSession("proj-b", "editor-1")).session.session_id;
    const commentB = expectOk(hub.createComment(ownerB, { body: "secret b" })).comment;

    expect(expectFail(hub.openSession("proj-b", "viewer-1")).code).toBe("CROSS_PROJECT");
    expect(expectFail(hub.openSession("proj-a", "stranger")).code).toBe("NOT_MEMBER");
    // Session bound to proj-a cannot target proj-b.
    const cross = expectFail(
      hub.submitEdit(owner, {
        expected_revision: 0,
        op_id: "op-cross",
        target_project_id: "proj-b",
        operations: [{ op: "set", key: "frame-1", value: { name: "Hacked" } }],
      }),
    );
    expect(cross.code).toBe("CROSS_PROJECT");
    expect(expectOk(hub.getDocument(owner)).content["frame-1"]).toEqual({ name: "Hero" });
    // Comments and presence are project-scoped.
    expect(expectOk(hub.listComments(owner)).comments).toEqual([]);
    expect(expectFail(hub.getCommentHistory(owner, commentB.id)).code).toBe("NOT_FOUND");
    expect(expectFail(hub.editComment(owner, commentB.id, { body: "x" })).code).toBe("NOT_FOUND");
    expect(expectOk(hub.listPresence(ownerB)).participants.map((p) => p.actor_id).sort()).toEqual(["editor-1", "owner-1"]);
    expect(expectOk(hub.listComments(editorB)).comments.map((c) => c.body)).toEqual(["secret b"]);
  });
});

describe("C6-05 collaboration — comments, revocation and malformed input", () => {
  it("manages comment lifecycle with permission checks, history and tombstones", () => {
    const { hub, sessions } = setup();
    const owner = sessions["owner-1"]!;
    const editor = sessions["editor-1"]!;
    const viewer = sessions["viewer-1"]!;
    const created = expectOk(hub.createComment(editor, { body: "hello", comment_id: "cmt-life", anchor: { node_id: "frame-1" } })).comment;
    expect(created).toMatchObject({ status: "open", tombstone: false, version: 1 });
    expect(expectFail(hub.createComment(editor, { body: "dup", comment_id: "cmt-life" })).code).toBe("COMMENT_EXISTS");
    // Non-author editor and viewer cannot edit/delete; viewer cannot resolve.
    expectOk(hub.grantAccess("proj-a", "editor-2", "editor", "host"));
    const editor2 = expectOk(hub.openSession("proj-a", "editor-2")).session.session_id;
    expect(expectFail(hub.editComment(editor2, created.id, { body: "hijack" })).code).toBe("NOT_COMMENT_AUTHOR");
    expect(expectFail(hub.deleteComment(editor2, created.id)).code).toBe("NOT_COMMENT_AUTHOR");
    expect(expectFail(hub.editComment(viewer, created.id, { body: "no" })).code).toBe("FORBIDDEN");
    expect(expectFail(hub.resolveComment(viewer, created.id)).code).toBe("FORBIDDEN");
    expect(expectFail(hub.deleteComment(viewer, created.id)).code).toBe("FORBIDDEN");

    const edited = expectOk(hub.editComment(editor, created.id, { body: "hello edited", expected_version: 1 })).comment;
    expect(edited.version).toBe(2);
    expect(expectFail(hub.editComment(editor, created.id, { body: "stale", expected_version: 1 })).code).toBe("REVISION_CONFLICT");
    // Another editor can resolve; owner can edit after.
    const resolved = expectOk(hub.resolveComment(editor2, created.id)).comment;
    expect(resolved).toMatchObject({ status: "resolved", resolved_by: "editor-2", version: 3 });
    expect(expectFail(hub.resolveComment(editor2, created.id)).code).toBe("ALREADY_RESOLVED");
    expect(expectFail(hub.editComment(editor, created.id, { body: "after resolve" })).code).toBe("COMMENT_RESOLVED");
    const ownerEdit = expectFail(hub.editComment(owner, created.id, { body: "not allowed while resolved" }));
    expect(ownerEdit.code).toBe("COMMENT_RESOLVED");
    // Delete by owner allowed, creates tombstone and keeps history.
    const deleted = expectOk(hub.deleteComment(owner, created.id)).comment;
    expect(deleted).toMatchObject({ status: "deleted", tombstone: true, body: "", deleted_by: "owner-1", version: 4 });
    expect(expectFail(hub.editComment(owner, created.id, { body: "x" })).code).toBe("COMMENT_DELETED");
    expect(expectFail(hub.deleteComment(owner, created.id)).code).toBe("COMMENT_DELETED");
    expect(expectOk(hub.listComments(editor)).comments).toEqual([]);
    expect(expectOk(hub.listComments(editor, { include_deleted: true })).comments).toHaveLength(1);
    const history = expectOk(hub.getCommentHistory(viewer, created.id));
    expect(history.status).toBe("deleted");
    expect(history.tombstone).toBe(true);
    expect(history.history.map((h) => h.action)).toEqual(["created", "edited", "resolved", "deleted"]);
    expect(history.history[1]?.previous_body).toBe("hello");
    expect(history.history[3]?.previous_body).toBe("hello edited");
  });

  it("revokes grants immediately without side effects and preserves offline queue", () => {
    const { hub, sessions } = setup();
    const owner = sessions["owner-1"]!;
    const editor = sessions["editor-1"]!;
    expectOk(hub.disconnectSession(editor));
    const queued = expectOk(hub.submitEdit(editor, { expected_revision: 0, op_id: "op-off", operations: [{ op: "set", key: "k", value: "v" }] }));
    expectOk(hub.revokeAccess("proj-a", "editor-1", "removed by owner", "owner-1"));
    for (const result of [
      hub.getDocument(editor),
      hub.submitEdit(editor, { expected_revision: 0, op_id: "op-new", operations: [{ op: "set", key: "k", value: "w" }] }),
      hub.createComment(editor, { body: "no" }),
      hub.listComments(editor),
      hub.listPresence(editor),
      hub.updatePresence(editor, { status: "online" }),
      hub.getAuditLog(editor),
      hub.reconnectSession(editor),
    ]) {
      expect(expectFail(result).code).toBe("REVOKED_GRANT");
    }
    const reconnect = expectFail(hub.reconnectSession(editor));
    expect(reconnect.code).toBe("REVOKED_GRANT");
    expect(reconnect.pending?.[0]?.queue_id).toBe(queued.queue_id);
    expect(expectOk(hub.getDocument(owner)).revision).toBe(0);
    const snapshot = expectOk(hub.snapshotProject("proj-a")).snapshot;
    expect(snapshot.sessions.find((s) => s.session_id === editor)?.changes).toHaveLength(1);
    // Re-grant creates fresh member; old session stays invalidated and queue remains in snapshot history.
    expectOk(hub.grantAccess("proj-a", "editor-1", "editor", "owner-1"));
    expectFail(hub.reconnectSession(editor));
    expect(expectOk(hub.openSession("proj-a", "editor-1")).session.role).toBe("editor");
  });

  it("rejects malformed input and prototype pollution without side effects", () => {
    const { hub, sessions } = setup();
    const editor = sessions["editor-1"]!;
    expect(expectFail(hub.createProject("__proto__")).code).toBe("MALFORMED_INPUT");
    const pollutedInitial = JSON.parse('{"__proto__":{"polluted":true}}') as Record<string, unknown>;
    expect(expectFail(hub.createProject("proj-bad", pollutedInitial)).code).toBe("MALFORMED_INPUT");
    expect(expectFail(hub.createProject("proj-bad2", { "bad key": 1 })).code).toBe("MALFORMED_INPUT");
    expect(expectFail(hub.createProject("proj-a")).code).toBe("PROJECT_EXISTS");
    expect(expectFail(hub.grantAccess("proj-a", "actor-x", "admin" as Role, "host")).code).toBe("MALFORMED_INPUT");
    expect(expectFail(hub.getDocument("bad session")).code).toBe("MALFORMED_INPUT");
    expect(expectFail(hub.getDocument("sess-missing")).code).toBe("SESSION_NOT_FOUND");
    const circular: Record<string, unknown> = {};
    circular.self = circular;
    const badEdits: unknown[] = [
      null,
      [],
      {},
      { expected_revision: 0, op_id: "op", operations: [] },
      { expected_revision: -1, op_id: "op", operations: [{ op: "set", key: "k", value: 1 }] },
      { expected_revision: 1.5, op_id: "op", operations: [{ op: "set", key: "k", value: 1 }] },
      { expected_revision: 0, op_id: "bad op", operations: [{ op: "set", key: "k", value: 1 }] },
      { expected_revision: 0, op_id: "op", operations: [{ op: "nope", key: "k", value: 1 }] },
      { expected_revision: 0, op_id: "op", operations: [{ op: "set", key: "__proto__", value: 1 }] },
      { expected_revision: 0, op_id: "op", operations: [{ op: "set", key: "constructor", value: 1 }] },
      { expected_revision: 0, op_id: "op", operations: [{ op: "set", key: "k", value: Number.NaN }] },
      { expected_revision: 0, op_id: "op", operations: [{ op: "set", key: "k", value: Infinity }] },
      { expected_revision: 0, op_id: "op", operations: [{ op: "set", key: "k", value: circular }] },
      { expected_revision: 0, op_id: "op", operations: [{ op: "set", key: "k", value: { fn: () => 1 } }] },
      { expected_revision: 0, op_id: "op", operations: [{ op: "set", key: "k", value: undefined }] },
      { expected_revision: 0, op_id: "op", operations: [{ op: "delete", key: "ok", value: 1 }], target_project_id: 5 },
    ];
    for (let i = 0; i < badEdits.length; i++) {
      const result = hub.submitEdit(editor, badEdits[i] as never);
      expect(result.ok, `bad edit #${i}`).toBe(false);
    }
    expect(expectOk(hub.getDocument(editor)).revision).toBe(0);
    // Prototype remains clean.
    expect(({} as { polluted?: boolean }).polluted).toBeUndefined();

    expect(expectFail(hub.createComment(editor, { body: "   " })).code).toBe("MALFORMED_INPUT");
    expect(expectFail(hub.createComment(editor, { body: 5 as unknown as string })).code).toBe("MALFORMED_INPUT");
    expect(expectFail(hub.createComment(editor, { body: "ok", comment_id: "!!" })).code).toBe("MALFORMED_INPUT");
    expect(expectFail(hub.createComment(editor, { body: "ok", anchor: { x: Number.NaN } })).code).toBe("MALFORMED_INPUT");
    expect(expectFail(hub.createComment(editor, { body: "ok", anchor: {} as never })).code).toBe("MALFORMED_INPUT");
    expect(expectFail(hub.restoreProject({})).code).toBe("MALFORMED_INPUT");
    expect(expectFail(hub.restoreProject({ schema: "layouthero-collaboration-snapshot-v1" })).code).toBe("MALFORMED_INPUT");
    expect(expectFail(hub.updatePresence(editor, { cursor: { x: 1, y: Number.NaN } })).code).toBe("MALFORMED_INPUT");
    expect(expectFail(hub.resolveChange(editor, "bad id!", "merge")).code).toBe("MALFORMED_INPUT");
  });

  it("redacts secret-like values from audit metadata", () => {
    const { hub, sessions } = setup();
    const editor = sessions["editor-1"]!;
    expectOk(
      hub.submitEdit(editor, {
        expected_revision: 0,
        op_id: "op-secret",
        operations: [{ op: "set", key: "secret_token", value: "sk-live-secret123456" }],
      }),
    );
    const audit = expectOk(hub.getAuditLog(editor)).entries;
    const serialized = JSON.stringify(audit);
    expect(serialized).not.toContain("sk-live-secret123456");
  });
});
