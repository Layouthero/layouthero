// Parallel exploration and semantic branches — C6-02 / M6-04.
// Immutable base revision, independent direction branches, comparison derived
// from actual document operations with alignment by stable node/token/
// requirement IDs, merge selection, conflict preview and approved merge.
import type {
  ApplyResult,
  BriefDocument,
  Document,
  DocumentStore,
  Node,
  Operation,
  OverridableProperty,
  Revision,
  WidthOverride,
} from "@layouthero/core";
import {
  type Layout, canonicalJson, sha256Hex, snapshotView, validateStrict, widthOverrideFor } from "@layouthero/core";
import type { TaskContext } from "@layouthero/task-composer";
import { ProposalEngine } from "./apply";
import { computeProposalDiff } from "./diff";
import type { Proposal, ProposalDiff } from "./types";

export type BranchStatus = "draft" | "approved" | "rejected" | "merged" | "archived";

export interface DirectionRequirementLink {
  /** Stable brief requirement ID (for example req-1). */
  requirementId: string;
  /** Stable node IDs in scope for this requirement. */
  nodeIds?: string[];
  /** Stable token IDs in scope for this requirement. */
  tokenIds?: string[];
}

export interface ExplorationDirectionInput {
  id: string;
  name: string;
  rationale: string;
  /** UX tradeoffs for this direction (view 39). */
  tradeoffs: string;
  requirements?: DirectionRequirementLink[];
  operations: Operation[];
}

export interface ExplorationBoardOptions {
  /** Optional structured brief; requirement links are checked against its stable IDs. */
  brief?: BriefDocument;
}

export interface ExplorationBranch {
  id: string;
  name: string;
  rationale: string;
  tradeoffs: string;
  base_revision: Revision;
  base_hash: string;
  status: BranchStatus;
  /** All operations since the immutable base, in branch order. */
  operations: Operation[];
  /** Derived document: base + operations. Never mutates the base document. */
  document: Document;
  diff: ProposalDiff;
  content_hash: string;
  requirement_links: DirectionRequirementLink[];
  edit_count: number;
  created_at: string;
  updated_at: string;
  merged_change_ids?: string[];
}

export interface ExplorationError {
  code: string;
  message: string;
  details?: Record<string, unknown>;
}

export type ExplorationResult<T> =
  | { ok: true; value: T }
  | { ok: false; error: ExplorationError };

export type AlignmentKind = "node" | "token" | "component";

export interface ChangeStatusCell {
  status: "unchanged" | "added" | "removed" | "modified";
  changed: boolean;
  /** SHA-256 of the canonical value in this branch, or "absent". */
  value_hash: string;
}

export interface IdAlignment {
  id: string;
  kind: AlignmentKind;
  base_value_hash: string;
  branches: Record<string, ChangeStatusCell>;
  changed_by: string[];
  /** True when every branch that changes this ID derives the same value. */
  same_result: boolean;
}

export interface RequirementAlignment {
  requirementId: string;
  branches: Record<
    string,
    {
      linked: boolean;
      addressed: boolean;
      changedNodeIds: string[];
      changedTokenIds: string[];
    }
  >;
  addressed_by: string[];
  unequal_coverage: boolean;
}

export interface ComparisonException {
  code: string;
  message: string;
  branchId?: string;
  requirementId?: string;
}

export interface PairwiseComparison {
  a: string;
  b: string;
  common_changed_ids: string[];
  divergent_ids: string[];
  shared_same_ids: string[];
}

export interface BranchSummary {
  id: string;
  name: string;
  status: BranchStatus;
  base_revision: Revision;
  base_hash: string;
  content_hash: string;
  operations: number;
  added_ids: string[];
  removed_ids: string[];
  modified_ids: string[];
  node_change_ids: string[];
  token_change_ids: string[];
  component_change_ids: string[];
}

export interface ExplorationComparison {
  schema: "layouthero-c6-02-comparison-v1";
  base_revision: Revision;
  base_hash: string;
  branches: BranchSummary[];
  nodes: IdAlignment[];
  tokens: IdAlignment[];
  requirements: RequirementAlignment[];
  pairwise: PairwiseComparison[];
  exceptions: ComparisonException[];
  summary: {
    branch_count: number;
    distinct_content_hashes: number;
    materially_distinct: boolean;
    all_share_base: boolean;
    divergent_id_count: number;
  };
}

export interface MergeSelectionPart {
  branch_id: string;
  /**
   * Stable added/modified/removed IDs to merge, or field-level `BranchChange.key`s.
   * Omit to select all branch changes.
   */
  change_ids?: string[];
}

export interface MergeConflict {
  kind: "node" | "token" | "component" | "document" | "operation" | "dependency";
  id: string;
  /** Conflicting field, for node/token/document conflicts. */
  field?: string;
  /** `<target id>#<field>` of the conflict; absent for dependency conflicts. */
  key?: string;
  /** Per branch, the `BranchChange.key` to leave out to drop that side (a delete side differs). */
  keys?: Record<string, string>;
  branches: string[];
  message: string;
  /** Canonical value per contributing branch (null = absent). */
  values: Record<string, unknown>;
  value_hashes: Record<string, string>;
}

/** One independently selectable change of a branch: one field of one node/token. */
export interface BranchChange {
  /** `<target id>#<field>`; usable in `MergeSelectionPart.change_ids`. */
  key: string;
  target_id: string;
  /** Patch field ("paint", "layout", ...), "*create", "*delete" or an operation kind. */
  field: string;
  operations: Operation[];
}

export interface MergeOverlap {
  kind: AlignmentKind | "document";
  id: string;
  branches: string[];
}

export interface MergePreview {
  selections: MergeSelectionPart[];
  selected_change_ids: Record<string, string[]>;
  operations: Operation[];
  /** Derived merged document; null when conflicts exist. */
  merged_document: Document | null;
  diff: ProposalDiff | null;
  document_hash: string | null;
  conflicts: MergeConflict[];
  identical_overlaps: MergeOverlap[];
  clean: boolean;
}

export interface MergeResult {
  proposal: Proposal;
  merge: ApplyResult;
  merged_change_ids: Record<string, string[]>;
  preview: MergePreview;
}

export interface BaseSnapshot {
  revision: Revision;
  hash: string;
}

const ABSENT_HASH = "absent";

type NodeLike = NonNullable<Document["manifest"]["pages"][number]["nodes"][number]>;
type TokenLike = Document["tokens"][number];
type ComponentLike = Document["components"][number];
type ValueKind = AlignmentKind | "document";

function error<T>(code: string, message: string, details?: Record<string, unknown>): ExplorationResult<T> {
  return { ok: false, error: { code, message, ...(details ? { details } : {}) } };
}

function collectNodes(doc: Document): Map<string, NodeLike> {
  const map = new Map<string, NodeLike>();
  for (const page of doc.manifest.pages) {
    for (const node of page.nodes) map.set(node.id.value, node);
  }
  for (const component of doc.components) {
    for (const node of component.nodes) map.set(node.id.value, node);
  }
  return map;
}

function collectTokens(doc: Document): Map<string, TokenLike> {
  return new Map(doc.tokens.map((token) => [token.id.value, token]));
}

function collectComponents(doc: Document): Map<string, ComponentLike> {
  return new Map(doc.components.map((component) => [component.id.value, component]));
}

function collectSets(doc: Document) {
  return new Map((doc.component_sets ?? []).map((set) => [set.id.value, set]));
}

function kindOfId(
  id: string,
  doc: Document,
  base: Document,
): ValueKind {
  if (collectNodes(doc).has(id) || collectNodes(base).has(id)) return "node";
  if (collectTokens(doc).has(id) || collectTokens(base).has(id)) return "token";
  if (collectComponents(doc).has(id) || collectComponents(base).has(id)) return "component";
  return "document";
}

function canonicalValue(kind: ValueKind, doc: Document, id: string): string | null {
  switch (kind) {
    case "node": {
      const node = collectNodes(doc).get(id);
      return node ? canonicalJson(node) : null;
    }
    case "token": {
      const token = collectTokens(doc).get(id);
      return token ? canonicalJson(token) : null;
    }
    case "component": {
      const component = collectComponents(doc).get(id);
      return component ? canonicalJson(component) : null;
    }
    case "document":
      return canonicalJson(doc.manifest.artwork_theme ?? null);
  }
}

function parseCanonical(value: string | null): unknown {
  return value === null ? null : (JSON.parse(value) as unknown);
}

async function hashValue(value: string | null): Promise<string> {
  if (value === null) return ABSENT_HASH;
  return sha256Hex(value);
}

async function hashDocument(doc: Document): Promise<string> {
  return sha256Hex(canonicalJson(doc));
}

/**
 * Splits a branch into per-field changes. A fill token binding and a paint are the same field
 * ("paint"): both decide the rendered fill, and the detach that precedes a SetStyle stays with it.
 */
/**
 * Field name of one per-width value: `width:<rangeId>:<property>`. Property names hold no colon,
 * so the range id is everything between the first and the last colon.
 */
const widthField = (rangeId: string, property: string) => `width:${rangeId}:${property}`;

const takesStrokes = (layout: Layout | undefined): boolean =>
  layout !== undefined && layout.kind !== "none" && layout.strokes_take_space === true;

/** `layout` with strokes taking space or not. */
function withStrokes(layout: Layout, take: boolean): Layout {
  if (layout.kind === "none") return layout;
  const { strokes_take_space: _old, ...rest } = layout;
  return (take ? { ...rest, strokes_take_space: true } : rest) as Layout;
}

/**
 * The operations of `changes`, in order. Where the layout of a layer and whether its strokes take space both
 * change, the second is written last, over the changed layout, so that neither undoes the other.
 */
function operationsOf(changes: readonly BranchChange[]): Operation[] {
  const layouts = new Map<string, Layout>();
  for (const change of changes) {
    if (change.field !== "layout") continue;
    for (const op of change.operations) if (op.kind === "SetLayout") layouts.set(change.target_id, op.layout);
  }
  const last: Operation[] = [];
  const out = changes.flatMap((change) => {
    const layout = change.field === "strokes_take_space" ? layouts.get(change.target_id) : undefined;
    if (!layout) return change.operations;
    const op = change.operations.at(-1)!;
    if (op.kind === "SetLayout") last.push({ ...op, layout: withStrokes(layout, takesStrokes(op.layout)) });
    return [];
  });
  return [...out, ...last];
}

function splitChanges(operations: readonly Operation[], base: Document): BranchChange[] {
  const documentId = base.manifest.document_id.value;
  /** Overridden properties per node and range: in the base, or set earlier in this branch. */
  const overridden = new Map<string, Set<string>>();
  const known = (nodeId: string, rangeId: string): Set<string> => {
    const key = `${nodeId}\0${rangeId}`;
    let set = overridden.get(key);
    if (!set) {
      const node = collectNodes(base).get(nodeId);
      set = new Set(node ? Object.keys(widthOverrideFor(node, rangeId)?.set ?? {}) : []);
      overridden.set(key, set);
    }
    return set;
  };
  const changes = new Map<string, BranchChange>();
  const add = (targetId: string, field: string, op: Operation) => {
    const key = `${targetId}#${field}`;
    const change = changes.get(key) ?? { key, target_id: targetId, field, operations: [] };
    change.operations.push(op);
    changes.set(key, change);
  };
  for (const op of operations) {
    switch (op.kind) {
      case "CreateNode":
        add(op.node.id.value, "*create", op);
        break;
      case "CreateToken":
        add(op.token.id.value, "*create", op);
        break;
      case "CreateComponent":
        add(op.component.id.value, "*create", op);
        break;
      case "CreateTokenCollection":
        add(op.collection.id.value, "*create", op);
        break;
      case "CreateComponentSet":
        add(op.set.id.value, "*create", op);
        break;
      // The order of the whole list is one value.
      case "MoveTokens":
        add(documentId, "token_order", op);
        break;
      case "MoveTokenCollection":
        add(documentId, "collection_order", op);
        break;
      case "UpdateNode":
      case "UpdateToken":
      case "UpdateTokenCollection":
        for (const [field, value] of Object.entries(op.patch)) {
          add(op.id.value, field, { ...op, patch: { [field]: value } } as Operation);
        }
        break;
      // The axes of a set and its variants are one value: each is checked against the other.
      case "UpdateComponentSet": {
        const { name, ...variants } = op.patch;
        if (name !== undefined) add(op.id.value, "name", { ...op, patch: { name } });
        if (Object.keys(variants).length > 0) add(op.id.value, "members", { ...op, patch: variants });
        break;
      }
      // Positions are counted in the characters, so these meet an edit of the text.
      case "FormatText":
      case "SetTextRuns":
      case "FormatList":
        add(op.id.value, "text", op);
        break;
      case "SetStyle":
        add(op.id.value, "paint", op);
        break;
      case "SwapIcon":
        add(op.id.value, "icon", op);
        break;
      // The color is the layer's paint; the line width and the label belong to the icon.
      case "SetIconStyle": {
        const { color, ...rest } = op.style;
        if (color !== undefined) add(op.id.value, "paint", { ...op, style: { color } });
        if (Object.keys(rest).length > 0) add(op.id.value, "icon", { ...op, style: rest });
        break;
      }
      // Whether strokes take space is compared on its own, so that it merges with a change of the gap.
      case "SetLayout": {
        const before = collectNodes(base).get(op.id.value)?.layout;
        const was = takesStrokes(before);
        // A change of the kind of layout carries the setting over (`SetLayout`).
        const is = takesStrokes(op.layout) || (was && before!.kind !== op.layout.kind && op.layout.kind !== "none");
        if (!before || before.kind === "none" || op.layout.kind === "none" || was === is) {
          add(op.id.value, "layout", op);
          break;
        }
        if (canonicalJson(withStrokes(op.layout, false)) !== canonicalJson(withStrokes(before, false))) {
          add(op.id.value, "layout", { ...op, layout: withStrokes(op.layout, was) });
        }
        add(op.id.value, "strokes_take_space", { ...op, layout: withStrokes(before, is) });
        break;
      }
      case "SetPlacement":
        add(op.id.value, "placement", op);
        break;
      case "SetGridSpan":
        add(op.id.value, "grid_span", op);
        break;
      case "SetGridCell":
        add(op.id.value, "grid_cell", op);
        break;
      // One change per setting of the item, so two branches clash only on the same one.
      case "SetLayoutItem":
        for (const [field, value] of Object.entries(op.set)) {
          if (value !== undefined) add(op.id.value, field, { ...op, set: { [field]: value } });
        }
        break;
      case "SetWidthOverride":
        // One change per (range, property), so two branches clash only on the same value.
        for (const range of op.range_ids) {
          for (const [property, value] of Object.entries(op.set)) {
            if (value === undefined) continue;
            known(op.id.value, range.value).add(property);
            add(op.id.value, widthField(range.value, property), { ...op, range_ids: [range], set: { [property]: value } });
          }
        }
        break;
      case "ClearWidthOverride":
        // "Clear all" is split over the values that exist, so it clashes with edits of exactly those.
        for (const range of op.range_ids) {
          const properties = op.properties ?? [...known(op.id.value, range.value)];
          if (properties.length === 0) add(op.id.value, `width:${range.value}`, { ...op, range_ids: [range] });
          for (const property of properties) {
            add(op.id.value, widthField(range.value, property), { ...op, range_ids: [range], properties: [property as OverridableProperty] });
          }
        }
        break;
      case "BindToken":
        add(
          op.node_id.value,
          op.override_key?.trim() ? `override:${op.override_key}` : op.property === "fill" ? "paint" : op.property,
          op,
        );
        break;
      case "BindItemToken":
        // The reference stands in the surface, which is one field.
        add(op.node_id.value, "surface", op);
        break;
      case "DeleteNode":
      case "DeleteToken":
      case "DeleteTokenCollection":
      case "DeleteComponent":
      case "DeleteComponentSet":
        add(op.id.value, "*delete", op);
        break;
      case "SetArtworkTheme":
        add(documentId, "artwork_theme", op);
        break;
      case "SetLanguage":
        add(op.page_id?.value ?? documentId, "language", op);
        break;
      case "PutSiteFile":
      case "DeleteSiteFile":
        add(`site-file:${op.path.toLowerCase()}`, "site_file", op);
        break;
      case "DefineBreakpoint":
        // Ranges must not overlap, so the whole list is one value: two branches that add ranges clash.
        add(documentId, "breakpoints", op);
        break;
      // One value per file, so two branches that touch the same font clash.
      case "AddProjectFont":
        add(op.font.sha256, "font", op);
        break;
      case "RemoveProjectFont":
      case "SetProjectFontLicense":
        add(op.sha256, "font", op);
        break;
      // One value per saved style, so a change and a deletion of one clash.
      case "CreateStyle":
        add(op.style.id.value, "style", op);
        break;
      case "UpdateStyle":
      case "DeleteStyle":
        add(op.id.value, "style", op);
        break;
      // The order of the whole list of styles is one value.
      case "MoveStyle":
        add(documentId, "style_order", op);
        break;
      default: {
        const loose = op as { id?: { value: string }; node_id?: { value: string }; instance_id?: { value: string } };
        add(loose.id?.value ?? loose.node_id?.value ?? loose.instance_id?.value ?? documentId, op.kind, op);
      }
    }
  }
  return Array.from(changes.values());
}

/** One value a stale proposal writes that was also changed since the proposal was made. */
export interface StaleOverlap {
  target_id: string;
  field: string;
  /** Canonical JSON; null when the item does not exist. */
  at_proposal: string | null;
  now: string | null;
  proposed: string | null;
}

/** M3-05.03: which of the values `operations` write differ between `base` and `current`. */
export function staleOverlaps(base: Document, current: Document, operations: readonly Operation[]): StaleOverlap[] {
  const preview = new ProposalEngine().previewOperations(base, [...operations]);
  const proposed = preview.ok ? preview.value.document : null;
  return splitChanges(operations, base).flatMap((change) => {
    const at = fieldValue(base, change.target_id, change.field);
    const now = fieldValue(current, change.target_id, change.field);
    if (at === now) return [];
    return [{
      target_id: change.target_id,
      field: change.field,
      at_proposal: at,
      now,
      proposed: proposed ? fieldValue(proposed, change.target_id, change.field) : null,
    }];
  });
}

/** Canonical value one change produces in a derived document (null = absent). */
function fieldValue(doc: Document, targetId: string, field: string): string | null {
  if (field === "artwork_theme") return canonicalJson(doc.manifest.artwork_theme ?? null);
  if (field === "breakpoints" && targetId === doc.manifest.document_id.value) return canonicalJson(doc.manifest.breakpoints ?? []);
  if (field === "font") {
    const font = doc.fonts?.find((entry) => entry.sha256 === targetId);
    return font ? canonicalJson(font) : null;
  }
  // What a move to a page writes is where the layer is, which the layer itself does not say.
  if (field === "MoveNodeToPage") {
    const page = doc.manifest.pages.find((entry) => entry.nodes.some((node) => node.id.value === targetId));
    return page ? canonicalJson(page.id.value) : null;
  }
  const target =
    collectNodes(doc).get(targetId) ?? collectTokens(doc).get(targetId) ?? collectComponents(doc).get(targetId) ?? collectSets(doc).get(targetId);
  if (!target) return null;
  if (field === "*delete" || field === "*create") return canonicalJson(target);
  const record = target as unknown as Record<string, unknown>;
  if (field === "layout" && record["layout"] !== undefined) return canonicalJson(withStrokes(record["layout"] as Layout, false));
  if (field === "strokes_take_space") return canonicalJson(takesStrokes(record["layout"] as Layout | undefined));
  // The one value of a set besides its name; see splitChanges.
  if (field === "members" && "axes" in record) return canonicalJson({ axes: record["axes"], members: record["members"], width_axis: record["width_axis"] ?? null });
  if (field === "paint") {
    const bindings = record["token_bindings"] as { fill?: unknown } | null | undefined;
    return canonicalJson({ paint: record["paint"] ?? null, fill: bindings?.fill ?? null });
  }
  if (field === "icon") {
    const node = target as Node;
    return canonicalJson({ icon: node.icon ?? null, drawing_box: node.surface?.drawing_box ?? null });
  }
  // `placement`, `grid_span`, `own_size`, `grid_cell` and the settings of an item, `shape` too, are omitted when unused, so their absence is a value, not the whole layer.
  if (["placement", "grid_span", "own_size", "grid_cell", "align_self", "margin", "keeps_space", "size_rel", "shape", "text", "token_bindings", "variant"].includes(field)) return canonicalJson(record[field] ?? null);
  if (field.startsWith("width:")) {
    const overrides = target as { width_overrides?: WidthOverride[] | null };
    const last = field.lastIndexOf(":");
    // Without a property (a "clear all" with nothing to clear) the whole range is the value.
    const hasProperty = last > "width".length;
    const rangeId = field.slice("width:".length, hasProperty ? last : undefined);
    const set = (widthOverrideFor(overrides, rangeId)?.set ?? {}) as Record<string, unknown>;
    if (!hasProperty) return canonicalJson(set);
    const property = field.slice(last + 1);
    // "Inherited" (absent) and an explicit null override are different values.
    return canonicalJson(property in set ? { value: set[property] } : {});
  }
  // An operation that names no field is judged by the whole of what it changes. A named field that is absent is
  // one the layer does not use: that is its value, and a rename beside it changes nothing about it.
  return canonicalJson(field in record || !/^[A-Z]/.test(field) ? (record[field] ?? null) : record);
}

function validRequirementLink(link: DirectionRequirementLink): boolean {
  return (
    typeof link.requirementId === "string" &&
    link.requirementId.trim().length > 0 &&
    ((link.nodeIds?.length ?? 0) > 0 || (link.tokenIds?.length ?? 0) > 0)
  );
}

export class ExplorationBoard {
  private readonly baseDocument: Document;
  private readonly baseRevision: Revision;
  private readonly baseHashPromise: Promise<string>;
  private readonly branches = new Map<string, ExplorationBranch>();
  private readonly engine = new ProposalEngine();
  private readonly brief: BriefDocument | null;

  constructor(base: Document, options: ExplorationBoardOptions = {}) {
    this.baseDocument = structuredClone(base) as Document;
    this.baseRevision = base.manifest.revision;
    this.baseHashPromise = sha256Hex(canonicalJson(this.baseDocument));
    this.brief = options.brief ? (structuredClone(options.brief) as BriefDocument) : null;
  }

  async getBaseHash(): Promise<string> {
    return this.baseHashPromise;
  }

  getBaseDocument(): Document {
    return structuredClone(this.baseDocument) as Document;
  }

  async getBaseSnapshot(): Promise<BaseSnapshot> {
    return { revision: this.baseRevision, hash: await this.baseHashPromise };
  }

  getBranch(branchId: string): ExplorationBranch | undefined {
    return this.branches.get(branchId);
  }

  listBranches(): ExplorationBranch[] {
    return Array.from(this.branches.values()).sort((a, b) => a.id.localeCompare(b.id));
  }

  /** The independently selectable changes of one branch, in operation order. */
  listBranchChanges(branchId: string): BranchChange[] {
    const branch = this.branches.get(branchId);
    if (!branch) return [];
    return splitChanges(branch.operations, this.baseDocument);
  }

  /** Undo a merge made by `mergeSelected` (one revision back), if the document has not moved on. */
  undoMerge(store: DocumentStore, proposalId: string) {
    return this.engine.undoProposal(store, proposalId);
  }

  /** Create one direction branch from the immutable base revision. */
  async createBranch(input: ExplorationDirectionInput): Promise<ExplorationResult<ExplorationBranch>> {
    const built = await this.buildBranch(input);
    if (!built.ok) return built;
    this.branches.set(built.value.id, built.value);
    return built;
  }

  /**
   * Create at least 3 materially distinct directions from the same immutable
   * base revision. Fails when two directions derive the same document.
   */
  async createDirections(
    inputs: ExplorationDirectionInput[],
  ): Promise<ExplorationResult<ExplorationBranch[]>> {
    if (inputs.length < 3) {
      return error(
        "TOO_FEW_DIRECTIONS",
        `Exploration requires at least 3 directions (got ${inputs.length}).`,
      );
    }
    const built: ExplorationBranch[] = [];
    const ids = new Set<string>();
    for (const input of inputs) {
      if (ids.has(input.id)) {
        return error("DUPLICATE_BRANCH_ID", `Duplicate direction id "${input.id}".`);
      }
      ids.add(input.id);
      const branch = await this.buildBranch(input);
      if (!branch.ok) return branch;
      built.push(branch.value);
    }
    const contentHashes = new Set(built.map((branch) => branch.content_hash));
    if (contentHashes.size !== built.length) {
      return error(
        "DIRECTIONS_NOT_DISTINCT",
        "Directions must derive materially distinct documents from the shared base revision.",
        {
          content_hashes: built.map((branch) => ({
            branch_id: branch.id,
            content_hash: branch.content_hash,
          })),
        },
      );
    }
    for (const branch of built) {
      this.branches.set(branch.id, branch);
    }
    return { ok: true, value: built };
  }

  /**
   * Apply additional operations to one branch only. Base and other branches
   * are untouched. Approved branches return to draft until re-approved.
   */
  async editBranch(
    branchId: string,
    operations: Operation[],
    options: { replace?: boolean } = {},
  ): Promise<ExplorationResult<ExplorationBranch>> {
    const branch = this.branches.get(branchId);
    if (!branch) return error("BRANCH_NOT_FOUND", `Branch "${branchId}" not found.`);
    if (branch.status === "rejected" || branch.status === "archived" || branch.status === "merged") {
      return error("BRANCH_NOT_EDITABLE", `Branch "${branchId}" is ${branch.status}.`);
    }
    if (operations.length === 0) {
      return error("EMPTY_OPERATIONS", "Branch edit requires at least one operation.");
    }
    const nextOps = options.replace ? [...operations] : [...branch.operations, ...operations];
    const preview = await this.derive(this.baseDocument, nextOps);
    if (!preview.ok) return preview;
    const updated: ExplorationBranch = {
      ...branch,
      operations: nextOps,
      document: preview.value.document,
      diff: preview.value.diff,
      content_hash: await hashDocument(preview.value.document),
      edit_count: branch.edit_count + 1,
      status: "draft",
      updated_at: new Date().toISOString(),
    };
    delete updated.merged_change_ids;
    this.branches.set(branchId, updated);
    return { ok: true, value: updated };
  }

  approveBranch(branchId: string): ExplorationResult<ExplorationBranch> {
    const branch = this.branches.get(branchId);
    if (!branch) return error("BRANCH_NOT_FOUND", `Branch "${branchId}" not found.`);
    if (branch.status !== "draft") {
      return error("BRANCH_NOT_DRAFT", `Branch "${branchId}" is ${branch.status}.`);
    }
    branch.status = "approved";
    branch.updated_at = new Date().toISOString();
    return { ok: true, value: branch };
  }

  /** Reject a branch. Base document and base hash stay unchanged. */
  rejectBranch(branchId: string): ExplorationResult<ExplorationBranch> {
    const branch = this.branches.get(branchId);
    if (!branch) return error("BRANCH_NOT_FOUND", `Branch "${branchId}" not found.`);
    if (branch.status === "merged") {
      return error("BRANCH_ALREADY_MERGED", `Branch "${branchId}" already merged.`);
    }
    branch.status = "rejected";
    branch.updated_at = new Date().toISOString();
    return { ok: true, value: branch };
  }

  archiveBranch(branchId: string): ExplorationResult<ExplorationBranch> {
    const branch = this.branches.get(branchId);
    if (!branch) return error("BRANCH_NOT_FOUND", `Branch "${branchId}" not found.`);
    if (branch.status === "merged") {
      return error("BRANCH_ALREADY_MERGED", `Branch "${branchId}" already merged.`);
    }
    branch.status = "archived";
    branch.updated_at = new Date().toISOString();
    return { ok: true, value: branch };
  }

  /**
   * Compare directions from actual derived documents and operation diffs.
   * Alignment keys are stable node IDs, token IDs and brief requirement IDs.
   */
  async compareDirections(branchIds?: string[]): Promise<ExplorationResult<ExplorationComparison>> {
    const branches = branchIds
      ? branchIds.map((id) => this.branches.get(id))
      : this.listBranches();
    for (let i = 0; i < branches.length; i += 1) {
      const branch = branches[i];
      if (!branch) {
        return error("BRANCH_NOT_FOUND", `Branch "${branchIds![i]}" not found.`);
      }
    }
    const selected = branches as ExplorationBranch[];
    if (selected.length === 0) {
      return error("NO_BRANCHES", "No branches to compare.");
    }

    const baseHash = await this.getBaseHash();
    const baseNodes = collectNodes(this.baseDocument);
    const baseTokens = collectTokens(this.baseDocument);
    const baseComponents = collectComponents(this.baseDocument);
    const baseHashes = new Map<string, string>();
    const hashCache = new Map<string, string>();
    const cachedHash = async (value: string | null): Promise<string> => {
      const key = value ?? "\0absent";
      const cached = hashCache.get(key);
      if (cached !== undefined) return cached;
      const hashed = await hashValue(value);
      hashCache.set(key, hashed);
      return hashed;
    };

    const actualDiffs = new Map<string, ProposalDiff>();
    for (const branch of selected) {
      actualDiffs.set(branch.id, computeProposalDiff(this.baseDocument, branch.document));
    }

    const changedByKind = (branch: ExplorationBranch): Record<AlignmentKind, Set<string>> => {
      const diff = actualDiffs.get(branch.id)!;
      const result: Record<AlignmentKind, Set<string>> = {
        node: new Set<string>(),
        token: new Set<string>(),
        component: new Set<string>(),
      };
      for (const id of [...diff.added_ids, ...diff.removed_ids, ...diff.modified_ids]) {
        const kind = kindOfId(id.value, branch.document, this.baseDocument);
        if (kind !== "document") result[kind].add(id.value);
      }
      return result;
    };

    const changes = new Map<string, Record<AlignmentKind, Set<string>>>();
    for (const branch of selected) changes.set(branch.id, changedByKind(branch));

    const alignments = async (kind: AlignmentKind): Promise<IdAlignment[]> => {
      const union = new Set<string>();
      for (const set of changes.values()) {
        for (const id of set[kind]) union.add(id);
      }
      const out: IdAlignment[] = [];
      for (const id of Array.from(union).sort()) {
        const baseValue =
          kind === "node"
            ? (baseNodes.has(id) ? canonicalJson(baseNodes.get(id)) : null)
            : kind === "token"
              ? (baseTokens.has(id) ? canonicalJson(baseTokens.get(id)) : null)
              : baseComponents.has(id)
                ? canonicalJson(baseComponents.get(id))
                : null;
        let baseHashValue = baseHashes.get(`${kind}:${id}`);
        if (baseHashValue === undefined) {
          baseHashValue = await cachedHash(baseValue);
          baseHashes.set(`${kind}:${id}`, baseHashValue);
        }
        const cells: Record<string, ChangeStatusCell> = {};
        const changedBy: string[] = [];
        const resultHashes = new Set<string>();
        for (const branch of selected) {
          const value = canonicalValue(kind, branch.document, id);
          const valueHash = await cachedHash(value);
          const changed = changes.get(branch.id)![kind].has(id);
          let status: ChangeStatusCell["status"] = "unchanged";
          if (changed) {
            changedBy.push(branch.id);
            resultHashes.add(valueHash);
            if (baseValue === null && value !== null) status = "added";
            else if (baseValue !== null && value === null) status = "removed";
            else status = "modified";
          }
          cells[branch.id] = { status, changed, value_hash: valueHash };
        }
        out.push({
          id,
          kind,
          base_value_hash: baseHashValue,
          branches: cells,
          changed_by: changedBy,
          same_result: resultHashes.size <= 1,
        });
      }
      return out;
    };

    const nodes = await alignments("node");
    const tokens = await alignments("token");

    const requirementIds = new Set<string>();
    for (const branch of selected) {
      for (const link of branch.requirement_links) requirementIds.add(link.requirementId);
    }
    const briefRequirementIds = this.brief
      ? new Set(this.brief.requirements.map((requirement) => requirement.id))
      : null;
    const exceptions: ComparisonException[] = [];
    for (const branch of selected) {
      if (branch.base_revision !== this.baseRevision || branch.base_hash !== baseHash) {
        exceptions.push({
          code: "STALE_REVISION",
          message: `Branch "${branch.id}" was built on revision ${branch.base_revision}, not current base ${this.baseRevision}.`,
          branchId: branch.id,
        });
      }
      if (!branch.rationale.trim()) {
        exceptions.push({
          code: "MISSING_RATIONALE",
          message: `Branch "${branch.id}" has no rationale.`,
          branchId: branch.id,
        });
      }
    }

    const requirements: RequirementAlignment[] = [];
    for (const requirementId of Array.from(requirementIds).sort()) {
      if (briefRequirementIds && !briefRequirementIds.has(requirementId)) {
        exceptions.push({
          code: "UNKNOWN_REQUIREMENT",
          message: `Requirement "${requirementId}" is not in the linked brief.`,
          requirementId,
        });
      }
      const branchCells: RequirementAlignment["branches"] = {};
      const addressedBy: string[] = [];
      for (const branch of selected) {
        const links = branch.requirement_links.filter((link) => link.requirementId === requirementId);
        if (links.length === 0) {
          branchCells[branch.id] = {
            linked: false,
            addressed: false,
            changedNodeIds: [],
            changedTokenIds: [],
          };
          continue;
        }
        const scopeNodes = new Set<string>();
        const scopeTokens = new Set<string>();
        for (const link of links) {
          for (const id of link.nodeIds ?? []) scopeNodes.add(id);
          for (const id of link.tokenIds ?? []) scopeTokens.add(id);
          if (!validRequirementLink(link)) {
            exceptions.push({
              code: "UNSCOPED_REQUIREMENT_LINK",
              message: `Requirement link "${requirementId}" on branch "${branch.id}" has no node or token scope.`,
              branchId: branch.id,
              requirementId,
            });
          }
        }
        const branchChanges = changes.get(branch.id)!;
        const changedNodeIds = Array.from(scopeNodes)
          .filter((id) => branchChanges.node.has(id))
          .sort();
        const changedTokenIds = Array.from(scopeTokens)
          .filter((id) => branchChanges.token.has(id))
          .sort();
        const addressed = changedNodeIds.length > 0 || changedTokenIds.length > 0;
        if (addressed) addressedBy.push(branch.id);
        branchCells[branch.id] = {
          linked: true,
          addressed,
          changedNodeIds,
          changedTokenIds,
        };
      }
      const unequal = addressedBy.length > 0 && addressedBy.length < selected.length;
      requirements.push({
        requirementId,
        branches: branchCells,
        addressed_by: addressedBy,
        unequal_coverage: unequal,
      });
      if (unequal) {
        exceptions.push({
          code: "UNEQUAL_REQUIREMENT_COVERAGE",
          message: `Requirement "${requirementId}" is addressed by ${addressedBy.join(", ")} only.`,
          requirementId,
        });
      }
    }

    const pairwise: PairwiseComparison[] = [];
    let divergentCount = 0;
    for (let i = 0; i < selected.length; i += 1) {
      for (let j = i + 1; j < selected.length; j += 1) {
        const a = selected[i]!;
        const b = selected[j]!;
        const aAlignments = [...nodes, ...tokens].filter((entry) =>
          entry.changed_by.includes(a.id) && entry.changed_by.includes(b.id),
        );
        const common = aAlignments.map((entry) => entry.id).sort();
        const divergent = aAlignments
          .filter((entry) => entry.branches[a.id]!.value_hash !== entry.branches[b.id]!.value_hash)
          .map((entry) => entry.id)
          .sort();
        const sharedSame = aAlignments
          .filter((entry) => entry.branches[a.id]!.value_hash === entry.branches[b.id]!.value_hash)
          .map((entry) => entry.id)
          .sort();
        divergentCount += divergent.length;
        pairwise.push({
          a: a.id,
          b: b.id,
          common_changed_ids: common,
          divergent_ids: divergent,
          shared_same_ids: sharedSame,
        });
      }
    }

    const summaries: BranchSummary[] = [];
    for (const branch of selected) {
      const diff = computeProposalDiff(this.baseDocument, branch.document);
      const branchChanges = changes.get(branch.id)!;
      summaries.push({
        id: branch.id,
        name: branch.name,
        status: branch.status,
        base_revision: branch.base_revision,
        base_hash: branch.base_hash,
        content_hash: branch.content_hash,
        operations: branch.operations.length,
        added_ids: diff.added_ids.map((id) => id.value).sort(),
        removed_ids: diff.removed_ids.map((id) => id.value).sort(),
        modified_ids: diff.modified_ids.map((id) => id.value).sort(),
        node_change_ids: Array.from(branchChanges.node).sort(),
        token_change_ids: Array.from(branchChanges.token).sort(),
        component_change_ids: Array.from(branchChanges.component).sort(),
      });
    }

    const distinctHashes = new Set(selected.map((branch) => branch.content_hash));
    const allShareBase = selected.every(
      (branch) => branch.base_revision === this.baseRevision && branch.base_hash === baseHash,
    );
    return {
      ok: true,
      value: {
        schema: "layouthero-c6-02-comparison-v1",
        base_revision: this.baseRevision,
        base_hash: baseHash,
        branches: summaries,
        nodes,
        tokens,
        requirements,
        pairwise,
        exceptions,
        summary: {
          branch_count: selected.length,
          distinct_content_hashes: distinctHashes.size,
          materially_distinct: distinctHashes.size === selected.length,
          all_share_base: allShareBase,
          divergent_id_count: divergentCount,
        },
      },
    };
  }

  /**
   * Preview a merge of selected parts of branches before applying it.
   * Reports conflicting overlapping node/token edits. Does not touch any document.
   */
  async previewMerge(
    selections: MergeSelectionPart[],
  ): Promise<ExplorationResult<MergePreview>> {
    if (selections.length === 0) {
      return error("EMPTY_SELECTION", "Select at least one branch part to merge.");
    }
    const seenBranches = new Set<string>();
    const resolved: Array<{
      branch: ExplorationBranch;
      changeIds: string[];
      changes: BranchChange[];
    }> = [];
    for (const selection of selections) {
      if (seenBranches.has(selection.branch_id)) {
        return error(
          "DUPLICATE_BRANCH_SELECTION",
          `Branch "${selection.branch_id}" selected more than once.`,
        );
      }
      seenBranches.add(selection.branch_id);
      const branch = this.branches.get(selection.branch_id);
      if (!branch) {
        return error("BRANCH_NOT_FOUND", `Branch "${selection.branch_id}" not found.`);
      }
      if (branch.status === "rejected" || branch.status === "archived") {
        return error("BRANCH_NOT_ACTIVE", `Branch "${branch.id}" is ${branch.status}.`);
      }
      const changes = this.listBranchChanges(branch.id);
      const keys = new Set(changes.map((change) => change.key));
      const targets = new Set(changes.map((change) => change.target_id));
      if (selection.change_ids && selection.change_ids.length === 0) {
        return error(
          "EMPTY_CHANGE_SELECTION",
          `Selection for branch "${branch.id}" has no change_ids.`,
        );
      }
      for (const id of selection.change_ids ?? []) {
        if (!keys.has(id) && !targets.has(id)) {
          return error(
            "UNKNOWN_CHANGE_ID",
            `Change id "${id}" is not a change in branch "${branch.id}".`,
          );
        }
      }
      const wanted = selection.change_ids ? new Set(selection.change_ids) : null;
      const picked = changes.filter((change) => !wanted || wanted.has(change.key) || wanted.has(change.target_id));
      if (picked.length === 0) {
        return error(
          "SELECTION_HAS_NO_OPERATIONS",
          `Selected changes in branch "${branch.id}" map to no operations.`,
        );
      }
      const changeIds = [...(selection.change_ids ?? targets)].sort();
      resolved.push({ branch, changeIds, changes: structuredClone(picked) as BranchChange[] });
    }

    const selectedChangeIds: Record<string, string[]> = {};
    for (const part of resolved) selectedChangeIds[part.branch.id] = part.changeIds;

    const conflicts: MergeConflict[] = [];
    const fields = new Map<
      string,
      { targetId: string; field: string; entries: Array<{ branchId: string; value: string | null; doc: Document }> }
    >();

    for (const part of resolved) {
      const preview = this.engine.previewOperations(
        this.baseDocument,
        operationsOf(part.changes),
      );
      if (!preview.ok) {
        return error(
          "INVALID_SELECTION",
          `Selected operations for branch "${part.branch.id}" do not apply to base: ${preview.error.message}`,
        );
      }
      for (const change of part.changes) {
        const entry = fields.get(change.key) ?? { targetId: change.target_id, field: change.field, entries: [] };
        entry.entries.push({
          branchId: part.branch.id,
          value: change.field === "*delete" ? null : fieldValue(preview.value.document, change.target_id, change.field),
          doc: preview.value.document,
        });
        fields.set(change.key, entry);
      }
    }

    const documentId = this.baseDocument.manifest.document_id.value;
    const kindIn = (targetId: string, doc: Document): ValueKind => kindOfId(targetId, doc, this.baseDocument);
    const overlapped = new Map<string, { kind: AlignmentKind; id: string; branches: Set<string> }>();
    /** Identical edits are applied once: the later copy (a second CreateNode, say) is dropped. */
    const duplicates = new Set<string>();

    for (const [key, { targetId, field, entries }] of fields) {
      // Deleting a target clashes with every other branch's edit of it.
      const deleteKey = `${targetId}#*delete`;
      const deleters = field === "*delete" ? [] : (fields.get(deleteKey)?.entries ?? []);
      const clashing = deleters.filter((deleter) => !entries.some((entry) => entry.branchId === deleter.branchId));
      const all = [...entries, ...clashing];
      if (all.length < 2) continue;
      const kind = field === "artwork_theme" ? "document" : kindIn(targetId, all[0]!.doc);
      if (new Set(all.map((entry) => entry.value ?? "\0absent")).size <= 1) {
        for (const entry of entries.slice(1)) duplicates.add(`${entry.branchId}:${key}`);
        if (kind !== "document") {
          const overlap = overlapped.get(targetId) ?? { kind, id: targetId, branches: new Set<string>() };
          for (const entry of all) overlap.branches.add(entry.branchId);
          overlapped.set(targetId, overlap);
        }
        continue;
      }
      const values: Record<string, unknown> = {};
      const valueHashes: Record<string, string> = {};
      for (const entry of all) {
        values[entry.branchId] = parseCanonical(
          canonicalValue(kind, entry.doc, kind === "document" ? documentId : targetId),
        );
        valueHashes[entry.branchId] = await hashValue(entry.value);
      }
      const branches = all.map((entry) => entry.branchId).sort();
      conflicts.push({
        kind,
        id: targetId,
        field,
        key,
        keys: Object.fromEntries(
          all.map((entry) => [entry.branchId, clashing.includes(entry) ? deleteKey : key]),
        ),
        branches,
        message: `Overlapping ${kind} edit of "${field}" on "${targetId}" differs between ${branches.join(", ")}.`,
        values,
        value_hashes: valueHashes,
      });
    }
    const identicalOverlaps: MergeOverlap[] = Array.from(overlapped.values())
      .filter((overlap) => !conflicts.some((conflict) => conflict.id === overlap.id))
      .map((overlap) => ({ kind: overlap.kind, id: overlap.id, branches: [...overlap.branches].sort() }));

    const allOperations: Operation[] = operationsOf(
      resolved.flatMap((part) => part.changes.filter((change) => !duplicates.has(`${part.branch.id}:${change.key}`))),
    );

    let mergedDocument: Document | null = null;
    let mergedDiff: ProposalDiff | null = null;
    let mergedHash: string | null = null;
    if (allOperations.length > 0 && conflicts.length === 0) {
      const combined = this.engine.previewOperations(this.baseDocument, allOperations);
      if (!combined.ok) {
        conflicts.push({
          kind: "dependency",
          id: "operations",
          branches: resolved.map((part) => part.branch.id),
          message: `Selected operations do not combine: ${combined.error.message}`,
          values: {},
          value_hashes: {},
        });
      } else {
        const validation = validateStrict(combined.value.document);
        if (!validation.ok) {
          conflicts.push({
            kind: "dependency",
            id: "document",
            branches: resolved.map((part) => part.branch.id),
            message: `Combined document fails validation: ${validation.error.message}`,
            values: {},
            value_hashes: {},
          });
        } else {
          mergedDocument = combined.value.document;
          mergedDiff = computeProposalDiff(this.baseDocument, mergedDocument);
          mergedHash = await hashDocument(mergedDocument);
        }
      }
    }
    const clean = conflicts.length === 0 && mergedDocument !== null;
    return {
      ok: true,
      value: {
        selections: selections.map((selection) => ({
          branch_id: selection.branch_id,
          ...(selection.change_ids ? { change_ids: [...selection.change_ids] } : {}),
        })),
        selected_change_ids: selectedChangeIds,
        operations: allOperations,
        merged_document: clean ? mergedDocument : null,
        diff: clean ? mergedDiff : null,
        document_hash: clean ? mergedHash : null,
        conflicts,
        identical_overlaps: identicalOverlaps,
        clean,
      },
    };
  }

  /**
   * Merge selected approved branch changes against an expected revision.
   * Only selected operations are proposed and applied through ProposalEngine.
   * Rejects stale revision, unapproved branches and unresolved conflicts.
   */
  async mergeSelected(
    store: DocumentStore,
    selections: MergeSelectionPart[],
    expectedRevision: Revision,
    actorId?: string,
    proposalId?: string,
  ): Promise<ExplorationResult<MergeResult>> {
    if (selections.length === 0) {
      return error("EMPTY_SELECTION", "Select at least one branch part to merge.");
    }
    const currentRevision = store.getRevision();
    if (currentRevision !== expectedRevision) {
      return error(
        "STALE_CONFLICT",
        `Merge expected revision ${expectedRevision}, but document is at ${currentRevision}.`,
        { expected_revision: expectedRevision, current_revision: currentRevision },
      );
    }
    if (expectedRevision !== this.baseRevision) {
      return error(
        "STALE_CONFLICT",
        `Merge expected revision ${expectedRevision}, but branches were created on base ${this.baseRevision}.`,
        { expected_revision: this.baseRevision, current_revision: expectedRevision },
      );
    }
    const baseHash = await this.getBaseHash();
    const storeDoc = snapshotView(store.getSnapshot());
    if ((await hashDocument(storeDoc)) !== baseHash) {
      return error(
        "STALE_CONFLICT",
        "Document content at expected revision differs from the immutable branch base.",
        { expected_revision: expectedRevision, current_revision: currentRevision },
      );
    }
    for (const selection of selections) {
      const branch = this.branches.get(selection.branch_id);
      if (!branch) {
        return error("BRANCH_NOT_FOUND", `Branch "${selection.branch_id}" not found.`);
      }
      if (branch.status !== "approved") {
        return error(
          "BRANCH_NOT_APPROVED",
          `Branch "${branch.id}" is ${branch.status}; approve it before merge.`,
        );
      }
      if (branch.base_revision !== expectedRevision || branch.base_hash !== baseHash) {
        return error(
          "STALE_CONFLICT",
          `Branch "${branch.id}" was built on a different base revision or content.`,
          { expected_revision: branch.base_revision, current_revision: expectedRevision },
        );
      }
    }

    const preview = await this.previewMerge(selections);
    if (!preview.ok) return preview;
    if (!preview.value.clean || !preview.value.merged_document || !preview.value.diff) {
      return error(
        "MERGE_CONFLICT",
        "Selected changes conflict; resolve conflicts before merge.",
        { conflicts: preview.value.conflicts as unknown as Record<string, unknown>[] },
      );
    }

    const context: TaskContext = {
      brief: "C6-02: merge selected approved branch changes",
      selectedFrameIds: (preview.value.diff.affected_frame_ids ?? []).map((id) => id.value),
      selectedTokenIds: [],
      assetIds: [],
      revision: String(expectedRevision),
      previewSizeEstimate: preview.value.operations.length * 50,
    };
    const created = this.engine.createProposal(
      storeDoc,
      preview.value.operations,
      context,
      proposalId,
    );
    if (!created.ok) {
      return error(created.error.code, created.error.message);
    }
    const applied = this.engine.applyProposal(store, created.value.id, actorId);
    if (!applied.ok) {
      return error(applied.error.code, applied.error.message);
    }
    const now = new Date().toISOString();
    for (const selection of selections) {
      const branch = this.branches.get(selection.branch_id)!;
      branch.status = "merged";
      branch.merged_change_ids = preview.value.selected_change_ids[selection.branch_id] ?? [];
      branch.updated_at = now;
    }
    return {
      ok: true,
      value: {
        proposal: created.value,
        merge: applied.value,
        merged_change_ids: preview.value.selected_change_ids,
        preview: preview.value,
      },
    };
  }

  private async buildBranch(
    input: ExplorationDirectionInput,
  ): Promise<ExplorationResult<ExplorationBranch>> {
    if (!input.id.trim()) {
      return error("INVALID_BRANCH", "Direction id is required.");
    }
    if (this.branches.has(input.id)) {
      return error("DUPLICATE_BRANCH_ID", `Branch "${input.id}" already exists.`);
    }
    if (!input.rationale.trim()) {
      return error(
        "MISSING_RATIONALE",
        `Direction "${input.id}" requires a rationale.`,
      );
    }
    if (!input.name.trim()) {
      return error("INVALID_BRANCH", `Direction "${input.id}" requires a name.`);
    }
    if (input.operations.length === 0) {
      return error("EMPTY_OPERATIONS", `Direction "${input.id}" requires at least one operation.`);
    }
    const links = structuredClone(input.requirements ?? []) as DirectionRequirementLink[];
    if (this.brief) {
      const known = new Set(this.brief.requirements.map((requirement) => requirement.id));
      for (const link of links) {
        if (!known.has(link.requirementId)) {
          return error(
            "UNKNOWN_REQUIREMENT",
            `Requirement "${link.requirementId}" is not in the linked brief.`,
          );
        }
      }
    }
    const derived = await this.derive(this.baseDocument, input.operations);
    if (!derived.ok) return derived;
    const now = new Date().toISOString();
    const baseHash = await this.getBaseHash();
    const branch: ExplorationBranch = {
      id: input.id,
      name: input.name,
      rationale: input.rationale,
      tradeoffs: input.tradeoffs,
      base_revision: this.baseRevision,
      base_hash: baseHash,
      status: "draft",
      operations: structuredClone(input.operations) as Operation[],
      document: derived.value.document,
      diff: derived.value.diff,
      content_hash: await hashDocument(derived.value.document),
      requirement_links: links,
      edit_count: 1,
      created_at: now,
      updated_at: now,
    };
    return { ok: true, value: branch };
  }

  private async derive(
    base: Document,
    operations: Operation[],
  ): Promise<ExplorationResult<{ document: Document; diff: ProposalDiff }>> {
    const preview = this.engine.previewOperations(base, operations);
    if (!preview.ok) {
      return error("INVALID_OPERATION", preview.error.message);
    }
    const validation = validateStrict(preview.value.document);
    if (!validation.ok) {
      return error(
        "INVALID_DOCUMENT",
        `Derived branch document is invalid: ${validation.error.message}`,
      );
    }
    return {
      ok: true,
      value: { document: preview.value.document, diff: preview.value.diff },
    };
  }
}

