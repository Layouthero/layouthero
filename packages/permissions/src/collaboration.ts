// C6-05 concurrent work and team control — collaboration module.
// Revision-based concurrency with explicit conflict resolution (no silent overwrite),
// ephemeral presence, offline queue with reconnect replay, comment lifecycle with
// tombstones/history, role/scope permission enforcement, snapshot recovery and
// project isolation. Uses @layouthero/core IDs and canonical JSON only.
import { canonicalJson, isValidId, parseId } from "@layouthero/core";
import type {
  AuditEntry,
  PermissionGrant,
  PermissionManager,
  PermissionScope,
  Role,
} from "./types";
import { ROLE_SCOPES } from "./types";
import { createPermissionManager } from "./manager";

export type CollaborationErrorCode =
  | "MALFORMED_INPUT"
  | "PROJECT_EXISTS"
  | "PROJECT_NOT_FOUND"
  | "ALREADY_MEMBER"
  | "NOT_MEMBER"
  | "CROSS_PROJECT"
  | "FORBIDDEN"
  | "REVOKED_GRANT"
  | "SESSION_NOT_FOUND"
  | "SESSION_OFFLINE"
  | "NOT_FOUND"
  | "REVISION_CONFLICT"
  | "ALREADY_RESOLVED"
  | "DUPLICATE_OP_MISMATCH"
  | "MERGE_OVERLAP"
  | "INVALID_RESOLUTION"
  | "NOT_COMMENT_AUTHOR"
  | "COMMENT_EXISTS"
  | "COMMENT_DELETED"
  | "COMMENT_RESOLVED";

export interface FailureResult {
  ok: false;
  code: CollaborationErrorCode;
  reason: string;
  current_revision?: number;
  base_revision?: number;
  conflict_id?: string;
  overlapping_keys?: string[];
  current_version?: number;
  pending?: PendingChange[];
}

export type CollaborationResult<T extends object = Record<string, never>> =
  | ({ ok: true } & T)
  | FailureResult;

export type ConflictResolution = "keep_local" | "accept_remote" | "merge";
export type PresenceStatus = "online" | "away" | "offline";

export interface EditOperation {
  op: "set" | "delete";
  key: string;
  value?: unknown;
}

export interface EditRequest {
  expected_revision: number;
  op_id: string;
  operations: EditOperation[];
  target_project_id?: string;
}

export interface SubmitEditSuccess {
  status: "applied" | "queued" | "duplicate";
  revision: number;
  op_id: string;
  queue_id?: string;
  duplicate?: boolean;
}

export type PendingChangeStatus =
  | "queued"
  | "conflict"
  | "applied"
  | "duplicate"
  | "resolved_remote"
  | "denied";

export interface PendingChange {
  queue_id: string;
  op_id: string;
  actor_id: string;
  base_revision: number;
  operations: EditOperation[];
  status: PendingChangeStatus;
  created_at: string;
  updated_at: string;
  conflict_reason?: string;
  resolution?: ConflictResolution;
  resolved_at?: string;
  resolution_revision?: number;
}

export interface ReplayOutcome {
  queue_id: string;
  op_id: string;
  status: "applied" | "duplicate" | "conflict" | "denied";
  revision: number;
  conflict_id?: string;
  reason?: string;
  base_revision?: number;
  current_revision?: number;
}

export interface SessionInfo {
  session_id: string;
  project_id: string;
  actor_id: string;
  role: Role;
  online: boolean;
}

export interface PresenceCursor {
  x: number;
  y: number;
  node_id?: string;
}

export interface PresenceEntry {
  session_id: string;
  actor_id: string;
  role: Role;
  status: PresenceStatus;
  cursor?: PresenceCursor;
  selection?: string[];
  last_seen_at: string;
  expires_at: number;
}

export interface PresenceUpdate {
  status?: "online" | "away";
  cursor?: PresenceCursor | null;
  selection?: string[] | null;
}

export type RoomEventKind =
  | "edit"
  | "change_queued"
  | "change_resolved"
  | "comment_created"
  | "comment_edited"
  | "comment_resolved"
  | "comment_deleted";

export interface RoomEvent {
  seq: number;
  kind: RoomEventKind;
  at: string;
  actor_id: string;
  revision: number;
  op_id?: string;
  queue_id?: string;
  comment_id?: string;
  keys?: string[];
  resolution?: ConflictResolution;
}

export interface DocumentHistoryEntry {
  revision: number;
  kind: "edit";
  at: string;
  actor_id: string;
  op_id: string;
  operations: EditOperation[];
  keys: string[];
  resolution?: ConflictResolution;
  queue_id?: string;
}

export interface CommentAnchor {
  node_id?: string;
  x?: number;
  y?: number;
}

export type CommentHistoryAction = "created" | "edited" | "resolved" | "deleted";

export interface CommentHistoryEntry {
  action: CommentHistoryAction;
  at: string;
  actor_id: string;
  version: number;
  body?: string;
  previous_body?: string;
}

export interface CommentRecord {
  id: string;
  project_id: string;
  author_id: string;
  body: string;
  status: "open" | "resolved" | "deleted";
  tombstone: boolean;
  version: number;
  created_at: string;
  updated_at: string;
  anchor?: CommentAnchor;
  resolved_at?: string;
  resolved_by?: string;
  deleted_at?: string;
  deleted_by?: string;
  history: CommentHistoryEntry[];
}

export interface ProcessedOperation {
  op_id: string;
  actor_id: string;
  digest: string;
  revision: number;
}

export interface SnapshotMember {
  actor_id: string;
  role: Role;
  display_name?: string;
  joined_at: string;
  revoked: boolean;
  revoked_at?: string;
  revoke_reason?: string;
}

export interface SnapshotSession {
  session_id: string;
  actor_id: string;
  online: boolean;
  invalidated: boolean;
  last_seen_revision: number;
  last_seen_event_seq: number;
  last_seen_at: string;
  presence: PresenceEntry;
  changes: PendingChange[];
}

export interface CollaborationSnapshot {
  schema: "layouthero-collaboration-snapshot-v1";
  exported_at: string;
  project_id: string;
  created_at: string;
  revision: number;
  content: Record<string, unknown>;
  history: DocumentHistoryEntry[];
  comments: CommentRecord[];
  events: RoomEvent[];
  processed: ProcessedOperation[];
  key_revisions: Array<{ key: string; revision: number }>;
  members: SnapshotMember[];
  sessions: SnapshotSession[];
}

export interface CollaborationHubOptions {
  now?: () => number;
  presence_ttl_ms?: number;
  max_operations_per_edit?: number;
  max_value_bytes?: number;
  max_key_length?: number;
  max_comment_length?: number;
}

interface MemberState {
  actor_id: string;
  role: Role;
  project_id: string;
  display_name?: string;
  joined_at: string;
  permissions: PermissionManager;
  grants: PermissionGrant[];
  revoked: boolean;
  revoked_at?: string;
  revoke_reason?: string;
}

interface SessionState {
  session_id: string;
  actor_id: string;
  project_id: string;
  online: boolean;
  invalidated: boolean;
  last_seen_revision: number;
  last_seen_event_seq: number;
  last_seen_at: string;
  presence: PresenceEntry;
  changes: Map<string, PendingChange>;
  queue_order: string[];
}

interface ProjectRoom {
  project_id: string;
  created_at: string;
  revision: number;
  content: Record<string, unknown>;
  members: Map<string, MemberState>;
  sessions: Map<string, SessionState>;
  comments: Map<string, CommentRecord>;
  history: DocumentHistoryEntry[];
  processed: Map<string, ProcessedOperation>;
  key_revisions: Map<string, number>;
  events: RoomEvent[];
  event_seq: number;
}

interface LocatedSession {
  room: ProjectRoom;
  session: SessionState;
  member: MemberState;
}

const IDENTIFIER_RE = /^[A-Za-z0-9][A-Za-z0-9._:-]{0,127}$/;
const DANGEROUS_KEYS = new Set(["__proto__", "prototype", "constructor"]);
const CONTROL_RE = /[\u0000-\u001f\u007f]/;

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === "object" && value !== null && !Array.isArray(value);
}

function isFailure(value: unknown): value is FailureResult {
  return typeof value === "object" && value !== null && (value as { ok?: unknown }).ok === false;
}

function failure(
  code: CollaborationErrorCode,
  reason: string,
  extra: Omit<FailureResult, "ok" | "code" | "reason"> = {},
): FailureResult {
  return { ok: false, code, reason, ...extra };
}

function malformed(detail: string): FailureResult {
  return failure("MALFORMED_INPUT", detail);
}

function validateIdentifier(value: unknown): value is string {
  return typeof value === "string" && IDENTIFIER_RE.test(value) && isValidId(value);
}

function validateText(value: unknown): value is string {
  return typeof value === "string" && value.length > 0 && value.length <= 128 && !CONTROL_RE.test(value);
}

function isSafeDocumentKey(key: string, maxLength: number): boolean {
  return (
    key.length > 0 &&
    key.length <= maxLength &&
    !CONTROL_RE.test(key) &&
    !DANGEROUS_KEYS.has(key) &&
    !/\s/.test(key) &&
    key.trim() === key
  );
}

function cloneJson<T>(value: T): T {
  return JSON.parse(JSON.stringify(value)) as T;
}

function newId(prefix: string): string {
  const cryptoObj = globalThis.crypto as { randomUUID?: () => string } | undefined;
  const uuid = cryptoObj?.randomUUID?.();
  if (uuid) return `${prefix}-${uuid}`;
  return `${prefix}-${Date.now().toString(36)}-${Math.random().toString(36).slice(2, 12)}`;
}

function uniqueKeys(operations: EditOperation[]): string[] {
  const keys: string[] = [];
  for (const op of operations) if (!keys.includes(op.key)) keys.push(op.key);
  return keys;
}

function validateJsonValue(value: unknown, maxBytes: number): string | null {
  const seen = new Set<object>();
  const walk = (v: unknown, depth: number, path: string): string | null => {
    if (v === null || typeof v === "string" || typeof v === "boolean") return null;
    if (typeof v === "number") return Number.isFinite(v) ? null : `${path}: non-finite number`;
    if (typeof v !== "object") return `${path}: unsupported value type '${typeof v}'`;
    if (depth > 32) return `${path}: nesting too deep`;
    if (seen.has(v)) return `${path}: circular reference`;
    seen.add(v);
    if (Array.isArray(v)) {
      for (let i = 0; i < v.length; i++) {
        const err = walk(v[i], depth + 1, `${path}[${i}]`);
        if (err) {
          seen.delete(v);
          return err;
        }
      }
    } else {
      const proto = Object.getPrototypeOf(v);
      if (proto !== Object.prototype && proto !== null) {
        seen.delete(v);
        return `${path}: unsupported object type`;
      }
      for (const key of Object.keys(v as Record<string, unknown>)) {
        if (key.length > 256 || CONTROL_RE.test(key) || DANGEROUS_KEYS.has(key)) {
          seen.delete(v);
          return `${path}: unsafe object key`;
        }
        const err = walk((v as Record<string, unknown>)[key], depth + 1, `${path}.${key}`);
        if (err) {
          seen.delete(v);
          return err;
        }
      }
    }
    seen.delete(v);
    return null;
  };
  const err = walk(value, 0, "$");
  if (err) return err;
  let serialized: string | undefined;
  try {
    serialized = JSON.stringify(value);
  } catch {
    return "$: value is not JSON serializable";
  }
  if (serialized === undefined) return "$: value is not JSON serializable";
  if (serialized.length > maxBytes) return `$: value exceeds ${maxBytes} bytes`;
  return null;
}

interface OperationLimits {
  maxOperations: number;
  maxKeyLength: number;
  maxValueBytes: number;
}

function validateOperations(
  raw: unknown,
  limits: OperationLimits,
): { ok: true; operations: EditOperation[] } | { ok: false; reason: string } {
  if (!Array.isArray(raw) || raw.length === 0) {
    return { ok: false, reason: "operations must be a non-empty array" };
  }
  if (raw.length > limits.maxOperations) {
    return { ok: false, reason: `operations exceed limit of ${limits.maxOperations}` };
  }
  const operations: EditOperation[] = [];
  for (let i = 0; i < raw.length; i++) {
    const item = raw[i];
    if (!isRecord(item)) return { ok: false, reason: `operations[${i}] must be an object` };
    const op = item.op;
    if (op !== "set" && op !== "delete") {
      return { ok: false, reason: `operations[${i}].op must be 'set' or 'delete'` };
    }
    const key = item.key;
    if (typeof key !== "string" || !isSafeDocumentKey(key, limits.maxKeyLength)) {
      return { ok: false, reason: `operations[${i}].key is invalid` };
    }
    if (op === "set") {
      if (!Object.prototype.hasOwnProperty.call(item, "value")) {
        return { ok: false, reason: `operations[${i}].value is required for set` };
      }
      const valueError = validateJsonValue(item.value, limits.maxValueBytes);
      if (valueError) return { ok: false, reason: `operations[${i}].value ${valueError}` };
      operations.push({ op: "set", key, value: cloneJson(item.value) });
    } else {
      operations.push({ op: "delete", key });
    }
  }
  return { ok: true, operations };
}

function validateCursor(raw: unknown): { ok: true; cursor: PresenceCursor } | { ok: false; reason: string } {
  if (!isRecord(raw)) return { ok: false, reason: "cursor must be an object" };
  const x = raw.x;
  const y = raw.y;
  if (typeof x !== "number" || !Number.isFinite(x)) return { ok: false, reason: "cursor.x must be a finite number" };
  if (typeof y !== "number" || !Number.isFinite(y)) return { ok: false, reason: "cursor.y must be a finite number" };
  const cursor: PresenceCursor = { x, y };
  if (raw.node_id !== undefined) {
    if (!validateIdentifier(raw.node_id)) return { ok: false, reason: "cursor.node_id is invalid" };
    cursor.node_id = raw.node_id;
  }
  return { ok: true, cursor };
}

function validateSelection(raw: unknown): { ok: true; selection: string[] } | { ok: false; reason: string } {
  if (!Array.isArray(raw) || raw.length > 64) {
    return { ok: false, reason: "selection must be an array of at most 64 ids" };
  }
  const selection: string[] = [];
  for (const item of raw) {
    if (!validateIdentifier(item)) return { ok: false, reason: "selection contains an invalid id" };
    if (!selection.includes(item)) selection.push(item);
  }
  return { ok: true, selection };
}

function validateAnchor(raw: unknown): { ok: true; anchor: CommentAnchor } | { ok: false; reason: string } {
  if (!isRecord(raw)) return { ok: false, reason: "anchor must be an object" };
  const anchor: CommentAnchor = {};
  if (raw.node_id !== undefined) {
    if (!validateIdentifier(raw.node_id)) return { ok: false, reason: "anchor.node_id is invalid" };
    anchor.node_id = raw.node_id;
  }
  if (raw.x !== undefined) {
    if (typeof raw.x !== "number" || !Number.isFinite(raw.x)) {
      return { ok: false, reason: "anchor.x must be a finite number" };
    }
    anchor.x = raw.x;
  }
  if (raw.y !== undefined) {
    if (typeof raw.y !== "number" || !Number.isFinite(raw.y)) {
      return { ok: false, reason: "anchor.y must be a finite number" };
    }
    anchor.y = raw.y;
  }
  if (anchor.node_id === undefined && anchor.x === undefined && anchor.y === undefined) {
    return { ok: false, reason: "anchor must include node_id, x or y" };
  }
  return { ok: true, anchor };
}

export class CollaborationHub {
  private readonly now: () => number;
  private readonly presenceTtlMs: number;
  private readonly limits: OperationLimits;
  private readonly maxCommentLength: number;
  private readonly rooms = new Map<string, ProjectRoom>();
  private readonly sessionIndex = new Map<string, string>();

  constructor(options: CollaborationHubOptions = {}) {
    this.now = options.now ?? (() => Date.now());
    this.presenceTtlMs = options.presence_ttl_ms ?? 30_000;
    this.limits = {
      maxOperations: options.max_operations_per_edit ?? 64,
      maxKeyLength: options.max_key_length ?? 128,
      maxValueBytes: options.max_value_bytes ?? 262_144,
    };
    this.maxCommentLength = options.max_comment_length ?? 4000;
  }

  private nowIso(): string {
    return new Date(this.now()).toISOString();
  }

  private createMember(
    room: ProjectRoom,
    actorId: string,
    role: Role,
    grantedBy: string,
    displayName?: string,
  ): MemberState {
    const pid = parseId(room.project_id);
    const permissions = createPermissionManager({
      actor_id: actorId,
      actor_kind: role,
      project_id: pid,
    });
    const grants: PermissionGrant[] = [];
    for (const scope of ROLE_SCOPES[role]) {
      grants.push(permissions.grant(scope, grantedBy, pid));
    }
    const member: MemberState = {
      actor_id: actorId,
      role,
      project_id: room.project_id,
      ...(displayName !== undefined ? { display_name: displayName } : {}),
      joined_at: this.nowIso(),
      permissions,
      grants,
      revoked: false,
    };
    room.members.set(actorId, member);
    permissions.audit("member:joined", "allowed", pid, undefined, { role });
    return member;
  }

  private locateSession(sessionId: unknown): LocatedSession | FailureResult {
    if (!validateIdentifier(sessionId)) return malformed("session_id is invalid");
    const projectId = this.sessionIndex.get(sessionId);
    if (projectId === undefined) {
      return failure("SESSION_NOT_FOUND", `session '${sessionId}' not found`, { pending: [] });
    }
    const room = this.rooms.get(projectId);
    const session = room?.sessions.get(sessionId);
    if (!room || !session) {
      return failure("SESSION_NOT_FOUND", `session '${sessionId}' not found`, { pending: [] });
    }
    if (session.invalidated) {
      return failure("SESSION_NOT_FOUND", `session '${sessionId}' was invalidated`, { pending: [] });
    }
    const member = room.members.get(session.actor_id);
    if (!member) return failure("NOT_MEMBER", `actor '${session.actor_id}' is not a member`);
    return { room, session, member };
  }

  private authorize(
    room: ProjectRoom,
    session: SessionState,
    scope: PermissionScope,
    action: string,
  ): FailureResult | null {
    const member = room.members.get(session.actor_id);
    if (!member) return failure("NOT_MEMBER", `actor '${session.actor_id}' is not a member`);
    const pid = parseId(room.project_id);
    if (member.revoked) {
      member.permissions.audit(action, "denied", pid, "REVOKED_GRANT: member access revoked");
      return failure("REVOKED_GRANT", `access for actor '${session.actor_id}' is revoked`);
    }
    const decision = member.permissions.can(scope, pid);
    if (!decision.ok) {
      const code: CollaborationErrorCode = /revoked/i.test(decision.reason) ? "REVOKED_GRANT" : "FORBIDDEN";
      member.permissions.audit(action, "denied", pid, `${code}: ${decision.reason}`);
      return failure(code, decision.reason);
    }
    return null;
  }

  private auditAllowed(room: ProjectRoom, session: SessionState, action: string, metadata?: Record<string, unknown>): void {
    const member = room.members.get(session.actor_id);
    member?.permissions.audit(action, "allowed", parseId(room.project_id), undefined, metadata);
  }

  private auditDenied(
    room: ProjectRoom,
    session: SessionState,
    action: string,
    reason: string,
    metadata?: Record<string, unknown>,
  ): void {
    const member = room.members.get(session.actor_id);
    member?.permissions.audit(action, "denied", parseId(room.project_id), reason, metadata);
  }

  private addEvent(
    room: ProjectRoom,
    event: Omit<RoomEvent, "seq" | "revision" | "at"> & { at?: string },
  ): RoomEvent {
    room.event_seq += 1;
    const full: RoomEvent = {
      seq: room.event_seq,
      revision: room.revision,
      at: event.at ?? this.nowIso(),
      ...event,
    };
    room.events.push(full);
    return full;
  }

  private syncSession(session: SessionState, room: ProjectRoom, at: string): void {
    session.last_seen_revision = room.revision;
    session.last_seen_event_seq = room.event_seq;
    session.last_seen_at = at;
  }

  private makePresence(
    room: ProjectRoom,
    session: SessionState,
    status: PresenceStatus,
    preserveCursor: boolean,
  ): PresenceEntry {
    const now = this.now();
    const at = new Date(now).toISOString();
    const role = room.members.get(session.actor_id)?.role ?? "viewer";
    const entry: PresenceEntry = {
      session_id: session.session_id,
      actor_id: session.actor_id,
      role,
      status,
      last_seen_at: at,
      expires_at: status === "offline" ? now : now + this.presenceTtlMs,
    };
    if (preserveCursor) {
      if (session.presence.cursor !== undefined) entry.cursor = cloneJson(session.presence.cursor);
      if (session.presence.selection !== undefined) entry.selection = [...session.presence.selection];
    }
    return entry;
  }

  createProject(
    projectId: string,
    initialContent: Record<string, unknown> = {},
  ): CollaborationResult<{ project_id: string; revision: number; created_at: string }> {
    if (!validateIdentifier(projectId)) return malformed("project_id is invalid");
    if (this.rooms.has(projectId)) {
      return failure("PROJECT_EXISTS", `project '${projectId}' already exists`);
    }
    if (!isRecord(initialContent)) return malformed("initial content must be an object");
    const content: Record<string, unknown> = {};
    const keys = Object.keys(initialContent);
    if (keys.length > 1000) return malformed("initial content has too many keys");
    for (const key of keys) {
      if (!isSafeDocumentKey(key, this.limits.maxKeyLength)) {
        return malformed(`initial content key is invalid`);
      }
      const valueError = validateJsonValue(initialContent[key], this.limits.maxValueBytes);
      if (valueError) return malformed(`initial content key '${key}' ${valueError}`);
      content[key] = cloneJson(initialContent[key]);
    }
    const createdAt = this.nowIso();
    const room: ProjectRoom = {
      project_id: projectId,
      created_at: createdAt,
      revision: 0,
      content,
      members: new Map(),
      sessions: new Map(),
      comments: new Map(),
      history: [],
      processed: new Map(),
      key_revisions: new Map(),
      events: [],
      event_seq: 0,
    };
    this.rooms.set(projectId, room);
    return { ok: true, project_id: projectId, revision: room.revision, created_at: createdAt };
  }

  private validateRole(role: unknown): role is Role {
    return typeof role === "string" && Object.prototype.hasOwnProperty.call(ROLE_SCOPES, role);
  }

  private addMember(
    room: ProjectRoom,
    actorId: string,
    role: Role,
    grantedBy: string,
    displayName?: string,
  ): CollaborationResult<{ actor_id: string; role: Role; scopes: PermissionScope[]; grants: string[] }> {
    const existing = room.members.get(actorId);
    if (existing && !existing.revoked) {
      return failure("ALREADY_MEMBER", `actor '${actorId}' is already a member of '${room.project_id}'`);
    }
    if (existing) {
      // Explicit re-grant after revocation: old sessions never resurrect.
      for (const session of room.sessions.values()) {
        if (session.actor_id === actorId) {
          session.invalidated = true;
          session.online = false;
          session.presence = this.makePresence(room, session, "offline", false);
        }
      }
      room.members.delete(actorId);
    }
    const member = this.createMember(room, actorId, role, grantedBy, displayName);
    return {
      ok: true,
      actor_id: actorId,
      role,
      scopes: [...ROLE_SCOPES[role]],
      grants: member.grants.map((g) => g.id),
    };
  }

  grantAccess(
    projectId: string,
    actorId: string,
    role: Role,
    grantedBy: string,
    options: { display_name?: string } = {},
  ): CollaborationResult<{ actor_id: string; role: Role; scopes: PermissionScope[]; grants: string[] }> {
    if (!validateIdentifier(projectId)) return malformed("project_id is invalid");
    if (!validateIdentifier(actorId)) return malformed("actor_id is invalid");
    if (!this.validateRole(role)) return malformed("role is invalid");
    if (!validateText(grantedBy)) return malformed("granted_by is invalid");
    if (options.display_name !== undefined && !validateText(options.display_name)) {
      return malformed("display_name is invalid");
    }
    const room = this.rooms.get(projectId);
    if (!room) return failure("PROJECT_NOT_FOUND", `project '${projectId}' not found`);
    return this.addMember(room, actorId, role, grantedBy, options.display_name);
  }

  inviteMember(
    sessionId: string,
    actorId: string,
    role: Role,
    displayName?: string,
  ): CollaborationResult<{ actor_id: string; role: Role; scopes: PermissionScope[]; grants: string[] }> {
    const located = this.locateSession(sessionId);
    if (isFailure(located)) return located;
    const { room, session, member } = located;
    const denied = this.authorize(room, session, "write", "member:invite");
    if (denied) return denied;
    if (member.role !== "owner") {
      this.auditDenied(room, session, "member:invite", "FORBIDDEN: only owner can invite");
      return failure("FORBIDDEN", "only owner can invite members");
    }
    if (!validateIdentifier(actorId)) return malformed("actor_id is invalid");
    if (!this.validateRole(role)) return malformed("role is invalid");
    if (displayName !== undefined && !validateText(displayName)) return malformed("display_name is invalid");
    const result = this.addMember(room, actorId, role, session.actor_id, displayName);
    if (!result.ok) {
      this.auditDenied(room, session, "member:invite", result.code, { actor_id: actorId });
      return result;
    }
    this.auditAllowed(room, session, "member:invite", { actor_id: actorId, role });
    return result;
  }

  private revokeInternal(room: ProjectRoom, actorId: string, reason?: string, revokedBy?: string): number {
    const member = room.members.get(actorId);
    if (!member || member.revoked) return 0;
    const at = this.nowIso();
    let count = 0;
    for (const grant of member.grants) {
      if (!grant.revoked) {
        if (member.permissions.revoke(grant.id, reason)) count += 1;
      }
    }
    member.revoked = true;
    member.revoked_at = at;
    if (reason !== undefined) member.revoke_reason = reason;
    for (const session of room.sessions.values()) {
      if (session.actor_id === actorId) {
        session.online = false;
        session.presence = this.makePresence(room, session, "offline", true);
        session.last_seen_at = at;
      }
    }
    member.permissions.audit("member:revoked", "allowed", parseId(room.project_id), reason, {
      ...(revokedBy !== undefined ? { revoked_by: revokedBy } : {}),
    });
    return count;
  }

  revokeAccess(
    projectId: string,
    actorId: string,
    reason?: string,
    revokedBy?: string,
  ): CollaborationResult<{ actor_id: string; revoked: true; revoked_grants: number }> {
    if (!validateIdentifier(projectId)) return malformed("project_id is invalid");
    if (!validateIdentifier(actorId)) return malformed("actor_id is invalid");
    if (reason !== undefined && (typeof reason !== "string" || reason.length > 256 || CONTROL_RE.test(reason))) {
      return malformed("reason is invalid");
    }
    const room = this.rooms.get(projectId);
    if (!room) return failure("PROJECT_NOT_FOUND", `project '${projectId}' not found`);
    const member = room.members.get(actorId);
    if (!member) return failure("NOT_MEMBER", `actor '${actorId}' is not a member of '${projectId}'`);
    const revokedGrants = this.revokeInternal(room, actorId, reason, revokedBy);
    return { ok: true, actor_id: actorId, revoked: true, revoked_grants: revokedGrants };
  }

  revokeMember(
    sessionId: string,
    actorId: string,
    reason?: string,
  ): CollaborationResult<{ actor_id: string; revoked: true; revoked_grants: number }> {
    const located = this.locateSession(sessionId);
    if (isFailure(located)) return located;
    const { room, session, member } = located;
    const denied = this.authorize(room, session, "write", "member:revoke");
    if (denied) return denied;
    if (member.role !== "owner") {
      this.auditDenied(room, session, "member:revoke", "FORBIDDEN: only owner can revoke");
      return failure("FORBIDDEN", "only owner can revoke members");
    }
    if (!validateIdentifier(actorId)) return malformed("actor_id is invalid");
    if (reason !== undefined && (typeof reason !== "string" || reason.length > 256 || CONTROL_RE.test(reason))) {
      return malformed("reason is invalid");
    }
    const target = room.members.get(actorId);
    if (!target) return failure("NOT_MEMBER", `actor '${actorId}' is not a member`);
    const revokedGrants = this.revokeInternal(room, actorId, reason, session.actor_id);
    this.auditAllowed(room, session, "member:revoke", { actor_id: actorId });
    return { ok: true, actor_id: actorId, revoked: true, revoked_grants: revokedGrants };
  }

  openSession(
    projectId: string,
    actorId: string,
  ): CollaborationResult<{ session: SessionInfo; revision: number }> {
    if (!validateIdentifier(projectId)) return malformed("project_id is invalid");
    if (!validateIdentifier(actorId)) return malformed("actor_id is invalid");
    const room = this.rooms.get(projectId);
    if (!room) return failure("PROJECT_NOT_FOUND", `project '${projectId}' not found`);
    const member = room.members.get(actorId);
    if (!member) {
      let memberElsewhere = false;
      for (const [otherId, other] of this.rooms) {
        if (otherId !== projectId && other.members.has(actorId)) memberElsewhere = true;
      }
      if (memberElsewhere) {
        return failure("CROSS_PROJECT", `actor '${actorId}' has no membership in project '${projectId}'`);
      }
      return failure("NOT_MEMBER", `actor '${actorId}' is not a member of project '${projectId}'`);
    }
    const pid = parseId(projectId);
    if (member.revoked) {
      member.permissions.audit("collab:session", "denied", pid, "REVOKED_GRANT: member access revoked");
      return failure("REVOKED_GRANT", `access for actor '${actorId}' is revoked`);
    }
    const decision = member.permissions.can("preview", pid);
    if (!decision.ok) {
      const code: CollaborationErrorCode = /revoked/i.test(decision.reason) ? "REVOKED_GRANT" : "FORBIDDEN";
      member.permissions.audit("collab:session", "denied", pid, `${code}: ${decision.reason}`);
      return failure(code, decision.reason);
    }
    const sessionId = newId("sess");
    const at = this.nowIso();
    const session: SessionState = {
      session_id: sessionId,
      actor_id: actorId,
      project_id: projectId,
      online: true,
      invalidated: false,
      last_seen_revision: room.revision,
      last_seen_event_seq: room.event_seq,
      last_seen_at: at,
      presence: {
        session_id: sessionId,
        actor_id: actorId,
        role: member.role,
        status: "online",
        last_seen_at: at,
        expires_at: this.now() + this.presenceTtlMs,
      },
      changes: new Map(),
      queue_order: [],
    };
    room.sessions.set(sessionId, session);
    this.sessionIndex.set(sessionId, projectId);
    member.permissions.audit("collab:session", "allowed", pid, undefined, { session_id: sessionId });
    const info: SessionInfo = {
      session_id: sessionId,
      project_id: projectId,
      actor_id: actorId,
      role: member.role,
      online: true,
    };
    return { ok: true, session: info, revision: room.revision };
  }

  disconnectSession(sessionId: string): CollaborationResult<{ session_id: string; online: false; revision: number }> {
    const located = this.locateSession(sessionId);
    if (isFailure(located)) return located;
    const { room, session } = located;
    const at = this.nowIso();
    session.online = false;
    session.presence = this.makePresence(room, session, "offline", true);
    session.last_seen_at = at;
    if (!located.member.revoked) this.auditAllowed(room, session, "collab:disconnect");
    return { ok: true, session_id: session.session_id, online: false, revision: room.revision };
  }

  updatePresence(
    sessionId: string,
    update: PresenceUpdate,
  ): CollaborationResult<{ presence: PresenceEntry }> {
    const located = this.locateSession(sessionId);
    if (isFailure(located)) return located;
    const { room, session } = located;
    const denied = this.authorize(room, session, "preview", "collab:presence");
    if (denied) return denied;
    if (!session.online) return failure("SESSION_OFFLINE", "session is offline; reconnect before updating presence");
    const raw: unknown = update;
    if (!isRecord(raw)) return malformed("presence update must be an object");
    let status: PresenceStatus = session.presence.status === "away" ? "away" : "online";
    if (raw.status !== undefined) {
      if (raw.status !== "online" && raw.status !== "away") {
        return malformed("presence status must be 'online' or 'away'");
      }
      status = raw.status;
    }
    let cursor = session.presence.cursor;
    if (raw.cursor !== undefined) {
      if (raw.cursor === null) {
        cursor = undefined;
      } else {
        const parsed = validateCursor(raw.cursor);
        if (!parsed.ok) return malformed(parsed.reason);
        cursor = parsed.cursor;
      }
    }
    let selection = session.presence.selection;
    if (raw.selection !== undefined) {
      if (raw.selection === null) {
        selection = undefined;
      } else {
        const parsed = validateSelection(raw.selection);
        if (!parsed.ok) return malformed(parsed.reason);
        selection = parsed.selection;
      }
    }
    const now = this.now();
    const at = new Date(now).toISOString();
    const role = room.members.get(session.actor_id)?.role ?? "viewer";
    const presence: PresenceEntry = {
      session_id: session.session_id,
      actor_id: session.actor_id,
      role,
      status,
      last_seen_at: at,
      expires_at: now + this.presenceTtlMs,
    };
    if (cursor !== undefined) presence.cursor = cloneJson(cursor);
    if (selection !== undefined) presence.selection = [...selection];
    session.presence = presence;
    session.last_seen_at = at;
    this.auditAllowed(room, session, "collab:presence", { status });
    return { ok: true, presence: cloneJson(presence) };
  }

  listPresence(
    sessionId: string,
    options: { include_offline?: boolean } = {},
  ): CollaborationResult<{ participants: PresenceEntry[]; revision: number }> {
    const located = this.locateSession(sessionId);
    if (isFailure(located)) return located;
    const { room, session } = located;
    const denied = this.authorize(room, session, "preview", "collab:presence_list");
    if (denied) return denied;
    const raw: unknown = options;
    if (!isRecord(raw)) return malformed("options must be an object");
    if (raw.include_offline !== undefined && typeof raw.include_offline !== "boolean") {
      return malformed("include_offline must be a boolean");
    }
    const includeOffline = raw.include_offline === true;
    const now = this.now();
    const participants: PresenceEntry[] = [];
    for (const entry of room.sessions.values()) {
      if (entry.invalidated) continue;
      const member = room.members.get(entry.actor_id);
      const expired = entry.presence.expires_at <= now;
      const effectiveStatus: PresenceStatus =
        !entry.online || expired || entry.presence.status === "offline" ? "offline" : entry.presence.status;
      if (!includeOffline && effectiveStatus === "offline") continue;
      const copy = cloneJson(entry.presence);
      copy.role = member?.role ?? copy.role;
      copy.status = effectiveStatus;
      participants.push(copy);
    }
    participants.sort((a, b) => a.session_id.localeCompare(b.session_id));
    return { ok: true, participants, revision: room.revision };
  }

  private validateEditRequest(
    raw: unknown,
    expectedProjectId: string,
  ): { ok: true; request: Required<Pick<EditRequest, "expected_revision" | "op_id" | "operations">> } | FailureResult {
    if (!isRecord(raw)) return malformed("edit request must be an object");
    if (raw.target_project_id !== undefined) {
      if (typeof raw.target_project_id !== "string" || raw.target_project_id.length > 128) {
        return malformed("target_project_id is invalid");
      }
      if (raw.target_project_id !== expectedProjectId) {
        return failure(
          "CROSS_PROJECT",
          `target project '${raw.target_project_id}' is outside '${expectedProjectId}'`,
        );
      }
    }
    const expectedRevision = raw.expected_revision;
    if (
      typeof expectedRevision !== "number" ||
      !Number.isInteger(expectedRevision) ||
      expectedRevision < 0 ||
      !Number.isSafeInteger(expectedRevision)
    ) {
      return malformed("expected_revision must be a non-negative integer");
    }
    if (!validateIdentifier(raw.op_id)) return malformed("op_id is invalid");
    const parsed = validateOperations(raw.operations, this.limits);
    if (!parsed.ok) return malformed(parsed.reason);
    return {
      ok: true,
      request: { expected_revision: expectedRevision, op_id: raw.op_id, operations: parsed.operations },
    };
  }

  private applyEditToRoom(
    room: ProjectRoom,
    session: SessionState,
    operations: EditOperation[],
    opId: string,
    at: string,
    resolution?: ConflictResolution,
    queueId?: string,
  ): number {
    const next: Record<string, unknown> = {};
    for (const key of Object.keys(room.content)) next[key] = room.content[key];
    for (const op of operations) {
      if (op.op === "set") next[op.key] = cloneJson(op.value);
      else delete next[op.key];
    }
    room.revision += 1;
    room.content = next;
    const keys = uniqueKeys(operations);
    const digest = canonicalJson(operations);
    room.processed.set(opId, {
      op_id: opId,
      actor_id: session.actor_id,
      digest,
      revision: room.revision,
    });
    for (const key of keys) room.key_revisions.set(key, room.revision);
    const entry: DocumentHistoryEntry = {
      revision: room.revision,
      kind: "edit",
      at,
      actor_id: session.actor_id,
      op_id: opId,
      operations: cloneJson(operations),
      keys,
      ...(resolution !== undefined ? { resolution } : {}),
      ...(queueId !== undefined ? { queue_id: queueId } : {}),
    };
    room.history.push(entry);
    this.addEvent(room, {
      kind: "edit",
      at,
      actor_id: session.actor_id,
      op_id: opId,
      keys,
      ...(resolution !== undefined ? { resolution } : {}),
      ...(queueId !== undefined ? { queue_id: queueId } : {}),
    });
    this.syncSession(session, room, at);
    return room.revision;
  }

  submitEdit(sessionId: string, request: EditRequest): CollaborationResult<SubmitEditSuccess> {
    const located = this.locateSession(sessionId);
    if (isFailure(located)) return located;
    const { room, session } = located;
    const denied = this.authorize(room, session, "write", "collab:edit");
    if (denied) return denied;
    const raw: unknown = request;
    if (!isRecord(raw)) return malformed("edit request must be an object");
    if (raw.target_project_id !== undefined && raw.target_project_id !== room.project_id) {
      if (typeof raw.target_project_id === "string" && raw.target_project_id.length <= 128) {
        this.auditDenied(room, session, "collab:edit", "CROSS_PROJECT", {
          target_project_id: raw.target_project_id,
        });
        return failure(
          "CROSS_PROJECT",
          `target project '${raw.target_project_id}' is outside '${room.project_id}'`,
        );
      }
    }
    const parsed = this.validateEditRequest(raw, room.project_id);
    if (!parsed.ok) {
      if (parsed.code === "CROSS_PROJECT") {
        this.auditDenied(room, session, "collab:edit", "CROSS_PROJECT");
      } else {
        this.auditDenied(room, session, "collab:edit", "MALFORMED_INPUT");
      }
      return parsed;
    }
    const { expected_revision, op_id, operations } = parsed.request;
    const digest = canonicalJson(operations);
    const now = this.nowIso();
    const processed = room.processed.get(op_id);
    if (processed) {
      if (processed.actor_id === session.actor_id && processed.digest === digest) {
        session.last_seen_revision = Math.max(session.last_seen_revision, processed.revision);
        this.auditAllowed(room, session, "collab:edit", { op_id, duplicate: true, revision: processed.revision });
        return { ok: true, status: "duplicate", revision: room.revision, op_id };
      }
      this.auditDenied(room, session, "collab:edit", "DUPLICATE_OP_MISMATCH", { op_id });
      return failure("DUPLICATE_OP_MISMATCH", `op_id '${op_id}' was already used with a different payload`);
    }
    for (const change of session.changes.values()) {
      if (change.op_id !== op_id) continue;
      if (canonicalJson(change.operations) !== digest) {
        this.auditDenied(room, session, "collab:edit", "DUPLICATE_OP_MISMATCH", { op_id });
        return failure("DUPLICATE_OP_MISMATCH", `op_id '${op_id}' is pending with a different payload`);
      }
      if (!session.online) {
        if (change.status === "queued" || change.status === "conflict") {
          return { ok: true, status: "queued", revision: room.revision, op_id, queue_id: change.queue_id, duplicate: true };
        }
        return { ok: true, status: "duplicate", revision: room.revision, op_id };
      }
      if (change.status === "conflict" || change.status === "queued") {
        this.auditDenied(room, session, "collab:edit", "REVISION_CONFLICT", { op_id });
        return failure(
          "REVISION_CONFLICT",
          `change for op_id '${op_id}' is already pending explicit resolution`,
          {
            conflict_id: change.queue_id,
            base_revision: change.base_revision,
            current_revision: room.revision,
          },
        );
      }
      return { ok: true, status: "duplicate", revision: room.revision, op_id };
    }
    if (!session.online) {
      const queueId = newId("chg");
      const change: PendingChange = {
        queue_id: queueId,
        op_id,
        actor_id: session.actor_id,
        base_revision: expected_revision,
        operations: cloneJson(operations),
        status: "queued",
        created_at: now,
        updated_at: now,
      };
      session.changes.set(queueId, change);
      session.queue_order.push(queueId);
      this.addEvent(room, {
        kind: "change_queued",
        at: now,
        actor_id: session.actor_id,
        op_id,
        queue_id: queueId,
        keys: uniqueKeys(operations),
      });
      this.syncSession(session, room, now);
      this.auditAllowed(room, session, "collab:queue", { op_id, base_revision: expected_revision });
      return { ok: true, status: "queued", revision: room.revision, op_id, queue_id: queueId };
    }
    if (expected_revision !== room.revision) {
      const conflictId = newId("chg");
      const change: PendingChange = {
        queue_id: conflictId,
        op_id,
        actor_id: session.actor_id,
        base_revision: expected_revision,
        operations: cloneJson(operations),
        status: "conflict",
        conflict_reason: "REVISION_CONFLICT",
        created_at: now,
        updated_at: now,
      };
      session.changes.set(conflictId, change);
      session.queue_order.push(conflictId);
      this.auditDenied(room, session, "collab:edit", "REVISION_CONFLICT", {
        op_id,
        base_revision: expected_revision,
        current_revision: room.revision,
      });
      return failure(
        "REVISION_CONFLICT",
        `revision conflict: expected ${expected_revision}, current ${room.revision}`,
        {
          conflict_id: conflictId,
          base_revision: expected_revision,
          current_revision: room.revision,
        },
      );
    }
    const revision = this.applyEditToRoom(room, session, operations, op_id, now);
    this.auditAllowed(room, session, "collab:edit", { op_id, revision });
    return { ok: true, status: "applied", revision, op_id };
  }

  resolveChange(
    sessionId: string,
    queueId: string,
    resolution: ConflictResolution,
  ): CollaborationResult<{
    status: "applied" | "resolved_remote" | "duplicate";
    applied: boolean;
    revision: number;
    resolution: ConflictResolution;
    queue_id: string;
  }> {
    const located = this.locateSession(sessionId);
    if (isFailure(located)) return located;
    const { room, session } = located;
    const denied = this.authorize(room, session, "write", "collab:resolve");
    if (denied) return denied;
    if (!validateIdentifier(queueId)) return malformed("queue_id is invalid");
    if (resolution !== "keep_local" && resolution !== "accept_remote" && resolution !== "merge") {
      this.auditDenied(room, session, "collab:resolve", "INVALID_RESOLUTION");
      return failure("INVALID_RESOLUTION", `resolution '${String(resolution)}' is not supported`);
    }
    const change = session.changes.get(queueId);
    if (!change) return failure("NOT_FOUND", `change '${queueId}' not found`);
    if (change.status !== "queued" && change.status !== "conflict") {
      return failure("ALREADY_RESOLVED", `change '${queueId}' is already resolved (${change.status})`);
    }
    const now = this.nowIso();
    const keys = uniqueKeys(change.operations);
    if (resolution === "accept_remote") {
      change.status = "resolved_remote";
      change.resolution = "accept_remote";
      change.updated_at = now;
      change.resolved_at = now;
      delete change.conflict_reason;
      this.addEvent(room, {
        kind: "change_resolved",
        at: now,
        actor_id: session.actor_id,
        op_id: change.op_id,
        queue_id: change.queue_id,
        keys,
        resolution: "accept_remote",
      });
      this.syncSession(session, room, now);
      this.auditAllowed(room, session, "collab:resolve", { queue_id: queueId, resolution });
      return {
        ok: true,
        status: "resolved_remote",
        applied: false,
        revision: room.revision,
        resolution,
        queue_id: queueId,
      };
    }
    const digest = canonicalJson(change.operations);
    const processed = room.processed.get(change.op_id);
    if (processed) {
      if (processed.actor_id !== change.actor_id || processed.digest !== digest) {
        this.auditDenied(room, session, "collab:resolve", "DUPLICATE_OP_MISMATCH", { queue_id: queueId });
        return failure("DUPLICATE_OP_MISMATCH", `op_id '${change.op_id}' was already used with a different payload`);
      }
      change.status = "duplicate";
      change.resolution = resolution;
      change.resolved_at = now;
      change.updated_at = now;
      change.resolution_revision = processed.revision;
      return {
        ok: true,
        status: "duplicate",
        applied: false,
        revision: room.revision,
        resolution,
        queue_id: queueId,
      };
    }
    if (resolution === "merge") {
      const overlapping = keys.filter((key) => (room.key_revisions.get(key) ?? -1) > change.base_revision);
      if (overlapping.length > 0) {
        change.status = "conflict";
        change.conflict_reason = "MERGE_OVERLAP";
        change.updated_at = now;
        this.auditDenied(room, session, "collab:resolve", "MERGE_OVERLAP", {
          queue_id: queueId,
          overlapping_keys: overlapping,
        });
        return failure(
          "MERGE_OVERLAP",
          `merge cannot safely apply across changed keys: ${overlapping.join(",")}`,
          {
            conflict_id: queueId,
            overlapping_keys: overlapping,
            base_revision: change.base_revision,
            current_revision: room.revision,
          },
        );
      }
    }
    const revision = this.applyEditToRoom(
      room,
      session,
      change.operations,
      change.op_id,
      now,
      resolution,
      change.queue_id,
    );
    change.status = "applied";
    change.resolution = resolution;
    change.resolved_at = now;
    change.updated_at = now;
    change.resolution_revision = revision;
    delete change.conflict_reason;
    this.auditAllowed(room, session, "collab:resolve", { queue_id: queueId, resolution, revision });
    return {
      ok: true,
      status: "applied",
      applied: true,
      revision,
      resolution,
      queue_id: queueId,
    };
  }

  private pendingChangesOf(session: SessionState, includeResolved: boolean): PendingChange[] {
    const list: PendingChange[] = [];
    for (const id of session.queue_order) {
      const change = session.changes.get(id);
      if (!change) continue;
      const unresolved = change.status === "queued" || change.status === "conflict";
      if (includeResolved || unresolved) list.push(cloneJson(change));
    }
    return list;
  }

  reconnectSession(sessionId: string): CollaborationResult<{
    session_id: string;
    revision: number;
    missed_events: RoomEvent[];
    replay: ReplayOutcome[];
    pending_conflicts: PendingChange[];
  }> {
    const located = this.locateSession(sessionId);
    if (isFailure(located)) return located;
    const { room, session, member } = located;
    const pid = parseId(room.project_id);
    if (member.revoked) {
      member.permissions.audit("collab:reconnect", "denied", pid, "REVOKED_GRANT: member access revoked");
      return failure("REVOKED_GRANT", `access for actor '${session.actor_id}' is revoked`, {
        pending: this.pendingChangesOf(session, false),
      });
    }
    const denied = this.authorize(room, session, "preview", "collab:reconnect");
    if (denied) {
      return { ...denied, pending: this.pendingChangesOf(session, false) };
    }
    const now = this.nowIso();
    session.online = true;
    session.presence = this.makePresence(room, session, "online", true);
    session.last_seen_at = now;
    const missedEvents = room.events
      .filter((event) => event.seq > session.last_seen_event_seq)
      .map((event) => cloneJson(event));
    const replay: ReplayOutcome[] = [];
    const queued = session.queue_order
      .map((id) => session.changes.get(id))
      .filter((change): change is PendingChange => change !== undefined && change.status === "queued");
    for (const change of queued) {
      const at = this.nowIso();
      const processed = room.processed.get(change.op_id);
      const digest = canonicalJson(change.operations);
      if (processed) {
        if (processed.actor_id === change.actor_id && processed.digest === digest) {
          change.status = "duplicate";
          change.updated_at = at;
          change.resolution_revision = processed.revision;
          session.last_seen_revision = Math.max(session.last_seen_revision, processed.revision);
          replay.push({
            queue_id: change.queue_id,
            op_id: change.op_id,
            status: "duplicate",
            revision: room.revision,
          });
        } else {
          change.status = "denied";
          change.conflict_reason = "DUPLICATE_OP_MISMATCH";
          change.updated_at = at;
          replay.push({
            queue_id: change.queue_id,
            op_id: change.op_id,
            status: "denied",
            reason: "DUPLICATE_OP_MISMATCH",
            revision: room.revision,
          });
        }
        continue;
      }
      const writeDecision = member.permissions.can("write", pid);
      if (!writeDecision.ok) {
        const code: CollaborationErrorCode = /revoked/i.test(writeDecision.reason)
          ? "REVOKED_GRANT"
          : "FORBIDDEN";
        change.status = "denied";
        change.conflict_reason = code;
        change.updated_at = at;
        replay.push({
          queue_id: change.queue_id,
          op_id: change.op_id,
          status: "denied",
          reason: code,
          revision: room.revision,
        });
        continue;
      }
      if (change.base_revision !== room.revision) {
        change.status = "conflict";
        change.conflict_reason = "REVISION_CONFLICT";
        change.updated_at = at;
        this.auditDenied(room, session, "collab:replay", "REVISION_CONFLICT", {
          queue_id: change.queue_id,
          base_revision: change.base_revision,
          current_revision: room.revision,
        });
        replay.push({
          queue_id: change.queue_id,
          op_id: change.op_id,
          status: "conflict",
          conflict_id: change.queue_id,
          reason: "REVISION_CONFLICT",
          base_revision: change.base_revision,
          current_revision: room.revision,
          revision: room.revision,
        });
        continue;
      }
      const revision = this.applyEditToRoom(
        room,
        session,
        change.operations,
        change.op_id,
        at,
        undefined,
        change.queue_id,
      );
      change.status = "applied";
      change.updated_at = at;
      change.resolution_revision = revision;
      delete change.conflict_reason;
      this.auditAllowed(room, session, "collab:replay", { queue_id: change.queue_id, revision });
      replay.push({
        queue_id: change.queue_id,
        op_id: change.op_id,
        status: "applied",
        revision,
      });
    }
    this.syncSession(session, room, this.nowIso());
    const pendingConflicts = this.pendingChangesOf(session, false).filter((c) => c.status === "conflict");
    this.auditAllowed(room, session, "collab:reconnect", {
      replayed: replay.length,
      conflicts: pendingConflicts.length,
    });
    return {
      ok: true,
      session_id: session.session_id,
      revision: room.revision,
      missed_events: missedEvents,
      replay,
      pending_conflicts: pendingConflicts,
    };
  }

  getDocument(
    sessionId: string,
  ): CollaborationResult<{ project_id: string; revision: number; content: Record<string, unknown> }> {
    const located = this.locateSession(sessionId);
    if (isFailure(located)) return located;
    const { room, session } = located;
    const denied = this.authorize(room, session, "preview", "collab:read");
    if (denied) return denied;
    this.syncSession(session, room, this.nowIso());
    return {
      ok: true,
      project_id: room.project_id,
      revision: room.revision,
      content: cloneJson(room.content),
    };
  }

  getHistory(
    sessionId: string,
    options: { since_revision?: number } = {},
  ): CollaborationResult<{ entries: DocumentHistoryEntry[] }> {
    const located = this.locateSession(sessionId);
    if (isFailure(located)) return located;
    const { room, session } = located;
    const denied = this.authorize(room, session, "preview", "collab:history");
    if (denied) return denied;
    const raw: unknown = options;
    if (!isRecord(raw)) return malformed("options must be an object");
    if (
      raw.since_revision !== undefined &&
      (typeof raw.since_revision !== "number" ||
        !Number.isInteger(raw.since_revision) ||
        raw.since_revision < 0)
    ) {
      return malformed("since_revision must be a non-negative integer");
    }
    const since = raw.since_revision as number | undefined;
    const entries = room.history
      .filter((entry) => since === undefined || entry.revision > since)
      .map((entry) => cloneJson(entry));
    return { ok: true, entries };
  }

  getPendingChanges(sessionId: string): CollaborationResult<{ changes: PendingChange[] }> {
    const located = this.locateSession(sessionId);
    if (isFailure(located)) return located;
    const { room, session } = located;
    const denied = this.authorize(room, session, "preview", "collab:pending");
    if (denied) return denied;
    return { ok: true, changes: this.pendingChangesOf(session, false) };
  }

  getChangeHistory(sessionId: string): CollaborationResult<{ changes: PendingChange[] }> {
    const located = this.locateSession(sessionId);
    if (isFailure(located)) return located;
    const { room, session } = located;
    const denied = this.authorize(room, session, "preview", "collab:change_history");
    if (denied) return denied;
    return { ok: true, changes: this.pendingChangesOf(session, true) };
  }

  getAuditLog(sessionId: string): CollaborationResult<{ entries: AuditEntry[] }> {
    const located = this.locateSession(sessionId);
    if (isFailure(located)) return located;
    const { room, session, member } = located;
    const denied = this.authorize(room, session, "audit_read", "audit:read");
    if (denied) return denied;
    return { ok: true, entries: cloneJson(member.permissions.getAuditLog()) };
  }

  private validateCommentBody(body: unknown): string | null {
    if (typeof body !== "string") return "comment body must be a string";
    if (body.trim().length === 0) return "comment body must not be empty";
    if (body.length > this.maxCommentLength) {
      return `comment body exceeds ${this.maxCommentLength} characters`;
    }
    if (CONTROL_RE.test(body.replace(/\n/g, " ").replace(/\t/g, " "))) {
      return "comment body contains control characters";
    }
    return null;
  }

  createComment(
    sessionId: string,
    request: { body: string; comment_id?: string; anchor?: CommentAnchor },
  ): CollaborationResult<{ comment: CommentRecord }> {
    const located = this.locateSession(sessionId);
    if (isFailure(located)) return located;
    const { room, session } = located;
    const denied = this.authorize(room, session, "write", "comment:create");
    if (denied) return denied;
    const raw: unknown = request;
    if (!isRecord(raw)) return malformed("comment request must be an object");
    const bodyError = this.validateCommentBody(raw.body);
    if (bodyError) {
      this.auditDenied(room, session, "comment:create", "MALFORMED_INPUT");
      return malformed(bodyError);
    }
    let commentId: string;
    if (raw.comment_id !== undefined) {
      if (!validateIdentifier(raw.comment_id)) {
        this.auditDenied(room, session, "comment:create", "MALFORMED_INPUT");
        return malformed("comment_id is invalid");
      }
      if (room.comments.has(raw.comment_id)) {
        this.auditDenied(room, session, "comment:create", "COMMENT_EXISTS", { comment_id: raw.comment_id });
        return failure("COMMENT_EXISTS", `comment '${raw.comment_id}' already exists`);
      }
      commentId = raw.comment_id;
    } else {
      commentId = newId("cmt");
    }
    let anchor: CommentAnchor | undefined;
    if (raw.anchor !== undefined) {
      const parsed = validateAnchor(raw.anchor);
      if (!parsed.ok) {
        this.auditDenied(room, session, "comment:create", "MALFORMED_INPUT");
        return malformed(parsed.reason);
      }
      anchor = parsed.anchor;
    }
    const now = this.nowIso();
    const body = raw.body as string;
    const comment: CommentRecord = {
      id: commentId,
      project_id: room.project_id,
      author_id: session.actor_id,
      body,
      status: "open",
      tombstone: false,
      version: 1,
      created_at: now,
      updated_at: now,
      ...(anchor !== undefined ? { anchor: cloneJson(anchor) } : {}),
      history: [{ action: "created", at: now, actor_id: session.actor_id, version: 1, body }],
    };
    room.comments.set(commentId, comment);
    this.addEvent(room, {
      kind: "comment_created",
      at: now,
      actor_id: session.actor_id,
      comment_id: commentId,
    });
    this.syncSession(session, room, now);
    this.auditAllowed(room, session, "comment:create", { comment_id: commentId });
    return { ok: true, comment: cloneJson(comment) };
  }

  private locateComment(
    room: ProjectRoom,
    session: SessionState,
    commentId: unknown,
    action: string,
  ): { comment: CommentRecord } | FailureResult {
    if (!validateIdentifier(commentId)) return malformed("comment_id is invalid");
    const comment = room.comments.get(commentId);
    if (!comment) {
      this.auditDenied(room, session, action, "NOT_FOUND", { comment_id: commentId });
      return failure("NOT_FOUND", `comment '${commentId}' not found`);
    }
    return { comment };
  }

  editComment(
    sessionId: string,
    commentId: string,
    request: { body: string; expected_version?: number },
  ): CollaborationResult<{ comment: CommentRecord }> {
    const located = this.locateSession(sessionId);
    if (isFailure(located)) return located;
    const { room, session, member } = located;
    const denied = this.authorize(room, session, "write", "comment:edit");
    if (denied) return denied;
    const found = this.locateComment(room, session, commentId, "comment:edit");
    if (isFailure(found)) return found;
    const { comment } = found;
    if (comment.status === "deleted") {
      this.auditDenied(room, session, "comment:edit", "COMMENT_DELETED", { comment_id: commentId });
      return failure("COMMENT_DELETED", `comment '${commentId}' is deleted`);
    }
    if (comment.status === "resolved") {
      this.auditDenied(room, session, "comment:edit", "COMMENT_RESOLVED", { comment_id: commentId });
      return failure("COMMENT_RESOLVED", `comment '${commentId}' is resolved`);
    }
    if (comment.author_id !== session.actor_id && member.role !== "owner") {
      this.auditDenied(room, session, "comment:edit", "NOT_COMMENT_AUTHOR", { comment_id: commentId });
      return failure("NOT_COMMENT_AUTHOR", "only the comment author or owner can edit a comment");
    }
    const raw: unknown = request;
    if (!isRecord(raw)) return malformed("comment edit request must be an object");
    const bodyError = this.validateCommentBody(raw.body);
    if (bodyError) {
      this.auditDenied(room, session, "comment:edit", "MALFORMED_INPUT", { comment_id: commentId });
      return malformed(bodyError);
    }
    if (raw.expected_version !== undefined) {
      if (
        typeof raw.expected_version !== "number" ||
        !Number.isInteger(raw.expected_version) ||
        raw.expected_version < 1
      ) {
        return malformed("expected_version must be a positive integer");
      }
      if (raw.expected_version !== comment.version) {
        this.auditDenied(room, session, "comment:edit", "REVISION_CONFLICT", { comment_id: commentId });
        return failure(
          "REVISION_CONFLICT",
          `comment version conflict: expected ${raw.expected_version}, current ${comment.version}`,
          { current_version: comment.version },
        );
      }
    }
    const now = this.nowIso();
    const previous = comment.body;
    const body = raw.body as string;
    comment.version += 1;
    comment.body = body;
    comment.updated_at = now;
    comment.history.push({
      action: "edited",
      at: now,
      actor_id: session.actor_id,
      version: comment.version,
      body,
      previous_body: previous,
    });
    this.addEvent(room, {
      kind: "comment_edited",
      at: now,
      actor_id: session.actor_id,
      comment_id: comment.id,
    });
    this.syncSession(session, room, now);
    this.auditAllowed(room, session, "comment:edit", { comment_id: comment.id });
    return { ok: true, comment: cloneJson(comment) };
  }

  resolveComment(sessionId: string, commentId: string): CollaborationResult<{ comment: CommentRecord }> {
    const located = this.locateSession(sessionId);
    if (isFailure(located)) return located;
    const { room, session } = located;
    const denied = this.authorize(room, session, "write", "comment:resolve");
    if (denied) return denied;
    const found = this.locateComment(room, session, commentId, "comment:resolve");
    if (isFailure(found)) return found;
    const { comment } = found;
    if (comment.status === "deleted") {
      this.auditDenied(room, session, "comment:resolve", "COMMENT_DELETED", { comment_id: commentId });
      return failure("COMMENT_DELETED", `comment '${commentId}' is deleted`);
    }
    if (comment.status === "resolved") {
      this.auditDenied(room, session, "comment:resolve", "ALREADY_RESOLVED", { comment_id: commentId });
      return failure("ALREADY_RESOLVED", `comment '${commentId}' is already resolved`);
    }
    const now = this.nowIso();
    comment.version += 1;
    comment.status = "resolved";
    comment.resolved_at = now;
    comment.resolved_by = session.actor_id;
    comment.updated_at = now;
    comment.history.push({
      action: "resolved",
      at: now,
      actor_id: session.actor_id,
      version: comment.version,
    });
    this.addEvent(room, {
      kind: "comment_resolved",
      at: now,
      actor_id: session.actor_id,
      comment_id: comment.id,
    });
    this.syncSession(session, room, now);
    this.auditAllowed(room, session, "comment:resolve", { comment_id: comment.id });
    return { ok: true, comment: cloneJson(comment) };
  }

  deleteComment(sessionId: string, commentId: string): CollaborationResult<{ comment: CommentRecord }> {
    const located = this.locateSession(sessionId);
    if (isFailure(located)) return located;
    const { room, session, member } = located;
    const denied = this.authorize(room, session, "write", "comment:delete");
    if (denied) return denied;
    const found = this.locateComment(room, session, commentId, "comment:delete");
    if (isFailure(found)) return found;
    const { comment } = found;
    if (comment.status === "deleted") {
      this.auditDenied(room, session, "comment:delete", "COMMENT_DELETED", { comment_id: commentId });
      return failure("COMMENT_DELETED", `comment '${commentId}' is already deleted`);
    }
    if (comment.author_id !== session.actor_id && member.role !== "owner") {
      this.auditDenied(room, session, "comment:delete", "NOT_COMMENT_AUTHOR", { comment_id: commentId });
      return failure("NOT_COMMENT_AUTHOR", "only the comment author or owner can delete a comment");
    }
    const now = this.nowIso();
    const previous = comment.body;
    comment.version += 1;
    comment.status = "deleted";
    comment.tombstone = true;
    comment.body = "";
    comment.deleted_at = now;
    comment.deleted_by = session.actor_id;
    comment.updated_at = now;
    comment.history.push({
      action: "deleted",
      at: now,
      actor_id: session.actor_id,
      version: comment.version,
      body: "",
      previous_body: previous,
    });
    this.addEvent(room, {
      kind: "comment_deleted",
      at: now,
      actor_id: session.actor_id,
      comment_id: comment.id,
    });
    this.syncSession(session, room, now);
    this.auditAllowed(room, session, "comment:delete", { comment_id: comment.id });
    return { ok: true, comment: cloneJson(comment) };
  }

  listComments(
    sessionId: string,
    options: { include_deleted?: boolean } = {},
  ): CollaborationResult<{ comments: CommentRecord[] }> {
    const located = this.locateSession(sessionId);
    if (isFailure(located)) return located;
    const { room, session } = located;
    const denied = this.authorize(room, session, "preview", "comment:list");
    if (denied) return denied;
    const raw: unknown = options;
    if (!isRecord(raw)) return malformed("options must be an object");
    if (raw.include_deleted !== undefined && typeof raw.include_deleted !== "boolean") {
      return malformed("include_deleted must be a boolean");
    }
    const includeDeleted = raw.include_deleted === true;
    const comments = Array.from(room.comments.values())
      .filter((comment) => includeDeleted || !comment.tombstone)
      .sort((a, b) => a.created_at.localeCompare(b.created_at) || a.id.localeCompare(b.id))
      .map((comment) => cloneJson(comment));
    return { ok: true, comments };
  }

  getCommentHistory(
    sessionId: string,
    commentId: string,
  ): CollaborationResult<{
    comment_id: string;
    status: CommentRecord["status"];
    tombstone: boolean;
    history: CommentHistoryEntry[];
  }> {
    const located = this.locateSession(sessionId);
    if (isFailure(located)) return located;
    const { room, session } = located;
    const denied = this.authorize(room, session, "preview", "comment:history");
    if (denied) return denied;
    const found = this.locateComment(room, session, commentId, "comment:history");
    if (isFailure(found)) return found;
    const { comment } = found;
    return {
      ok: true,
      comment_id: comment.id,
      status: comment.status,
      tombstone: comment.tombstone,
      history: cloneJson(comment.history),
    };
  }

  snapshotProject(projectId: string): CollaborationResult<{ snapshot: CollaborationSnapshot }> {
    if (!validateIdentifier(projectId)) return malformed("project_id is invalid");
    const room = this.rooms.get(projectId);
    if (!room) return failure("PROJECT_NOT_FOUND", `project '${projectId}' not found`);
    const snapshot: CollaborationSnapshot = {
      schema: "layouthero-collaboration-snapshot-v1",
      exported_at: this.nowIso(),
      project_id: room.project_id,
      created_at: room.created_at,
      revision: room.revision,
      content: cloneJson(room.content),
      history: cloneJson(room.history),
      comments: Array.from(room.comments.values()).map((c) => cloneJson(c)),
      events: cloneJson(room.events),
      processed: Array.from(room.processed.values()).map((p) => cloneJson(p)),
      key_revisions: Array.from(room.key_revisions.entries()).map(([key, revision]) => ({ key, revision })),
      members: Array.from(room.members.values()).map((m) => ({
        actor_id: m.actor_id,
        role: m.role,
        ...(m.display_name !== undefined ? { display_name: m.display_name } : {}),
        joined_at: m.joined_at,
        revoked: m.revoked,
        ...(m.revoked_at !== undefined ? { revoked_at: m.revoked_at } : {}),
        ...(m.revoke_reason !== undefined ? { revoke_reason: m.revoke_reason } : {}),
      })),
      sessions: Array.from(room.sessions.values()).map((s) => ({
        session_id: s.session_id,
        actor_id: s.actor_id,
        online: s.online,
        invalidated: s.invalidated,
        last_seen_revision: s.last_seen_revision,
        last_seen_event_seq: s.last_seen_event_seq,
        last_seen_at: s.last_seen_at,
        presence: cloneJson(s.presence),
        changes: s.queue_order
          .map((id) => s.changes.get(id))
          .filter((c): c is PendingChange => c !== undefined)
          .map((c) => cloneJson(c)),
      })),
    };
    return { ok: true, snapshot };
  }

  restoreProject(snapshot: unknown): CollaborationResult<{ project_id: string; revision: number }> {
    if (!isRecord(snapshot)) return malformed("snapshot must be an object");
    if (snapshot.schema !== "layouthero-collaboration-snapshot-v1") {
      return malformed("snapshot schema is invalid");
    }
    const projectId = snapshot.project_id;
    if (!validateIdentifier(projectId)) return malformed("snapshot project_id is invalid");
    if (this.rooms.has(projectId)) {
      return failure("PROJECT_EXISTS", `project '${projectId}' already exists`);
    }
    if (typeof snapshot.created_at !== "string" || snapshot.created_at.length === 0) {
      return malformed("snapshot created_at is invalid");
    }
    const revision = snapshot.revision;
    if (typeof revision !== "number" || !Number.isInteger(revision) || revision < 0) {
      return malformed("snapshot revision is invalid");
    }
    if (!isRecord(snapshot.content)) return malformed("snapshot content must be an object");
    const content: Record<string, unknown> = {};
    const contentKeys = Object.keys(snapshot.content);
    if (contentKeys.length > 1000) return malformed("snapshot content has too many keys");
    for (const key of contentKeys) {
      if (!isSafeDocumentKey(key, this.limits.maxKeyLength)) return malformed("snapshot content key is invalid");
      const valueError = validateJsonValue(snapshot.content[key], this.limits.maxValueBytes);
      if (valueError) return malformed(`snapshot content key '${key}' ${valueError}`);
      content[key] = cloneJson(snapshot.content[key]);
    }
    if (
      !Array.isArray(snapshot.history) ||
      !Array.isArray(snapshot.comments) ||
      !Array.isArray(snapshot.events) ||
      !Array.isArray(snapshot.processed) ||
      !Array.isArray(snapshot.key_revisions) ||
      !Array.isArray(snapshot.members) ||
      !Array.isArray(snapshot.sessions)
    ) {
      return malformed("snapshot arrays are missing");
    }
    const members = new Map<string, MemberState>();
    for (const raw of snapshot.members as unknown[]) {
      if (
        !isRecord(raw) ||
        !validateIdentifier(raw.actor_id) ||
        !this.validateRole(raw.role) ||
        typeof raw.joined_at !== "string" ||
        typeof raw.revoked !== "boolean"
      ) {
        return malformed("snapshot member is invalid");
      }
      if (raw.display_name !== undefined && !validateText(raw.display_name)) {
        return malformed("snapshot member display_name is invalid");
      }
      if (raw.revoked_at !== undefined && typeof raw.revoked_at !== "string") {
        return malformed("snapshot member revoked_at is invalid");
      }
      if (raw.revoke_reason !== undefined && typeof raw.revoke_reason !== "string") {
        return malformed("snapshot member revoke_reason is invalid");
      }
      if (members.has(raw.actor_id)) return malformed("snapshot has duplicate member");
      const pid = parseId(projectId);
      const permissions = createPermissionManager({
        actor_id: raw.actor_id,
        actor_kind: raw.role,
        project_id: pid,
      });
      const grants: PermissionGrant[] = [];
      for (const scope of ROLE_SCOPES[raw.role]) {
        grants.push(permissions.grant(scope, "snapshot-restore", pid));
      }
      if (raw.revoked) {
        for (const grant of grants) permissions.revoke(grant.id, "revoked in snapshot");
      }
      const member: MemberState = {
        actor_id: raw.actor_id,
        role: raw.role,
        project_id: projectId,
        ...(raw.display_name !== undefined ? { display_name: raw.display_name } : {}),
        joined_at: raw.joined_at,
        permissions,
        grants,
        revoked: raw.revoked,
        ...(raw.revoked_at !== undefined ? { revoked_at: raw.revoked_at } : {}),
        ...(raw.revoke_reason !== undefined ? { revoke_reason: raw.revoke_reason } : {}),
      };
      members.set(raw.actor_id, member);
    }
    const sessions = new Map<string, SessionState>();
    const newSessionIds: string[] = [];
    for (const raw of snapshot.sessions as unknown[]) {
      if (
        !isRecord(raw) ||
        !validateIdentifier(raw.session_id) ||
        !validateIdentifier(raw.actor_id) ||
        typeof raw.online !== "boolean" ||
        typeof raw.invalidated !== "boolean" ||
        typeof raw.last_seen_at !== "string" ||
        !Number.isInteger(raw.last_seen_revision) ||
        (raw.last_seen_revision as number) < 0 ||
        !Number.isInteger(raw.last_seen_event_seq) ||
        (raw.last_seen_event_seq as number) < 0 ||
        !isRecord(raw.presence) ||
        !Array.isArray(raw.changes)
      ) {
        return malformed("snapshot session is invalid");
      }
      if (!members.has(raw.actor_id)) return malformed("snapshot session actor is not a member");
      if (sessions.has(raw.session_id) || this.sessionIndex.has(raw.session_id)) {
        return malformed("snapshot has duplicate session");
      }
      const presenceRaw = raw.presence;
      if (
        presenceRaw.session_id !== raw.session_id ||
        presenceRaw.actor_id !== raw.actor_id ||
        (presenceRaw.status !== "online" && presenceRaw.status !== "away" && presenceRaw.status !== "offline") ||
        typeof presenceRaw.last_seen_at !== "string" ||
        typeof presenceRaw.expires_at !== "number" ||
        !Number.isFinite(presenceRaw.expires_at)
      ) {
        return malformed("snapshot session presence is invalid");
      }
      let cursor: PresenceCursor | undefined;
      if (presenceRaw.cursor !== undefined) {
        const parsed = validateCursor(presenceRaw.cursor);
        if (!parsed.ok) return malformed("snapshot session cursor is invalid");
        cursor = parsed.cursor;
      }
      let selection: string[] | undefined;
      if (presenceRaw.selection !== undefined) {
        const parsed = validateSelection(presenceRaw.selection);
        if (!parsed.ok) return malformed("snapshot session selection is invalid");
        selection = parsed.selection;
      }
      const member = members.get(raw.actor_id)!;
      const presence: PresenceEntry = {
        session_id: raw.session_id,
        actor_id: raw.actor_id,
        role: member.role,
        status: "offline",
        last_seen_at: presenceRaw.last_seen_at,
        expires_at: this.now(),
        ...(cursor !== undefined ? { cursor } : {}),
        ...(selection !== undefined ? { selection } : {}),
      };
      const changes = new Map<string, PendingChange>();
      const queueOrder: string[] = [];
      for (const rawChange of raw.changes as unknown[]) {
        if (
          !isRecord(rawChange) ||
          !validateIdentifier(rawChange.queue_id) ||
          !validateIdentifier(rawChange.op_id) ||
          !validateIdentifier(rawChange.actor_id) ||
          typeof rawChange.base_revision !== "number" ||
          !Number.isInteger(rawChange.base_revision) ||
          rawChange.base_revision < 0 ||
          typeof rawChange.created_at !== "string" ||
          typeof rawChange.updated_at !== "string" ||
          !(
            rawChange.status === "queued" ||
            rawChange.status === "conflict" ||
            rawChange.status === "applied" ||
            rawChange.status === "duplicate" ||
            rawChange.status === "resolved_remote" ||
            rawChange.status === "denied"
          )
        ) {
          return malformed("snapshot change is invalid");
        }
        const parsedOps = validateOperations(rawChange.operations, this.limits);
        if (!parsedOps.ok) return malformed("snapshot change operations are invalid");
        if (rawChange.conflict_reason !== undefined && typeof rawChange.conflict_reason !== "string") {
          return malformed("snapshot change conflict_reason is invalid");
        }
        if (
          rawChange.resolution !== undefined &&
          rawChange.resolution !== "keep_local" &&
          rawChange.resolution !== "accept_remote" &&
          rawChange.resolution !== "merge"
        ) {
          return malformed("snapshot change resolution is invalid");
        }
        if (rawChange.resolved_at !== undefined && typeof rawChange.resolved_at !== "string") {
          return malformed("snapshot change resolved_at is invalid");
        }
        if (
          rawChange.resolution_revision !== undefined &&
          (typeof rawChange.resolution_revision !== "number" ||
            !Number.isInteger(rawChange.resolution_revision) ||
            rawChange.resolution_revision < 0)
        ) {
          return malformed("snapshot change resolution_revision is invalid");
        }
        if (changes.has(rawChange.queue_id)) return malformed("snapshot has duplicate change");
        const change: PendingChange = {
          queue_id: rawChange.queue_id,
          op_id: rawChange.op_id,
          actor_id: rawChange.actor_id,
          base_revision: rawChange.base_revision,
          operations: parsedOps.operations,
          status: rawChange.status,
          created_at: rawChange.created_at,
          updated_at: rawChange.updated_at,
          ...(rawChange.conflict_reason !== undefined ? { conflict_reason: rawChange.conflict_reason } : {}),
          ...(rawChange.resolution !== undefined ? { resolution: rawChange.resolution } : {}),
          ...(rawChange.resolved_at !== undefined ? { resolved_at: rawChange.resolved_at } : {}),
          ...(rawChange.resolution_revision !== undefined
            ? { resolution_revision: rawChange.resolution_revision }
            : {}),
        };
        changes.set(change.queue_id, change);
        queueOrder.push(change.queue_id);
      }
      sessions.set(raw.session_id, {
        session_id: raw.session_id,
        actor_id: raw.actor_id,
        project_id: projectId,
        online: false,
        invalidated: raw.invalidated,
        last_seen_revision: raw.last_seen_revision as number,
        last_seen_event_seq: raw.last_seen_event_seq as number,
        last_seen_at: raw.last_seen_at,
        presence,
        changes,
        queue_order: queueOrder,
      });
      newSessionIds.push(raw.session_id);
    }
    const comments = new Map<string, CommentRecord>();
    for (const raw of snapshot.comments as unknown[]) {
      if (
        !isRecord(raw) ||
        !validateIdentifier(raw.id) ||
        raw.project_id !== projectId ||
        !validateIdentifier(raw.author_id) ||
        typeof raw.body !== "string" ||
        (raw.body.length > 0 && (raw.body.length > this.maxCommentLength || this.validateCommentBody(raw.body) !== null)) ||
        (raw.status !== "open" && raw.status !== "resolved" && raw.status !== "deleted") ||
        typeof raw.tombstone !== "boolean" ||
        typeof raw.version !== "number" ||
        !Number.isInteger(raw.version) ||
        raw.version < 1 ||
        typeof raw.created_at !== "string" ||
        typeof raw.updated_at !== "string" ||
        !Array.isArray(raw.history)
      ) {
        return malformed("snapshot comment is invalid");
      }
      if (comments.has(raw.id)) return malformed("snapshot has duplicate comment");
      let anchor: CommentAnchor | undefined;
      if (raw.anchor !== undefined) {
        const parsed = validateAnchor(raw.anchor);
        if (!parsed.ok) return malformed("snapshot comment anchor is invalid");
        anchor = parsed.anchor;
      }
      const history: CommentHistoryEntry[] = [];
      for (const rawEntry of raw.history as unknown[]) {
        if (
          !isRecord(rawEntry) ||
          (rawEntry.action !== "created" &&
            rawEntry.action !== "edited" &&
            rawEntry.action !== "resolved" &&
            rawEntry.action !== "deleted") ||
          typeof rawEntry.at !== "string" ||
          !validateIdentifier(rawEntry.actor_id) ||
          typeof rawEntry.version !== "number" ||
          !Number.isInteger(rawEntry.version) ||
          rawEntry.version < 1 ||
          (rawEntry.body !== undefined && typeof rawEntry.body !== "string") ||
          (rawEntry.previous_body !== undefined && typeof rawEntry.previous_body !== "string")
        ) {
          return malformed("snapshot comment history is invalid");
        }
        history.push({
          action: rawEntry.action,
          at: rawEntry.at,
          actor_id: rawEntry.actor_id,
          version: rawEntry.version,
          ...(rawEntry.body !== undefined ? { body: rawEntry.body } : {}),
          ...(rawEntry.previous_body !== undefined ? { previous_body: rawEntry.previous_body } : {}),
        });
      }
      const optionalString = (value: unknown): string | undefined => (typeof value === "string" ? value : undefined);
      const comment: CommentRecord = {
        id: raw.id,
        project_id: projectId,
        author_id: raw.author_id,
        body: raw.body,
        status: raw.status,
        tombstone: raw.tombstone,
        version: raw.version,
        created_at: raw.created_at,
        updated_at: raw.updated_at,
        ...(anchor !== undefined ? { anchor } : {}),
        ...(optionalString(raw.resolved_at) !== undefined ? { resolved_at: optionalString(raw.resolved_at)! } : {}),
        ...(optionalString(raw.resolved_by) !== undefined ? { resolved_by: optionalString(raw.resolved_by)! } : {}),
        ...(optionalString(raw.deleted_at) !== undefined ? { deleted_at: optionalString(raw.deleted_at)! } : {}),
        ...(optionalString(raw.deleted_by) !== undefined ? { deleted_by: optionalString(raw.deleted_by)! } : {}),
        history,
      };
      comments.set(comment.id, comment);
    }
    const events: RoomEvent[] = [];
    let maxSeq = 0;
    for (const raw of snapshot.events as unknown[]) {
      if (
        !isRecord(raw) ||
        typeof raw.seq !== "number" ||
        !Number.isInteger(raw.seq) ||
        raw.seq < 1 ||
        (raw.kind !== "edit" &&
          raw.kind !== "change_queued" &&
          raw.kind !== "change_resolved" &&
          raw.kind !== "comment_created" &&
          raw.kind !== "comment_edited" &&
          raw.kind !== "comment_resolved" &&
          raw.kind !== "comment_deleted") ||
        typeof raw.at !== "string" ||
        !validateIdentifier(raw.actor_id) ||
        typeof raw.revision !== "number" ||
        !Number.isInteger(raw.revision) ||
        raw.revision < 0
      ) {
        return malformed("snapshot event is invalid");
      }
      if (raw.op_id !== undefined && !validateIdentifier(raw.op_id)) return malformed("snapshot event op_id is invalid");
      if (raw.queue_id !== undefined && !validateIdentifier(raw.queue_id)) {
        return malformed("snapshot event queue_id is invalid");
      }
      if (raw.comment_id !== undefined && !validateIdentifier(raw.comment_id)) {
        return malformed("snapshot event comment_id is invalid");
      }
      let keys: string[] | undefined;
      if (raw.keys !== undefined) {
        if (!Array.isArray(raw.keys)) return malformed("snapshot event keys are invalid");
        keys = [];
        for (const key of raw.keys as unknown[]) {
          if (typeof key !== "string" || !isSafeDocumentKey(key, this.limits.maxKeyLength)) {
            return malformed("snapshot event key is invalid");
          }
          keys.push(key);
        }
      }
      if (
        raw.resolution !== undefined &&
        raw.resolution !== "keep_local" &&
        raw.resolution !== "accept_remote" &&
        raw.resolution !== "merge"
      ) {
        return malformed("snapshot event resolution is invalid");
      }
      const event: RoomEvent = {
        seq: raw.seq,
        kind: raw.kind,
        at: raw.at,
        actor_id: raw.actor_id,
        revision: raw.revision,
        ...(raw.op_id !== undefined ? { op_id: raw.op_id } : {}),
        ...(raw.queue_id !== undefined ? { queue_id: raw.queue_id } : {}),
        ...(raw.comment_id !== undefined ? { comment_id: raw.comment_id } : {}),
        ...(keys !== undefined ? { keys } : {}),
        ...(raw.resolution !== undefined ? { resolution: raw.resolution } : {}),
      };
      events.push(event);
      if (event.seq > maxSeq) maxSeq = event.seq;
    }
    const processed = new Map<string, ProcessedOperation>();
    for (const raw of snapshot.processed as unknown[]) {
      if (
        !isRecord(raw) ||
        !validateIdentifier(raw.op_id) ||
        !validateIdentifier(raw.actor_id) ||
        typeof raw.digest !== "string" ||
        typeof raw.revision !== "number" ||
        !Number.isInteger(raw.revision) ||
        raw.revision < 0 ||
        processed.has(raw.op_id)
      ) {
        return malformed("snapshot processed op is invalid");
      }
      processed.set(raw.op_id, {
        op_id: raw.op_id,
        actor_id: raw.actor_id,
        digest: raw.digest,
        revision: raw.revision,
      });
    }
    const keyRevisions = new Map<string, number>();
    for (const raw of snapshot.key_revisions as unknown[]) {
      if (
        !isRecord(raw) ||
        typeof raw.key !== "string" ||
        !isSafeDocumentKey(raw.key, this.limits.maxKeyLength) ||
        typeof raw.revision !== "number" ||
        !Number.isInteger(raw.revision) ||
        raw.revision < 0 ||
        keyRevisions.has(raw.key)
      ) {
        return malformed("snapshot key revision is invalid");
      }
      keyRevisions.set(raw.key, raw.revision);
    }
    const history: DocumentHistoryEntry[] = [];
    for (const raw of snapshot.history as unknown[]) {
      if (
        !isRecord(raw) ||
        raw.kind !== "edit" ||
        typeof raw.revision !== "number" ||
        !Number.isInteger(raw.revision) ||
        raw.revision < 0 ||
        typeof raw.at !== "string" ||
        !validateIdentifier(raw.actor_id) ||
        !validateIdentifier(raw.op_id) ||
        !Array.isArray(raw.keys) ||
        (raw.resolution !== undefined &&
          raw.resolution !== "keep_local" &&
          raw.resolution !== "accept_remote" &&
          raw.resolution !== "merge") ||
        (raw.queue_id !== undefined && !validateIdentifier(raw.queue_id))
      ) {
        return malformed("snapshot history entry is invalid");
      }
      const parsedOps = validateOperations(raw.operations, this.limits);
      if (!parsedOps.ok) return malformed("snapshot history operations are invalid");
      const keys: string[] = [];
      for (const key of raw.keys as unknown[]) {
        if (typeof key !== "string" || !isSafeDocumentKey(key, this.limits.maxKeyLength)) {
          return malformed("snapshot history key is invalid");
        }
        keys.push(key);
      }
      history.push({
        revision: raw.revision,
        kind: "edit",
        at: raw.at,
        actor_id: raw.actor_id,
        op_id: raw.op_id,
        operations: parsedOps.operations,
        keys,
        ...(raw.resolution !== undefined ? { resolution: raw.resolution } : {}),
        ...(raw.queue_id !== undefined ? { queue_id: raw.queue_id } : {}),
      });
    }
    const room: ProjectRoom = {
      project_id: projectId,
      created_at: snapshot.created_at,
      revision,
      content,
      members,
      sessions,
      comments,
      history,
      processed,
      key_revisions: keyRevisions,
      events,
      event_seq: maxSeq,
    };
    this.rooms.set(projectId, room);
    for (const sessionId of newSessionIds) this.sessionIndex.set(sessionId, projectId);
    return { ok: true, project_id: projectId, revision };
  }
}

export function createCollaborationHub(options: CollaborationHubOptions = {}): CollaborationHub {
  return new CollaborationHub(options);
}




