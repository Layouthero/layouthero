// Library duplicate search (DS10). Read-only: it never merges components or writes groups.
import { carriedChoices, setOfComponent, variantSwitch, type ComponentSet } from "./componentSets";
import type { SlotProblem } from "./slots";
import { componentUsage, planInstanceSwap } from "./components";
import { canonicalJson, type Component, type Document, type Id, type Node } from "./index";
import { sha256HexSync } from "./hash";
import { withoutSiteLinksInComponent } from "./links";
import { pictureRefs } from "./assetRefs";

export interface LibraryContractFingerprint {
  component_id: string;
  name: string;
  contract_hash: string;
}

export interface LibraryDuplicateMember extends LibraryContractFingerprint {
  /** `match` when this member's contract equals the group's majority contract. */
  contract: "match" | "differs";
}

export interface LibraryDuplicateHit {
  visual_hash: string;
  /** `match` when every member has the same property contract. */
  status: "match" | "warning";
  warning: string | null;
  members: LibraryDuplicateMember[];
}

export interface RejectedNameMatch {
  left_id: string;
  right_id: string;
  normalized_name: string;
  reason: "similar name is not a subtree match";
}

export interface LibraryDuplicateReport {
  /** Search never writes a shared group or merges components. */
  auto_merged: false;
  hits: LibraryDuplicateHit[];
  rejected_name_matches: RejectedNameMatch[];
}

function visualNode(component: Component, node: Node): Record<string, unknown> {
  const byId = new Map(component.nodes.map((entry) => [entry.id.value, entry]));
  return {
    kind: node.kind,
    visible: node.visible,
    geometry: node.geometry,
    layout: node.layout,
    paint: node.paint,
    size_mode: node.size_mode,
    text: node.text ?? null,
    component_ref: node.component_ref?.value ?? null,
    children: node.children.map((child) => {
      const next = byId.get(child.value);
      return next ? visualNode(component, next) : { missing: true };
    }),
  };
}

/** Appearance of the template subtree. Node ids and the component name are excluded. */
export function componentVisualHash(component: Component): string {
  const root = component.nodes.find((node) => node.id.value === component.root_node_id.value);
  const tree = root ? visualNode(component, root) : { missing: true };
  return sha256HexSync(canonicalJson(tree));
}

/** Property contract: properties, variants, whitelist and slot rules. Node ids are excluded. */
export function componentContractHash(component: Component): string {
  const properties = [...(component.properties ?? [])]
    .map((prop) => ({
      name: prop.name,
      type: prop.type,
      default: prop.default,
      options: prop.options ? [...prop.options].sort() : [],
      target: prop.target ?? null,
      // Added later: named only where they are there, so that an older contract keeps its hash.
      ...(prop.id !== undefined ? { id: prop.id } : {}),
      ...(prop.targets !== undefined ? { targets: [...prop.targets].sort() } : {}),
      ...(prop.preferred !== undefined ? { preferred: [...prop.preferred] } : {}),
    }))
    .sort((a, b) => a.name.localeCompare(b.name));
  const variantAxes = [...(component.variant_axes ?? [])]
    .map((axis) => ({
      name: axis.name,
      values: [...axis.values].sort(),
      default_value: axis.default_value ?? null,
      ...(axis.switch_on !== undefined ? { switch_on: axis.switch_on } : {}),
    }))
    .sort((a, b) => a.name.localeCompare(b.name));
  const variants = [...(component.variants ?? [])]
    .map((variant) =>
      Object.keys(variant.combination)
        .sort()
        .map((key) => `${key}=${variant.combination[key]}`)
        .join("&")
    )
    .sort();
  const slots = [...(component.slots ?? [])]
    .map((slot) => ({
      name: slot.name,
      allowed_kinds: [...slot.allowed_kinds].sort(),
      allowed_components: (slot.allowed_components ?? []).map((id) => id.value).sort(),
      min: slot.min ?? null,
      max: slot.max ?? null,
      // Added later: named only where they are there, so that an older contract keeps its hash.
      ...(slot.id !== undefined ? { id: slot.id } : {}),
      ...(slot.description !== undefined ? { description: slot.description } : {}),
      ...(slot.preferred !== undefined ? { preferred: slot.preferred.map((id) => id.value) } : {}),
    }))
    .sort((a, b) => a.name.localeCompare(b.name));
  return sha256HexSync(
    canonicalJson({
      properties,
      variant_axes: variantAxes,
      variants,
      overrides_whitelist: [...component.overrides_whitelist].sort(),
      ...(component.locked_overrides?.length ? { locked_overrides: [...component.locked_overrides].sort() } : {}),
      slots,
      ...(component.nested_properties?.length ? { nested_properties: [...component.nested_properties] } : {}),
    })
  );
}

const NAME_NOISE = new Set(["copy", "kopia", "dup", "duplicate"]);

/** Names that look alike after stripping copy suffixes and digits. */
export function normalizeComponentName(name: string): string {
  return name
    .toLowerCase()
    .replace(/\d+/g, " ")
    .replace(/[^a-z]+/g, " ")
    .split(" ")
    .filter((part) => part.length > 0 && !NAME_NOISE.has(part))
    .join(" ")
    .trim();
}

/**
 * Group components whose template subtrees match. A shared visual subtree with
 * a different property contract is a warning, not a silent merge. Similar names
 * alone never form a group. Variants of one set are alike on purpose: of each set
 * only the first one in a group is named, and only beside a component from outside it.
 */
export function findLibraryDuplicates(document: Document): LibraryDuplicateReport {
  const setOf = new Map((document.component_sets ?? []).flatMap((set) => set.members.map((member) => [member.component_id.value, set.id.value] as const)));
  const fingerprints = document.components.map((component) => ({
    component,
    visual_hash: componentVisualHash(component),
    contract_hash: componentContractHash(component),
    normalized_name: normalizeComponentName(component.name),
  }));

  const byVisual = new Map<string, typeof fingerprints>();
  for (const entry of fingerprints) {
    const list = byVisual.get(entry.visual_hash) ?? [];
    list.push(entry);
    byVisual.set(entry.visual_hash, list);
  }

  const hits: LibraryDuplicateHit[] = [];
  for (const [visualHash, alike] of byVisual) {
    const named = new Set<string>();
    const members = alike.filter(({ component }) => {
      const set = setOf.get(component.id.value);
      if (set === undefined) return true;
      if (named.has(set)) return false;
      named.add(set);
      return true;
    });
    if (members.length < 2) continue;
    const hashes = new Set(members.map((member) => member.contract_hash));
    const uniform = hashes.size === 1;
    const baseline = majorityContractHash(members);
    hits.push({
      visual_hash: visualHash,
      status: uniform ? "match" : "warning",
      warning: uniform
        ? null
        : `visual subtree matches but property contracts differ (${[...hashes].sort().join(", ")})`,
      members: members.map((member) => ({
        component_id: member.component.id.value,
        name: member.component.name,
        contract_hash: member.contract_hash,
        contract: member.contract_hash === baseline ? "match" : "differs",
      })),
    });
  }

  hits.sort((a, b) => a.visual_hash.localeCompare(b.visual_hash));

  const rejected: RejectedNameMatch[] = [];
  for (let i = 0; i < fingerprints.length; i += 1) {
    for (let j = i + 1; j < fingerprints.length; j += 1) {
      const left = fingerprints[i]!;
      const right = fingerprints[j]!;
      if (left.normalized_name.length === 0 || left.normalized_name !== right.normalized_name) {
        continue;
      }
      if (left.visual_hash === right.visual_hash) continue;
      const set = setOf.get(left.component.id.value);
      if (set !== undefined && set === setOf.get(right.component.id.value)) continue;
      rejected.push({
        left_id: left.component.id.value,
        right_id: right.component.id.value,
        normalized_name: left.normalized_name,
        reason: "similar name is not a subtree match",
      });
    }
  }
  rejected.sort((a, b) => a.left_id.localeCompare(b.left_id) || a.right_id.localeCompare(b.right_id));

  return { auto_merged: false, hits, rejected_name_matches: rejected };
}

export interface LibraryReleaseComponentRecord {
  id: string;
  name: string;
  contract_hash: string;
  content_hash: string;
}

export interface LibraryContractChange {
  component_id: string;
  change: "added" | "removed" | "changed";
  previous_contract_hash: string | null;
  contract_hash: string | null;
}

export interface LibraryReleaseManifest {
  version: string;
  content_hash: string;
  components: LibraryReleaseComponentRecord[];
  contract_changes: LibraryContractChange[];
}

/** Immutable snapshot of the library at publication. */
export interface LibraryRelease {
  version: string;
  content_hash: string;
  manifest: LibraryReleaseManifest;
  components: Component[];
  /** The sets of variants among these components (`components.sets.1`). Absent when there are none. */
  component_sets?: ComponentSet[];
  /** The SHA-256 of the pictures that move among those these components carry. Absent when none moves. */
  animated_pictures?: string[];
}

/** Deprecation notice on a component (DS12). Null replacement keeps every instance. */
export interface ComponentDeprecation {
  message: string;
  replacement_id: Id | null;
  /** Caller-supplied calendar date, `YYYY-MM-DD`. */
  date: string;
}

export interface ComponentSelectionSuggestion {
  component_id: string;
  suggested_id: string;
  deprecated: boolean;
  message: string | null;
  replacement_id: string | null;
  date: string | null;
}

export interface ComponentDeprecationReport {
  component_id: string;
  message: string;
  replacement_id: string | null;
  date: string;
  instance_ids: string[];
  count_by_page: Record<string, number>;
}

const DEPRECATION_DATE = /^\d{4}-\d{2}-\d{2}$/;

export function validateComponentDeprecation(
  component: Component,
  components: readonly Component[]
): string | null {
  const deprecation = component.deprecation;
  if (deprecation == null) return null;
  if (typeof deprecation.message !== "string" || deprecation.message.trim().length === 0) {
    return `component ${component.id.value} deprecation message must be non-empty`;
  }
  if (deprecation.message.length > 500) {
    return `component ${component.id.value} deprecation message exceeds 500 characters`;
  }
  if (!DEPRECATION_DATE.test(deprecation.date)) {
    return `component ${component.id.value} deprecation date must be YYYY-MM-DD`;
  }
  if (deprecation.replacement_id != null) {
    if (deprecation.replacement_id.value === component.id.value) {
      return `component ${component.id.value} cannot be its own replacement`;
    }
    if (!components.some((entry) => entry.id.value === deprecation.replacement_id?.value)) {
      return `component ${component.id.value} replacement ${deprecation.replacement_id.value} does not exist`;
    }
  }
  return null;
}

/** New library selection. A deprecated component with a replacement is suggested, not swapped. */
export function suggestComponentSelection(
  document: Document,
  componentId: Id
): ComponentSelectionSuggestion | { ok: false; error: string } {
  const component = document.components.find((entry) => entry.id.value === componentId.value);
  if (!component) return { ok: false, error: `component ${componentId.value} not found` };
  const deprecation = component.deprecation;
  if (deprecation == null) {
    return {
      component_id: component.id.value,
      suggested_id: component.id.value,
      deprecated: false,
      message: null,
      replacement_id: null,
      date: null,
    };
  }
  return {
    component_id: component.id.value,
    suggested_id: deprecation.replacement_id?.value ?? component.id.value,
    deprecated: true,
    message: deprecation.message,
    replacement_id: deprecation.replacement_id?.value ?? null,
    date: deprecation.date,
  };
}

export function componentDeprecationReport(
  document: Document,
  componentId: Id
): ComponentDeprecationReport | { ok: false; error: string } {
  const component = document.components.find((entry) => entry.id.value === componentId.value);
  if (!component?.deprecation) {
    return { ok: false, error: `component ${componentId.value} is not deprecated` };
  }
  const usage = componentUsage(document, componentId);
  return {
    component_id: component.id.value,
    message: component.deprecation.message,
    replacement_id: component.deprecation.replacement_id?.value ?? null,
    date: component.deprecation.date,
    instance_ids: usage.instance_ids.map((id) => id.value),
    count_by_page: usage.count_by_page,
  };
}

export interface CodeComponentContract {
  component_id: string;
  variants: Array<Record<string, string>>;
  properties: Array<{ name: string; type: string }>;
}

export interface CodeConsistencyComponent {
  component_id: string;
  missing_in_code: Array<Record<string, string>>;
  threatened_instance_ids: string[];
}

export interface CodeConsistencyMapping {
  library_version: string;
  library_hash: string;
  components: CodeConsistencyComponent[];
}

export interface CodeConsistencyState {
  verified: boolean;
  last_mapping: CodeConsistencyMapping | null;
}

export interface CodeConsistencyReport {
  verified: boolean;
  status: "verified" | "unverified";
  /** Set when the repository source cannot be read. */
  message: string | null;
  mapping: CodeConsistencyMapping | null;
  kept_previous_mapping: boolean;
}

export interface DocumentLibrary {
  releases: LibraryRelease[];
  /** Published version the project reproduces. Absent or null means the live library. */
  pin?: string | null;
  /** Last code-contract comparison (DS15). */
  code_consistency?: CodeConsistencyState | null;
}

function variantKey(combination: Record<string, string>): string {
  return Object.keys(combination)
    .sort()
    .map((key) => `${key}=${combination[key]}`)
    .join("&");
}

function librarySource(document: Document): LibraryRelease | null {
  const library = document.library;
  if (!library || library.releases.length === 0) return null;
  if (library.pin) {
    return library.releases.find((release) => release.version === library.pin) ?? null;
  }
  return library.releases[library.releases.length - 1] ?? null;
}

/**
 * Compare a published library release with repository component contracts (DS15).
 * `null` means the repository cannot be read: the report is unverified and the
 * previous mapping is returned unchanged.
 */
export function compareLibraryToCode(
  document: Document,
  codeContracts: readonly CodeComponentContract[] | null
): { ok: true; value: CodeConsistencyReport } | { ok: false; error: string } {
  const previous = document.library?.code_consistency?.last_mapping ?? null;
  if (codeContracts === null) {
    return {
      ok: true,
      value: {
        verified: false,
        status: "unverified",
        message: "not verified",
        mapping: previous,
        kept_previous_mapping: true,
      },
    };
  }
  const release = librarySource(document);
  if (!release) {
    return { ok: false, error: "publish a library release before checking code consistency" };
  }
  const components: CodeConsistencyComponent[] = [];
  for (const contract of codeContracts) {
    const component = release.components.find((entry) => entry.id.value === contract.component_id);
    if (!component) continue;
    const codeKeys = new Set(contract.variants.map((combination) => variantKey(combination)));
    const missing = (component.variants ?? []).filter(
      (variant) => !codeKeys.has(variantKey(variant.combination))
    );
    const missingKeys = new Set(missing.map((variant) => variantKey(variant.combination)));
    const threatened: string[] = [];
    for (const page of document.manifest.pages) {
      for (const node of page.nodes) {
        if (node.kind !== "instance" || node.component_ref?.value !== component.id.value) continue;
        if (missingKeys.has(variantKey(node.variant ?? {}))) threatened.push(node.id.value);
      }
    }
    threatened.sort();
    components.push({
      component_id: component.id.value,
      missing_in_code: missing.map((variant) => ({ ...variant.combination })),
      threatened_instance_ids: threatened,
    });
  }
  const mapping: CodeConsistencyMapping = {
    library_version: release.version,
    library_hash: release.content_hash,
    components,
  };
  return {
    ok: true,
    value: {
      verified: true,
      status: "verified",
      message: null,
      mapping,
      kept_previous_mapping: false,
    },
  };
}

const LIBRARY_VERSION_PATTERN = /^[A-Za-z0-9][A-Za-z0-9._-]{0,31}$/;

export function validateLibraryVersion(version: string): string | null {
  if (!LIBRARY_VERSION_PATTERN.test(version)) {
    return "Library version must match ^[A-Za-z0-9][A-Za-z0-9._-]{0,31}$";
  }
  return null;
}

export function componentContentHash(component: Component): string {
  return sha256HexSync(canonicalJson(component));
}

/** A release without sets hashes as releases did before there were any. */
export function libraryContentHash(components: readonly Component[], sets: readonly ComponentSet[] = []): string {
  return sha256HexSync(canonicalJson(sets.length > 0 ? { components, component_sets: sets } : components));
}

export function createLibraryRelease(
  version: string,
  components: readonly Component[],
  previous: LibraryRelease | null,
  sets: readonly ComponentSet[] = [],
  animatedPictures: readonly string[] = []
): LibraryRelease {
  const snapshot = components.map((component) => structuredClone(component));
  const records: LibraryReleaseComponentRecord[] = snapshot.map((component) => ({
    id: component.id.value,
    name: component.name,
    contract_hash: componentContractHash(component),
    content_hash: componentContentHash(component),
  }));
  const recorded = sets.map((set) => structuredClone(set));
  const contentHash = libraryContentHash(snapshot, recorded);
  const previousRecords = new Map((previous?.manifest.components ?? []).map((record) => [record.id, record]));
  const nextIds = new Set(records.map((record) => record.id));
  const contractChanges: LibraryContractChange[] = [];
  if (previous) {
    for (const record of records) {
      const prior = previousRecords.get(record.id);
      if (!prior) {
        contractChanges.push({
          component_id: record.id,
          change: "added",
          previous_contract_hash: null,
          contract_hash: record.contract_hash,
        });
      } else if (prior.contract_hash !== record.contract_hash) {
        contractChanges.push({
          component_id: record.id,
          change: "changed",
          previous_contract_hash: prior.contract_hash,
          contract_hash: record.contract_hash,
        });
      }
    }
    for (const prior of previous.manifest.components) {
      if (!nextIds.has(prior.id)) {
        contractChanges.push({
          component_id: prior.id,
          change: "removed",
          previous_contract_hash: prior.contract_hash,
          contract_hash: null,
        });
      }
    }
  }
  const pictures = animatedPictures.length > 0 ? pictureRefs(snapshot) : new Set<string>();
  const carried = [...new Set(animatedPictures.filter((hash) => pictures.has(hash)))].sort();
  return {
    version,
    content_hash: contentHash,
    manifest: {
      version,
      content_hash: contentHash,
      components: records,
      contract_changes: contractChanges,
    },
    components: snapshot,
    ...(recorded.length > 0 ? { component_sets: recorded } : {}),
    ...(carried.length > 0 ? { animated_pictures: carried } : {}),
  };
}

export type LibraryDiffChange = "added" | "removed" | "contract_changed" | "content_changed";

export interface LibraryDiffEntry {
  component_id: string;
  name: string;
  change: LibraryDiffChange;
  from: LibraryReleaseComponentRecord | null;
  to: LibraryReleaseComponentRecord | null;
}

/** Per-component fingerprints of a component list (what a release stores in its manifest). */
export function libraryRecordsOf(components: readonly Component[]): LibraryReleaseComponentRecord[] {
  // A release holds no internal links, so the live library is fingerprinted the same way;
  // otherwise a just-published library would at once look changed.
  return components.map((component) => {
    const stripped = structuredClone(component);
    withoutSiteLinksInComponent(stripped, (target) => !target.startsWith("page:") && !target.startsWith("node:"));
    return {
      id: component.id.value,
      name: component.name,
      contract_hash: componentContractHash(stripped),
      content_hash: componentContentHash(stripped),
    };
  });
}

/**
 * Difference between two library states (published releases or the live library). `contract_changed`
 * means variants/properties/slots changed (instances may be affected); `content_changed` means only the
 * look changed. Stable order: by component id.
 */
export function diffLibraryRecords(
  from: readonly LibraryReleaseComponentRecord[],
  to: readonly LibraryReleaseComponentRecord[]
): LibraryDiffEntry[] {
  const before = new Map(from.map((record) => [record.id, record]));
  const after = new Map(to.map((record) => [record.id, record]));
  const ids = [...new Set([...before.keys(), ...after.keys()])].sort();
  const out: LibraryDiffEntry[] = [];
  for (const id of ids) {
    const a = before.get(id) ?? null;
    const b = after.get(id) ?? null;
    if (!a && b) out.push({ component_id: id, name: b.name, change: "added", from: null, to: b });
    else if (a && !b) out.push({ component_id: id, name: a.name, change: "removed", from: a, to: null });
    else if (a && b) {
      if (a.contract_hash !== b.contract_hash) {
        out.push({ component_id: id, name: b.name, change: "contract_changed", from: a, to: b });
      } else if (a.content_hash !== b.content_hash) {
        out.push({ component_id: id, name: b.name, change: "content_changed", from: a, to: b });
      }
    }
  }
  return out;
}

/**
 * Parse a repository component contract supplied as JSON (DS15). Strict shape check so a malformed file
 * cannot be mistaken for "the code has no variants".
 */
export function parseCodeContracts(
  raw: unknown
): { ok: true; value: CodeComponentContract[] } | { ok: false; errors: string[] } {
  const errors: string[] = [];
  const list = Array.isArray(raw)
    ? raw
    : typeof raw === "object" && raw !== null && Array.isArray((raw as { components?: unknown }).components)
      ? (raw as { components: unknown[] }).components
      : null;
  if (!list) return { ok: false, errors: ["contract must be an array of components or { components: [...] }"] };
  const value: CodeComponentContract[] = [];
  const seen = new Set<string>();
  list.forEach((entry, index) => {
    const at = `components[${index}]`;
    if (typeof entry !== "object" || entry === null) {
      errors.push(`${at} must be an object`);
      return;
    }
    const e = entry as Record<string, unknown>;
    if (typeof e.component_id !== "string" || e.component_id.length === 0) {
      errors.push(`${at}.component_id must be a non-empty string`);
      return;
    }
    if (seen.has(e.component_id)) errors.push(`${at}.component_id '${e.component_id}' is listed twice`);
    seen.add(e.component_id);
    const variants: Array<Record<string, string>> = [];
    if (!Array.isArray(e.variants)) errors.push(`${at}.variants must be an array`);
    else
      e.variants.forEach((variant, vIndex) => {
        const ok =
          typeof variant === "object" &&
          variant !== null &&
          !Array.isArray(variant) &&
          Object.values(variant).every((v) => typeof v === "string");
        if (!ok) errors.push(`${at}.variants[${vIndex}] must map axis names to string values`);
        else variants.push({ ...(variant as Record<string, string>) });
      });
    const properties: Array<{ name: string; type: string }> = [];
    if (e.properties !== undefined && !Array.isArray(e.properties)) errors.push(`${at}.properties must be an array`);
    else
      (e.properties as unknown[] | undefined)?.forEach((prop, pIndex) => {
        const p = prop as { name?: unknown; type?: unknown } | null;
        if (!p || typeof p.name !== "string" || typeof p.type !== "string") {
          errors.push(`${at}.properties[${pIndex}] needs string name and type`);
        } else properties.push({ name: p.name, type: p.type });
      });
    value.push({ component_id: e.component_id, variants, properties });
  });
  return errors.length > 0 ? { ok: false, errors } : { ok: true, value };
}

export interface PinnedLibrary {
  pinned: boolean;
  version: string | null;
  content_hash: string | null;
  components: Component[];
}

/** Components reproduced for the pinned release. Unpinned projects use the live library. */
export function resolvePinnedLibrary(document: Document): PinnedLibrary {
  const pin = document.library?.pin ?? null;
  if (!pin) {
    return {
      pinned: false,
      version: null,
      content_hash: null,
      components: document.components.map((component) => structuredClone(component)),
    };
  }
  const release = document.library?.releases.find((entry) => entry.version === pin);
  if (!release) {
    return { pinned: false, version: pin, content_hash: null, components: [] };
  }
  return {
    pinned: true,
    version: release.version,
    content_hash: release.content_hash,
    components: release.components.map((component) => structuredClone(component)),
  };
}

function pinnedRelease(document: Document): LibraryRelease | undefined {
  const { pin, releases } = document.library ?? { releases: [] };
  return pin ? releases.find((entry) => entry.version === pin) : undefined;
}

/**
 * The sets a person can choose variants from. Under a pin those are the ones the release recorded, and those made
 * only of components the release does not have.
 */
export function setsInUse(document: Document): ComponentSet[] {
  const release = pinnedRelease(document);
  const live = document.component_sets ?? [];
  if (!release) return live;
  const published = new Set(release.components.map((component) => component.id.value));
  return [...(release.component_sets ?? []), ...live.filter((set) => !set.members.some((member) => published.has(member.component_id.value)))];
}

/** The components that instances show: see {@link documentInUse}. */
export function componentsInUse(document: Document): Component[] {
  const release = pinnedRelease(document);
  if (!release) return document.components;
  const published = new Map(release.components.map((component) => [component.id.value, component]));
  const current = new Set(document.components.map((component) => component.id.value));
  return [
    ...document.components.map((component) => published.get(component.id.value) ?? component),
    ...release.components.filter((component) => !current.has(component.id.value)),
  ];
}

/**
 * The sets that say which values of an instance wait for another variant. Under a pin those also hold the sets as they
 * are now: an instance may keep a value of a variant that is newer than the release.
 */
export function setsForValues(document: Document): ComponentSet[] {
  const stored = storedOf.get(document) ?? document;
  const used = setsInUse(stored);
  if (!pinnedRelease(stored)) return used;
  return [...used, ...(stored.component_sets ?? []).filter((set) => !used.includes(set))];
}

/**
 * The sets in which an instance of this component changes variant: those in use. A variant that no set in use names,
 * but that the release or its set does not know yet, or that the set got after the release, belongs to its set as it
 * is now, so the instance can go back. A set made after the release, of components it has, is still not offered.
 */
export function setsForInstance(document: Document, componentId: string): ComponentSet[] {
  const used = setsInUse(document);
  const release = pinnedRelease(document);
  if (!release || setOfComponent(used, componentId)) return used;
  const live = setOfComponent(document.component_sets, componentId)?.set;
  if (!live) return used;
  const grown = release.component_sets?.some((set) => set.id.value === live.id.value);
  return grown || !release.components.some((component) => component.id.value === componentId) ? [live, ...used] : used;
}

const inUse = new WeakMap<Document, Document>();
/** The document that {@link documentInUse} made another one from. */
const storedOf = new WeakMap<Document, Document>();
/** By stored library: the one without the pin, and the components in use by the current ones. */
const unpinned = new WeakMap<DocumentLibrary, { library: DocumentLibrary; lists: WeakMap<readonly Component[], Component[]> }>();

/**
 * The document as it is drawn, exported and played (DS11). Under a pin, instances show the components of the pinned
 * release; a component that the release does not have yet shows as it is now. The stored document keeps the current
 * components, and this one carries no pin, so asking again changes nothing. Without a pin it is the same object.
 * Parts that did not change stay the same objects, so an edit elsewhere is still a small change for the engine.
 * The answer is remembered: only for a document that is not changed in place, so not inside a command.
 */
export function documentInUse(document: Document): Document {
  const stored = document.library;
  if (!stored || !pinnedRelease(document)) return document;
  const known = inUse.get(document);
  if (known) return known;
  let shared = unpinned.get(stored);
  if (!shared) {
    const { pin: _pin, ...library } = stored;
    unpinned.set(stored, (shared = { library, lists: new WeakMap() }));
  }
  let components = shared.lists.get(document.components);
  if (!components) shared.lists.set(document.components, (components = componentsInUse(document)));
  const next: Document = { ...document, library: shared.library, components };
  const sets = setsInUse(document);
  if (sets.length > 0) next.component_sets = sets;
  else delete next.component_sets;
  inUse.set(document, next);
  storedOf.set(next, document);
  return next;
}

export interface MigrationFieldMapEntry {
  from: string;
  /** Null drops the old field on purpose. */
  to: string | null;
}

export interface MigrationConflict {
  instance_id: string;
  field: string;
  from_value: unknown;
  reason: string;
  /** Machine-readable kind of the refusal, for a readable sentence in the interface. */
  code?: string;
  /** Names the sentence is written from: axis, value, field, target component name. */
  params?: Record<string, string>;
  /** The reason in parts, for a conflict about what the instance holds in its slots. */
  slot_problem?: SlotProblem;
}

export interface InstanceMigrationItem {
  instance_id: string;
  from_component_id: string;
  preserved_overrides: Record<string, unknown>;
  result_overrides: Record<string, unknown>;
  result_variant: Record<string, string>;
  conflicts: MigrationConflict[];
  /** Between variants of one set the migration is a switch: these values wait for another variant. */
  resting?: string[];
}

export interface InstanceMigrationPlan {
  dry_run: true;
  target_component_id: string;
  field_map: MigrationFieldMapEntry[];
  blocked: boolean;
  instances: InstanceMigrationItem[];
}

function findInstanceNode(document: Document, id: string): Node | undefined {
  for (const page of document.manifest.pages) {
    const node = page.nodes.find((entry) => entry.id.value === id);
    if (node) return node;
  }
  return undefined;
}

export function mapOverrides(
  overrides: Record<string, unknown>,
  fieldMap: readonly MigrationFieldMapEntry[]
): Record<string, unknown> {
  const byFrom = new Map(fieldMap.map((entry) => [entry.from, entry]));
  const next: Record<string, unknown> = {};
  for (const [key, value] of Object.entries(overrides)) {
    const entry = byFrom.get(key);
    if (!entry) {
      next[key] = value;
      continue;
    }
    if (entry.to !== null) next[entry.to] = value;
  }
  return next;
}

/** The set in which the instance's component and the target are both variants: moving between them is a switch. */
export function sharedSet(document: Document, componentId: string, targetId: string): ComponentSet | null {
  const place = setOfComponent(setsForInstance(document, componentId), componentId);
  return place && place.set.members.some((member) => member.component_id.value === targetId) ? place.set : null;
}

/** A migration between two variants of a set, planned by the rules of a switch. */
function switchItem(document: Document, node: Node, draft: Node, set: ComponentSet, targetId: string): InstanceMigrationItem {
  const components = componentsInUse(document);
  const from = components.find((component) => component.id.value === node.component_ref!.value)!;
  const to = components.find((component) => component.id.value === targetId)!;
  const switched = variantSwitch({ ...document, components }, draft, set, to);
  const overrides = switched.ok ? switched.value.overrides : draft.overrides;
  return {
    instance_id: node.id.value,
    from_component_id: from.id.value,
    preserved_overrides: overrides,
    result_overrides: overrides,
    result_variant: carriedChoices(from, to, node.variant ?? {}),
    conflicts: switched.ok ? [] : [{ instance_id: node.id.value, field: "slot", from_value: null, reason: switched.error, ...(switched.code ? { code: switched.code } : {}), ...(switched.params ? { params: switched.params } : {}), ...(switched.problem ? { slot_problem: switched.problem } : {}) }],
    resting: switched.ok ? switched.value.resting : [],
  };
}

/**
 * Dry-run instance migration (DS13). Does not write. An unresolved field-map
 * miss or incompatible override marks the whole plan blocked.
 */
export function planInstanceMigration(
  document: Document,
  input: {
    instance_ids: readonly Id[];
    target_component_id: Id;
    field_map: readonly MigrationFieldMapEntry[];
  }
): { ok: true; value: InstanceMigrationPlan } | { ok: false; error: string } {
  const seenFrom = new Set<string>();
  for (const entry of input.field_map) {
    if (entry.from.trim().length === 0) return { ok: false, error: "field map `from` must be non-empty" };
    if (seenFrom.has(entry.from)) return { ok: false, error: `field map duplicates '${entry.from}'` };
    seenFrom.add(entry.from);
  }
  if (input.instance_ids.length === 0) return { ok: false, error: "migration requires at least one instance" };
  const seenInstances = new Set<string>();
  for (const id of input.instance_ids) {
    if (seenInstances.has(id.value)) return { ok: false, error: `duplicate instance ${id.value}` };
    seenInstances.add(id.value);
  }
  if (!document.components.some((component) => component.id.value === input.target_component_id.value)) {
    return { ok: false, error: `target component ${input.target_component_id.value} not found` };
  }
  const instances: InstanceMigrationItem[] = [];
  for (const id of input.instance_ids) {
    const node = findInstanceNode(document, id.value);
    if (!node) return { ok: false, error: `instance ${id.value} not found` };
    if (node.kind !== "instance" || !node.component_ref) {
      return { ok: false, error: `node ${id.value} is not a component instance` };
    }
    const draft = structuredClone(node);
    draft.overrides = mapOverrides(node.overrides, input.field_map);
    const set = sharedSet(document, node.component_ref.value, input.target_component_id.value);
    if (set) {
      instances.push(switchItem(document, node, draft, set, input.target_component_id.value));
      continue;
    }
    const planned = planInstanceSwap(document, draft, input.target_component_id);
    if (!planned.ok) return { ok: false, error: planned.error };
    instances.push({
      instance_id: id.value,
      from_component_id: node.component_ref.value,
      preserved_overrides: planned.value.preserved.overrides,
      result_overrides: planned.value.result_overrides,
      result_variant: planned.value.result_variant,
      conflicts: planned.value.mismatches.map((mismatch) => ({
        instance_id: id.value,
        field: mismatch.field,
        from_value: mismatch.from_value,
        reason: mismatch.reason,
        ...(mismatch.code ? { code: mismatch.code } : {}),
        ...(mismatch.params ? { params: mismatch.params } : {}),
      })),
    });
  }
  return {
    ok: true,
    value: {
      dry_run: true,
      target_component_id: input.target_component_id.value,
      field_map: input.field_map.map((entry) => ({ ...entry })),
      blocked: instances.some((item) => item.conflicts.length > 0),
      instances,
    },
  };
}

function majorityContractHash(members: Array<{ contract_hash: string }>): string {
  const counts = new Map<string, number>();
  for (const member of members) {
    counts.set(member.contract_hash, (counts.get(member.contract_hash) ?? 0) + 1);
  }
  let best = members[0]!.contract_hash;
  let bestCount = -1;
  for (const [hash, count] of [...counts.entries()].sort((a, b) => a[0].localeCompare(b[0]))) {
    if (count > bestCount) {
      best = hash;
      bestCount = count;
    }
  }
  return best;
}
