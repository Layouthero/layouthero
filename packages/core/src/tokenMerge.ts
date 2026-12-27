// Token collection merge planning (DS04): distinguishes ID identity from name
// uniqueness, reports conflicts and returns validated CreateToken operations.
// Pure planning: no mutation happens until the caller applies the operations
// through the document command/transaction API.

import { createId, type Id, type ModeValue, type Operation, type Token, type TokenMode } from "./index";
import { defaultModeId } from "./modes";
import type { TokenCollection } from "./tokenLibrary";

export type TokenMergeConflictType = "same_id_different_content" | "same_name_different_id";

export interface TokenMergeConflict {
  type: TokenMergeConflictType;
  base_id: Id;
  incoming_id: Id;
  base_name: string;
  incoming_name: string;
  differences: string[];
  message: string;
}

/** Caller decision for a `same_id_different_content` conflict. */
export type TokenMergeResolution = "keep_base" | "replace" | "import_copy";

export type TokenMergeEntryKind =
  | "identical_by_id"
  | "add"
  | "renamed_by_name_conflict"
  | "id_conflict"
  | "duplicate_incoming_id";

export interface TokenMergeEntry {
  kind: TokenMergeEntryKind;
  incoming_id: Id;
  incoming_name: string;
  base_id: Id | null;
  base_name: string | null;
  final_id: Id | null;
  final_name: string | null;
  action: "none" | "create" | "update" | "blocked";
  conflict: TokenMergeConflict | null;
  /** How a same-ID conflict was resolved by the caller (DS04); null when not resolved. */
  resolution: TokenMergeResolution | null;
}

export interface TokenMergeIdMapEntry {
  incoming_id: Id;
  final_id: Id;
  incoming_name: string;
  final_name: string;
  outcome: TokenMergeEntryKind;
}

export interface TokenMergePlan {
  base_document_id: Id | null;
  incoming_label: string;
  entries: TokenMergeEntry[];
  conflicts: TokenMergeConflict[];
  id_map: TokenMergeIdMapEntry[];
  operations: Operation[];
  has_blocking_conflicts: boolean;
}

export interface TokenMergePlanOptions {
  base_tokens: readonly Token[];
  incoming_tokens: readonly Token[];
  base_collections?: readonly TokenCollection[];
  /** Missing ones are made first; one with the name of a collection of the base joins it. */
  incoming_collections?: readonly TokenCollection[];
  base_document_id?: Id | null;
  /** Used as the rename suffix when a name collision is resolved: `<name>-<incoming_label>`. */
  incoming_label?: string;
  /** Override the rename suffix explicitly instead of using `-<incoming_label>`. */
  suffix?: string;
  /**
   * Resolve same-ID conflicts by incoming token id: keep the base token, replace its
   * definition (same kind only, via UpdateToken) or import the incoming token as a copy
   * under a fresh ID and a suffixed name. Unresolved conflicts keep blocking the plan.
   */
  resolutions?: Readonly<Record<string, TokenMergeResolution>>;
}

function stableCanonical(value: unknown): string {
  if (value === null || typeof value !== "object") {
    return JSON.stringify(value);
  }
  if (Array.isArray(value)) {
    return `[${value.map((item) => stableCanonical(item)).join(",")}]`;
  }
  const obj = value as Record<string, unknown>;
  const keys = Object.keys(obj).sort();
  return `{${keys.map((key) => `${JSON.stringify(key)}:${stableCanonical(obj[key])}`).join(",")}}`;
}

function normalizeNullish(value: unknown): unknown {
  return value === undefined ? null : value;
}

function tokenDefinition(token: Token): Record<string, unknown> {
  return {
    kind: token.kind,
    value: normalizeNullish(token.value),
    alias: token.alias,
    modes: normalizeNullish(token.modes),
    tier: normalizeNullish(token.tier),
    extensions: normalizeNullish(token.extensions),
    collection: normalizeNullish(token.collection),
    description: normalizeNullish(token.description),
    scopes: normalizeNullish(token.scopes && [...token.scopes].sort()),
    mode_values: Object.keys(token.mode_values ?? {}).length > 0 ? token.mode_values : null,
  };
}

function definitionDifferences(base: Token, incoming: Token): string[] {
  const a = tokenDefinition(base);
  const b = tokenDefinition(incoming);
  const differences: string[] = [];
  for (const field of ["kind", "value", "alias", "modes", "tier", "extensions", "collection", "description", "scopes", "mode_values"] as const) {
    if (stableCanonical(a[field]) !== stableCanonical(b[field])) {
      differences.push(field);
    }
  }
  return differences;
}

function sanitizeSuffix(raw: string): string {
  const cleaned = raw
    .trim()
    .replace(/[^a-zA-Z0-9_-]+/g, "-")
    .replace(/^-+|-+$/g, "");
  return cleaned.length > 0 ? cleaned : "incoming";
}

function uniqueName(candidate: string, taken: Set<string>): string {
  if (!taken.has(candidate)) return candidate;
  let index = 2;
  while (taken.has(`${candidate}-${index}`)) index += 1;
  return `${candidate}-${index}`;
}

/** How the modes of a collection of a file meet those of the collection it joins. */
interface JoinedModes {
  /** The mode of the document for each mode of the file. */
  to: ReadonlyMap<string, string>;
  /** The modes of the file, as the document names them. */
  covered: ReadonlySet<string>;
  /** The modes the collection has after the merge. */
  all: readonly string[];
  fileDefault: string | null;
  ownDefault: string | null;
}

/** What a token is in its default mode, as an entry of a mode. */
function ownValue(token: Token): ModeValue {
  return {
    ...(token.value !== undefined && token.value !== null ? { value: token.value } : {}),
    ...(token.alias ? { alias: token.alias.value } : {}),
    ...(token.modes ? { modes: token.modes } : {}),
  };
}

function withOwnValue(token: Token, entry: ModeValue): Token {
  const next: Token = { ...token, value: entry.value ?? null, alias: entry.alias ? { value: entry.alias } : null };
  if (entry.modes) next.modes = entry.modes;
  else delete next.modes;
  return next;
}

function withModeValues(token: Token, values: ReadonlyMap<string, ModeValue>): Token {
  const next = { ...token };
  if (values.size > 0) next.mode_values = Object.fromEntries(values);
  else delete next.mode_values;
  return next;
}

/** A token of a file as the modes of the document hold it: each value stays in its mode, whichever is the default. */
function placeModes(token: Token, modes: JoinedModes): Token {
  const values = new Map(Object.entries(token.mode_values ?? {}).map(([mode, entry]) => [modes.to.get(mode) ?? mode, entry]));
  const own = modes.ownDefault === null ? undefined : values.get(modes.ownDefault);
  if (modes.fileDefault === modes.ownDefault || !own) return withModeValues(token, values);
  // The other default of the file: modes that followed it now need the value themselves.
  const followed = ownValue(token);
  for (const mode of modes.covered) if (!values.has(mode)) values.set(mode, followed);
  values.delete(modes.ownDefault!);
  return withModeValues(withOwnValue(token, own), values);
}

/** What the document has in modes a file does not know stays with the token. */
function keepUnknownModes(base: Token, incoming: Token, modes: JoinedModes): Token {
  let next = incoming;
  const values = new Map(Object.entries(incoming.mode_values ?? {}));
  if (modes.ownDefault !== null && modes.fileDefault !== null && !modes.covered.has(modes.ownDefault)) {
    values.set(modes.fileDefault, ownValue(incoming));
    next = withOwnValue(next, ownValue(base));
  }
  for (const mode of modes.all) {
    const held = base.mode_values?.[mode];
    if (held && !modes.covered.has(mode) && mode !== modes.ownDefault) values.set(mode, held);
  }
  return withModeValues(next, values);
}

/**
 * How the collections of a file meet those of a document: the missing ones are to be made, and `place` puts a
 * token of the file where its collection went. A collection of the file joins the one with its id or name, and
 * so do its modes; the modes the document lacks are added to it.
 */
export function joinCollections(
  base: readonly TokenCollection[],
  incoming: readonly TokenCollection[],
): { operations: Operation[]; place: (token: Token) => Token; modesOf: (token: Token) => JoinedModes | undefined } {
  const joined = new Map<string, Id>();
  const joinedModes = new Map<string, JoinedModes>();
  const operations: Operation[] = [];
  for (const collection of incoming) {
    const target = base.find((item) => item.id.value === collection.id.value) ?? base.find((item) => item.name === collection.name);
    if (!target) {
      operations.push({ kind: "CreateTokenCollection", collection: { ...collection } });
      continue;
    }
    joined.set(collection.id.value, target.id);
    const held = target.modes ?? [];
    const to = new Map<string, string>();
    const matched = new Set<string>();
    const match = (mode: TokenMode, found: TokenMode | undefined) => {
      if (!found || to.has(mode.id) || matched.has(found.id)) return;
      to.set(mode.id, found.id);
      matched.add(found.id);
    };
    const theirs = collection.modes ?? [];
    for (const mode of theirs) match(mode, held.find((item) => item.id === mode.id));
    for (const mode of theirs) match(mode, held.find((item) => item.name === mode.name));
    const added: TokenMode[] = [];
    for (const mode of theirs) {
      if (to.has(mode.id)) continue;
      const taken = [...held, ...added];
      const id = taken.some((item) => item.id === mode.id) ? createId().value : mode.id;
      added.push({ id, name: uniqueName(mode.name, new Set(taken.map((item) => item.name))) });
      to.set(mode.id, id);
    }
    if (added.length > 0) {
      const first = held.length === 0 && collection.default_mode !== undefined ? { default_mode: to.get(collection.default_mode)! } : {};
      operations.push({ kind: "UpdateTokenCollection", id: target.id, patch: { modes: [...held, ...added], ...first } });
    }
    const fileDefault = theirs.length > 0 ? to.get(defaultModeId(collection)!)! : null;
    const all = [...held, ...added].map((mode) => mode.id);
    joinedModes.set(collection.id.value, {
      to,
      covered: new Set(to.values()),
      all,
      fileDefault,
      ownDefault: held.length > 0 ? defaultModeId(target) : fileDefault,
    });
  }
  const modesOf = (token: Token): JoinedModes | undefined => (token.collection ? joinedModes.get(token.collection.value) : undefined);
  const place = (token: Token): Token => {
    const target = token.collection ? joined.get(token.collection.value) : undefined;
    if (!target) return token;
    const modes = modesOf(token);
    return { ...(modes ? placeModes(token, modes) : token), collection: target };
  };
  return { operations, place, modesOf };
}

/**
 * Plan a merge of two token collections.
 *
 * - Same ID + identical definition => no-op (`identical_by_id`).
 * - Same ID + different definition => conflict (`same_id_different_content`), blocked.
 * - Different ID + same name => conflict (`same_name_different_id`) resolved by renaming
 *   the incoming token so the base name and its references stay intact.
 * - Different ID + different name => added unchanged.
 */
export function planTokenMerge(options: TokenMergePlanOptions): TokenMergePlan {
  const incomingLabel = options.incoming_label ?? "incoming";
  const suffix =
    options.suffix !== undefined
      ? options.suffix.startsWith("-")
        ? options.suffix
        : `-${options.suffix}`
      : `-${sanitizeSuffix(incomingLabel)}`;

  const collections = joinCollections(options.base_collections ?? [], options.incoming_collections ?? []);
  const baseById = new Map(options.base_tokens.map((token) => [token.id.value, token]));
  // A file that lists no collection says nothing about the one a token is in, its modes, or where it may be used.
  const plain = (options.incoming_collections ?? []).length === 0;
  const incomingTokens = options.incoming_tokens.map((token) => {
    const placed = collections.place(token);
    const held = baseById.get(token.id.value);
    const modes = collections.modesOf(token);
    if (held && !placed.collection && (plain || held.mode_values)) {
      return {
        ...placed,
        ...(held.collection ? { collection: held.collection } : {}),
        ...(held.mode_values ? { mode_values: held.mode_values } : {}),
        ...(plain && held.scopes && !placed.scopes ? { scopes: held.scopes } : {}),
      };
    }
    return held && modes && held.collection?.value === placed.collection?.value ? keepUnknownModes(held, placed, modes) : placed;
  });
  const baseByName = new Map(options.base_tokens.map((token) => [token.name, token]));
  const takenNames = new Set(options.base_tokens.map((token) => token.name));
  const seenIncomingIds = new Set<string>();
  const copiedIds = new Map<string, Id>();

  type IdResolved =
    | { ok: true; finalId: Id; finalName: string; action: "none" | "create" | "update"; operation: Operation | null }
    | { ok: false; reason: string };
  const resolveIdConflict = (
    resolution: TokenMergeResolution,
    base: Token,
    incoming: Token,
    differences: readonly string[],
  ): IdResolved => {
    if (resolution === "keep_base") {
      return { ok: true, finalId: base.id, finalName: base.name, action: "none", operation: null };
    }
    if (resolution === "import_copy") {
      const finalId = createId();
      const finalName = uniqueName(`${incoming.name}${suffix}`, takenNames);
      takenNames.add(finalName);
      return {
        ok: true,
        finalId,
        finalName,
        action: "create",
        operation: { kind: "CreateToken", token: { ...incoming, id: finalId, name: finalName } },
      };
    }
    if (differences.includes("kind") || differences.includes("extensions")) {
      return { ok: false, reason: `cannot replace a token when ${differences.filter((d) => d === "kind" || d === "extensions").join(" and ")} differ` };
    }
    const nameTaken = options.base_tokens.some((t) => t.id.value !== base.id.value && t.name === incoming.name);
    if (nameTaken) return { ok: false, reason: `name '${incoming.name}' is used by another token` };
    return {
      ok: true,
      finalId: base.id,
      finalName: incoming.name,
      action: "update",
      operation: {
        kind: "UpdateToken",
        id: base.id,
        patch: {
          name: incoming.name,
          value: incoming.value ?? null,
          alias: incoming.alias,
          modes: incoming.modes ?? null,
          tier: incoming.tier ?? null,
          collection: incoming.collection ?? null,
          description: incoming.description ?? null,
          scopes: incoming.scopes ?? null,
          mode_values: incoming.mode_values ?? null,
        },
      },
    };
  };

  const entries: TokenMergeEntry[] = [];
  const conflicts: TokenMergeConflict[] = [];
  const idMap: TokenMergeIdMapEntry[] = [];
  const operations: Operation[] = [...collections.operations];
  let hasBlockingConflicts = false;

  for (const incoming of incomingTokens) {
    if (seenIncomingIds.has(incoming.id.value)) {
      const conflict: TokenMergeConflict = {
        type: "same_id_different_content",
        base_id: incoming.id,
        incoming_id: incoming.id,
        base_name: incoming.name,
        incoming_name: incoming.name,
        differences: ["duplicate_incoming_id"],
        message: `incoming collection contains duplicate token id '${incoming.id.value}'`,
      };
      entries.push({
        kind: "duplicate_incoming_id",
        incoming_id: incoming.id,
        incoming_name: incoming.name,
        base_id: null,
        base_name: null,
        final_id: null,
        final_name: null,
        action: "blocked",
        conflict,
        resolution: null,
      });
      conflicts.push(conflict);
      hasBlockingConflicts = true;
      idMap.push({
        incoming_id: incoming.id,
        final_id: incoming.id,
        incoming_name: incoming.name,
        final_name: incoming.name,
        outcome: "duplicate_incoming_id",
      });
      continue;
    }
    seenIncomingIds.add(incoming.id.value);

    const byId = baseById.get(incoming.id.value);
    if (byId) {
      const differences = definitionDifferences(byId, incoming);
      if (differences.length === 0) {
        entries.push({
          kind: "identical_by_id",
          incoming_id: incoming.id,
          incoming_name: incoming.name,
          base_id: byId.id,
          base_name: byId.name,
          final_id: byId.id,
          final_name: byId.name,
          action: "none",
          conflict: null,
          resolution: null,
        });
        idMap.push({
          incoming_id: incoming.id,
          final_id: byId.id,
          incoming_name: incoming.name,
          final_name: byId.name,
          outcome: "identical_by_id",
        });
        continue;
      }
      const conflict: TokenMergeConflict = {
        type: "same_id_different_content",
        base_id: byId.id,
        incoming_id: incoming.id,
        base_name: byId.name,
        incoming_name: incoming.name,
        differences,
        message: `token id '${incoming.id.value}' exists in both collections with different ${differences.join(
          ", ",
        )} ('${byId.name}' vs '${incoming.name}'); resolve manually before applying`,
      };
      const resolution = options.resolutions?.[incoming.id.value] ?? null;
      if (resolution) {
        const resolved = resolveIdConflict(resolution, byId, incoming, differences);
        if (resolved.ok) {
          entries.push({
            kind: "id_conflict",
            incoming_id: incoming.id,
            incoming_name: incoming.name,
            base_id: byId.id,
            base_name: byId.name,
            final_id: resolved.finalId,
            final_name: resolved.finalName,
            action: resolved.action,
            conflict,
            resolution,
          });
          conflicts.push(conflict);
          idMap.push({
            incoming_id: incoming.id,
            final_id: resolved.finalId,
            incoming_name: incoming.name,
            final_name: resolved.finalName,
            outcome: "id_conflict",
          });
          if (resolved.operation) operations.push(resolved.operation);
          if (resolution === "import_copy") copiedIds.set(incoming.id.value, resolved.finalId);
          continue;
        }
        conflict.message = `${conflict.message}; resolution '${resolution}' rejected: ${resolved.reason}`;
      }
      entries.push({
        kind: "id_conflict",
        incoming_id: incoming.id,
        incoming_name: incoming.name,
        base_id: byId.id,
        base_name: byId.name,
        final_id: null,
        final_name: null,
        action: "blocked",
        conflict,
        resolution: null,
      });
      conflicts.push(conflict);
      hasBlockingConflicts = true;
      idMap.push({
        incoming_id: incoming.id,
        final_id: incoming.id,
        incoming_name: incoming.name,
        final_name: incoming.name,
        outcome: "id_conflict",
      });
      continue;
    }

    const byName = baseByName.get(incoming.name);
    if (byName) {
      const differences = definitionDifferences(byName, incoming);
      const renamed = uniqueName(`${incoming.name}${suffix}`, takenNames);
      takenNames.add(renamed);
      const conflict: TokenMergeConflict = {
        type: "same_name_different_id",
        base_id: byName.id,
        incoming_id: incoming.id,
        base_name: byName.name,
        incoming_name: incoming.name,
        differences,
        message: `token name '${incoming.name}' exists with different id ('${byName.id.value}' vs '${incoming.id.value}'); incoming renamed to '${renamed}'`,
      };
      conflicts.push(conflict);
      const renamedToken: Token = { ...incoming, name: renamed };
      entries.push({
        kind: "renamed_by_name_conflict",
        incoming_id: incoming.id,
        incoming_name: incoming.name,
        base_id: byName.id,
        base_name: byName.name,
        final_id: incoming.id,
        final_name: renamed,
        action: "create",
        conflict,
        resolution: null,
      });
      idMap.push({
        incoming_id: incoming.id,
        final_id: incoming.id,
        incoming_name: incoming.name,
        final_name: renamed,
        outcome: "renamed_by_name_conflict",
      });
      operations.push({ kind: "CreateToken", token: renamedToken });
      continue;
    }

    // No ID or name collision; still avoid duplicate names inside the incoming batch.
    const finalName = takenNames.has(incoming.name)
      ? uniqueName(`${incoming.name}${suffix}`, takenNames)
      : incoming.name;
    takenNames.add(finalName);
    const tokenToAdd: Token = finalName === incoming.name ? { ...incoming } : { ...incoming, name: finalName };
    entries.push({
      kind: "add",
      incoming_id: incoming.id,
      incoming_name: incoming.name,
      base_id: null,
      base_name: null,
      final_id: incoming.id,
      final_name: finalName,
      action: "create",
      conflict: null,
      resolution: null,
    });
    idMap.push({
      incoming_id: incoming.id,
      final_id: incoming.id,
      incoming_name: incoming.name,
      final_name: finalName,
      outcome: "add",
    });
    operations.push({ kind: "CreateToken", token: tokenToAdd });
  }

  if (copiedIds.size > 0) {
    const remap = (id: Id | null): Id | null => (id ? (copiedIds.get(id.value) ?? id) : id);
    const remapModes = (values: Record<string, ModeValue>): Record<string, ModeValue> =>
      Object.fromEntries(Object.entries(values).map(([mode, entry]) => [mode, entry.alias ? { ...entry, alias: copiedIds.get(entry.alias)?.value ?? entry.alias } : entry]));
    for (const op of operations) {
      if (op.kind === "CreateToken") {
        const token = op.token;
        token.alias = remap(token.alias);
        if (token.mode_values) token.mode_values = remapModes(token.mode_values);
        for (const theme of ["light", "dark"] as const) {
          const entry = token.modes?.[theme];
          if (entry && typeof entry === "object" && "alias" in entry && typeof entry.alias === "string") {
            const mapped = copiedIds.get(entry.alias);
            if (mapped) token.modes = { ...token.modes, [theme]: { alias: mapped.value } };
          }
        }
      } else if (op.kind === "UpdateToken") {
        if (op.patch.alias) op.patch.alias = remap(op.patch.alias);
        if (op.patch.mode_values) op.patch.mode_values = remapModes(op.patch.mode_values);
      }
    }
  }

  return {
    base_document_id: options.base_document_id ?? null,
    incoming_label: incomingLabel,
    entries,
    conflicts,
    id_map: idMap,
    operations,
    has_blocking_conflicts: hasBlockingConflicts,
  };
}
