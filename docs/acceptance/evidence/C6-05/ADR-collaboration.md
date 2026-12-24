# ADR-collaboration — Consistency and team control (C6-05, M6-08, M6-09)

- Date: 2026-12-19
- Task: C6-05 (parents M6-08, M6-09)
- Status: **Proposed — pending maintainer approval.**
- Approval: **Not approved.** No maintainer signoff has been recorded. Approval requires maintainer review; this file and the evidence do not fabricate or imply ratification.

## Context

- M6-08 (reviewed in `docs/production-plan/M6-08-collaboration.md`) adopts revision-based conflict
  detection for alpha instead of a live CRDT. On conflicting revisions the document must be
  refreshed/rebased with explicit review and never silently replaced.
- M6-09 specifies concurrent edit/recovery tests, role isolation using the M3-06 permission scopes,
  and a comment lifecycle (created/edited/resolved/deleted) with history/tombstones.
- C6-05 acceptance: approved consistency ADR; reconnect, concurrent editing, conflict, comments,
  presence, permission and recovery; offline changes not silently lost; concurrency traces and
  threat tests.
- `@layouthero/core` is read-only for this slice. The collaboration module lives in
  `@layouthero/permissions` and reuses existing roles/scopes (`ROLE_SCOPES`, `PermissionManager`),
  core IDs and canonical JSON. There is no real-time transport, hosted auth or multi-user UI in
  this slice.

## Decision

### 1. Consistency model: revision-based optimistic concurrency, no CRDT in this slice

- Each project room has a monotonically increasing document `revision` and key/value content.
- Every edit carries `expected_revision`, a unique `op_id`, and validated `set`/`delete`
  operations. Edits apply atomically only when `expected_revision === current revision`.
- A stale edit produces `REVISION_CONFLICT` with no document mutation. The pending change is stored
  with a `conflict_id` and remains visible until resolved.
- Explicit resolution options:
  - `keep_local` — re-apply the local operations on the current revision as a new revision.
  - `merge` — apply local operations only if none of their keys changed after the change's base
    revision; overlapping keys return `MERGE_OVERLAP` and the change stays pending.
  - `accept_remote` — explicitly discard the local change; the record is retained as
    `resolved_remote`.
- Every applied revision is written to document history (`DocumentHistoryEntry`) with actor,
  `op_id`, operations, keys, and any resolution. There is no silent last-write-wins overwrite.
- `op_id` is idempotent per room: the same actor and payload returns `duplicate` without a new
  revision; a different payload returns `DUPLICATE_OP_MISMATCH`. Processed operations are preserved
  in snapshots so replay stays idempotent after recovery.
- Rejected: live CRDT, operational transform, and silent last-write-wins. CRDT remains a future
  evaluation only, consistent with M6-08.

### 2. Reconnect and presence

- Presence is ephemeral per session with `status` (`online`/`away`/`offline`), optional cursor,
  selection, `last_seen_at` and TTL expiry (`presence_ttl_ms`, default 30 s). Expired presence is
  reported as offline and hidden from the active list; heartbeat/update restores it.
- Disconnecting a session marks it offline. Reconnecting requires `preview` permission and returns:
  current revision, missed room events since the session's last seen event sequence, replay
  outcomes for offline-queued edits, and unresolved pending conflicts.
- Editing while offline is allowed only with `write` permission and is queued. Queued edits are
  never applied while offline and never discarded silently.

### 3. Offline queue and replay

- Offline edits are queued in the session with their base revision, `op_id`, and operations.
  Re-submitting the same queued `op_id` with the same payload returns the existing queue entry;
  a different payload is `DUPLICATE_OP_MISMATCH`.
- On reconnect, queued edits replay in order:
  - fresh base revision → applied as a new revision;
  - already processed `op_id` → `duplicate` (no second apply);
  - stale base revision → marked `conflict` and returned in `pending_conflicts` for explicit
    resolution (`keep_local` / `merge` / `accept_remote`);
  - missing write permission → marked `denied` and retained in the change history.
- Pending changes (queued, conflict, resolved) are retained in the session change history and in
  snapshots.

### 4. Comments lifecycle

- Comments are project-scoped with `status` in `open`/`resolved`/`deleted`, monotonic `version`,
  author, optional anchor, and full `history` entries (`created`/`edited`/`resolved`/`deleted`).
- Permissions: read/list/history require `preview`; create/edit/resolve/delete require `write`.
  Editing and deleting additionally require the comment author or the `owner` role. Resolving is
  allowed to any actor with `write`. Resolving an already-resolved comment returns
  `ALREADY_RESOLVED`; editing a resolved comment returns `COMMENT_RESOLVED`; mutating a deleted
  comment returns `COMMENT_DELETED`.
- Deleting sets `tombstone: true`, clears the current body, and preserves prior bodies in history.
  Tombstones are hidden from the default list and visible with `include_deleted: true`.
- Comment edits accept optional `expected_version`; a mismatch returns `REVISION_CONFLICT`.

### 5. Roles and project isolation

- Each member gets a `PermissionManager` with the existing `Role` and `ROLE_SCOPES`; project-scoped
  grants are created for all scopes of the role. Access checks call `can(scope, projectId)`.
- Reusing existing scopes: `preview` for reads/comments/history/presence; `write` for edits,
  offline queueing, conflict resolution and comment mutations; `audit_read` for audit log access.
- Revocation (`revokeAccess`/`revokeMember`) revokes all grants immediately; subsequent calls on
  existing sessions fail with `REVOKED_GRANT` and queued offline changes are preserved, not
  applied. Re-granting creates a fresh member and invalidates old sessions.
- Inviting and revoking through a session requires the `owner` role. Host-level
  `grantAccess`/`revokeAccess` are explicit admin operations.
- Sessions are bound to one project. Cross-project session open, edit targeting another project,
  and foreign comment IDs are denied (`CROSS_PROJECT`, `NOT_FOUND`) with no data leakage.

### 6. Recovery

- `snapshotProject(projectId)` exports a `layouthero-collaboration-snapshot-v1` JSON structure:
  revision, content, history, comments (including tombstones/history), events, processed operations,
  key revisions, members (including revoked state), sessions (including pending changes).
- `restoreProject(snapshot)` validates the snapshot, rejects malformed input and existing project
  IDs, restores grants/revocation state, keeps sessions offline until reconnect, and preserves
  idempotency records and pending edits so offline changes are not lost across recovery.

### 7. Threat boundaries

- Denied without side effect: unauthorized read/write/comment, cross-project requests, revoked
  grants, stale/duplicate replay, malformed payloads.
- Input validation rejects invalid identifiers, unsafe document keys (`__proto__`, `prototype`,
  `constructor`), non-finite/unsupported/circular values, oversized payloads/operations/comments,
  invalid anchors/cursors/selections and malformed snapshots. Prototype pollution is prevented.
- Audit entries use existing redaction; pending changes and audit logs do not store secret-like
  values in metadata.

## Alternatives considered

1. **Live CRDT** — deferred; M6-08 notes CRDT evaluation is future and real-time collaboration is a
   non-goal before revision correctness. Not adopted.
2. **Silent last-write-wins** — rejected; violates MASTER-DESIGN/SCREENS explicit conflict review
   and M6-08/M6-09.
3. **Server-backed collaboration / hosted auth** — out of scope; M6-08 marks hosted auth as a future
   consideration, local-first remains the default.
4. **Silent discard of stale offline changes** — rejected; offline changes stay queued/conflicting
   with explicit resolution and history.

## Consequences and limitations

- Single-process, in-memory module; no transport, no real-time fan-out, no persistence beyond
  caller-driven snapshots, no UI in this slice.
- The revision model requires clients to rebase/resolve explicitly; it does not auto-merge text or
  node-internal edits. Merge safety is key-granular.
- Comment lifecycle is model-level; orphaned-comment diagnostics are not implemented here.
- Presence is advisory TTL state, not a security boundary; authorization is re-checked per call.
- Approval is pending; maintainer review must accept or reject this ADR before signoff.

## Approval record

- Approver: _pending_
- Decision: _pending_
- Date: _pending_
