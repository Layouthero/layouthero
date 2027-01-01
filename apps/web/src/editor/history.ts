import { canonicalJson, type Document, type DocumentHistorySnapshot, type Node, type Operation } from "@layouthero/core";
import { getLocaleSnapshot, localeTag, pluralLayers, translateNow, type MessageKey } from "../i18n/index.ts";
import { layerWord } from "../i18n/shownName.ts";
import { changeText, summarizeChange, type ChangeSummary } from "./changeSummary.ts";
import {
  DEFAULT_MAX_NAMED_POINTS,
  MAX_NAMED_POINT_NAME_LENGTH,
  type NamedPointSnapshot,
} from "../storage/index.ts";

export interface SessionHistoryEntry {
  id: string;
  revision: number;
  kind: "open" | "edit" | "undo" | "redo" | "restore" | "stored";
  label: string;
  /** What the change did and to which layer; absent when it cannot be told. */
  change?: ChangeSummary | null;
  /** When this state was made (ISO, UTC). */
  at?: string;
  name: string | null;
  nodeCount: number;
}

/** The text of an entry: "Moved: Headline", "Undone — Moved: Headline", or the plain label. */
export function historyTitle({ kind, label, change }: Pick<SessionHistoryEntry, "kind" | "label" | "change">): string {
  if (!change) return label;
  return kind === "undo" || kind === "redo" ? `${label} — ${changeText(change)}` : changeText(change);
}

const OPERATION_LABELS: Record<Operation["kind"], MessageKey> = {
  CreatePage: "history.op.CreatePage",
  RenamePage: "history.op.RenamePage",
  SetPageCanvas: "history.op.SetPageCanvas",
  SetSite: "history.op.SetSite",
  SetPageWeb: "history.op.SetPageWeb",
  PutSiteFile: "history.op.PutSiteFile",
  DeleteSiteFile: "history.op.DeleteSiteFile",
  ReorderPage: "history.op.ReorderPage",
  DeletePage: "history.op.DeletePage",
  DuplicatePage: "history.op.DuplicatePage",
  MoveNodeToPage: "history.op.MoveNodeToPage",
  CreateSection: "history.op.CreateSection",
  RenameSection: "history.op.RenameSection",
  DeleteSection: "history.op.DeleteSection",
  SetSectionFrames: "history.op.SetSectionFrames",
  CreateExportArea: "history.op.CreateExportArea",
  UpdateExportArea: "history.op.UpdateExportArea",
  DeleteExportArea: "history.op.DeleteExportArea",
  SetExportPresets: "history.op.SetExportPresets",
  AddGuide: "history.op.AddGuide",
  UpdateGuide: "history.op.UpdateGuide",
  RemoveGuide: "history.op.RemoveGuide",
  SetPrototypeStartFrame: "history.op.SetPrototypeStartFrame",
  CreatePrototypeLink: "history.op.CreatePrototypeLink",
  DeletePrototypeLink: "history.op.DeletePrototypeLink",
  SetQualityReview: "history.op.SetQualityReview",
  ClearQualityReview: "history.op.ClearQualityReview",
  AddProjectFont: "history.op.AddProjectFont",
  RemoveProjectFont: "history.op.RemoveProjectFont",
  SetProjectFontLicense: "history.op.SetProjectFontLicense",
  SetFallbackFonts: "history.op.SetFallbackFonts",
  SetAnimatedPictures: "history.op.SetAnimatedPictures",
  FormatText: "history.op.FormatText",
  FormatList: "history.op.FormatList",
  SwapIcon: "history.op.SwapIcon",
  SetIconStyle: "history.op.SetIconStyle",
  SetTextRuns: "history.op.SetTextRuns",
  CreateNode: "history.op.CreateNode",
  UpdateNode: "history.op.UpdateNode",
  MoveNode: "history.op.MoveNode",
  DeleteNode: "history.op.DeleteNode",
  SetLayout: "history.op.SetLayout",
  SetPlacement: "history.op.SetPlacement",
  SetGridSpan: "history.op.SetGridSpan",
  SetGridCell: "history.op.SetGridCell",
  SetLayoutItem: "history.op.SetLayoutItem",
  DefineBreakpoint: "history.op.DefineBreakpoint",
  UpdateBreakpoint: "history.op.UpdateBreakpoint",
  DeleteBreakpoint: "history.op.DeleteBreakpoint",
  SetWidthOverride: "history.op.SetWidthOverride",
  ClearWidthOverride: "history.op.ClearWidthOverride",
  SetStyle: "history.op.SetStyle",
  CreateToken: "history.op.CreateToken",
  UpdateToken: "history.op.UpdateToken",
  DeleteToken: "history.op.DeleteToken",
  CreateTokenCollection: "history.op.CreateTokenCollection",
  UpdateTokenCollection: "history.op.UpdateTokenCollection",
  DeleteTokenCollection: "history.op.DeleteTokenCollection",
  MoveTokenCollection: "history.op.MoveTokenCollection",
  MoveTokens: "history.op.MoveTokens",
  SetArtworkTheme: "history.op.SetArtworkTheme",
  SetPageModes: "history.op.SetPageModes",
  CreateStyle: "history.op.CreateStyle",
  UpdateStyle: "history.op.UpdateStyle",
  DeleteStyle: "history.op.DeleteStyle",
  MoveStyle: "history.op.MoveStyle",
  SetLanguage: "history.op.SetLanguage",
  BindToken: "history.op.BindToken",
  BindItemToken: "history.op.BindItemToken",
  CreateComponent: "history.op.CreateComponent",
  UpdateComponent: "history.op.UpdateComponent",
  DeleteComponent: "history.op.DeleteComponent",
  CreateComponentSet: "history.op.CreateComponentSet",
  UpdateComponentSet: "history.op.UpdateComponentSet",
  DeleteComponentSet: "history.op.DeleteComponentSet",
  CreateInstance: "history.op.CreateInstance",
  SetOverride: "history.op.SetOverride",
  PushOverrides: "history.op.PushOverrides",
  ResetOverride: "history.op.ResetOverride",
  SetInstanceVariant: "history.op.SetInstanceVariant",
  DetachInstance: "history.op.DetachInstance",
  SwapInstance: "history.op.SwapInstance",
  PublishLibraryRelease: "history.op.PublishLibraryRelease",
  PinLibraryRelease: "history.op.PinLibraryRelease",
  MigrateInstances: "history.op.MigrateInstances",
  RecordCodeConsistency: "history.op.RecordCodeConsistency",
};

export function countNodes(document: Document): number {
  const pages = document.manifest.pages.reduce((sum, page) => sum + page.nodes.length, 0);
  const components = document.components.reduce((sum, component) => sum + component.nodes.length, 0);
  return pages + components;
}

export function labelForOperations(operations: readonly { kind: Operation["kind"] }[]): string {
  const first = operations[0];
  if (!first) return translateNow("history.emptyChange");
  // The document keeps no way to change a link: the old one goes and the new one comes, and the person changed one link.
  if (operations.length === 2 && first.kind === "DeletePrototypeLink" && operations[1]!.kind === "CreatePrototypeLink") return translateNow("history.op.ChangePrototypeLink");
  if (operations.length === 2 && first.kind === "DeleteSiteFile" && operations[1]!.kind === "PutSiteFile") return translateNow("history.op.PutSiteFile");
  const label = translateNow(OPERATION_LABELS[first.kind]);
  return operations.length > 1 ? `${label} (+${operations.length - 1})` : label;
}

/**
 * Build the visible history list from the current document and the durable
 * undo/redo snapshots already loaded into DocumentStore. Stored past/future
 * revisions stay reachable after reopen without copying documents into UI state.
 */
export function openHistory(
  document: Document,
  historySnapshot?: DocumentHistorySnapshot | null,
): SessionHistoryEntry[] {
  const revision = document.manifest.revision;
  const byRevision = new Map<number, SessionHistoryEntry>();
  // An entry holds the state before a change and the ids it touched, so the state after it is the next one.
  const past = historySnapshot?.past ?? [];
  const future = historySnapshot?.future ?? [];
  const states = [...past, { target_revision: revision, document, changed_ids: [] }];
  const change = (index: number) => (index > 0 ? summarizeChange(states[index - 1]!.document, states[index]!.document, states[index - 1]!.changed_ids) : null);
  const addStored = (entries: DocumentHistorySnapshot["past"], changeOf: (index: number) => ChangeSummary | null) => {
    for (const [index, entry] of entries.entries()) {
      const storedRevision = entry.target_revision;
      if (storedRevision === revision || byRevision.has(storedRevision)) continue;
      byRevision.set(storedRevision, {
        id: `rev-${storedRevision}`,
        revision: storedRevision,
        kind: "stored",
        label: translateNow("history.storedRevision"),
        change: changeOf(index),
        at: entry.document.manifest.updated_at,
        name: null,
        nodeCount: countNodes(entry.document),
      });
    }
  };
  addStored(past, change);
  // The last one is the next to redo.
  addStored(future, (index) => summarizeChange(future[index + 1]?.document ?? document, future[index]!.document, future[index]!.changed_ids));
  byRevision.set(revision, {
    id: `rev-${revision}`,
    revision,
    kind: "open",
    label: translateNow("history.openDocument"),
    change: change(states.length - 1),
    at: document.manifest.updated_at,
    name: null,
    nodeCount: countNodes(document),
  });
  return [...byRevision.values()].sort((a, b) => a.revision - b.revision);
}

export function appendHistory(
  log: readonly SessionHistoryEntry[],
  entry: Omit<SessionHistoryEntry, "id">,
): SessionHistoryEntry[] {
  return [...log, { ...entry, id: `rev-${entry.revision}` }];
}

export function nameRevision(
  log: readonly SessionHistoryEntry[],
  revision: number,
  rawName: string,
): { ok: true; log: SessionHistoryEntry[]; name: string } | { ok: false; message: string } {
  const name = rawName.trim();
  if (name.length === 0) return { ok: false, message: translateNow("history.nameEmpty") };
  if (name.length > 80) return { ok: false, message: translateNow("history.nameTooLong80") };
  let index = -1;
  for (let i = log.length - 1; i >= 0; i -= 1) {
    if (log[i]?.revision === revision) {
      index = i;
      break;
    }
  }
  if (index < 0) return { ok: false, message: translateNow("history.noCurrentRevision") };
  const next = log.slice();
  const current = next[index];
  if (!current) return { ok: false, message: translateNow("history.noCurrentRevision") };
  next[index] = { ...current, name };
  return { ok: true, log: next, name };
}

export function upsertNamedPoint(
  points: readonly NamedPointSnapshot[],
  input: {
    name: string;
    document: Document;
    revision: number;
    createdAt: string;
    maxPoints?: number;
  },
):
  | { ok: true; points: NamedPointSnapshot[]; point: NamedPointSnapshot }
  | { ok: false; message: string } {
  const name = input.name.trim();
  if (name.length === 0) return { ok: false, message: translateNow("history.nameEmpty") };
  if (name.length > MAX_NAMED_POINT_NAME_LENGTH) {
    return {
      ok: false,
      message: translateNow("history.nameTooLong", { max: MAX_NAMED_POINT_NAME_LENGTH }),
    };
  }
  if (input.document.manifest.revision !== input.revision) {
    return { ok: false, message: translateNow("history.revisionMismatch") };
  }
  const maxPoints = input.maxPoints ?? DEFAULT_MAX_NAMED_POINTS;
  const existingIndex = points.findIndex((point) => point.revision === input.revision);
  const existing = existingIndex >= 0 ? points[existingIndex] : undefined;
  if (!existing && points.length >= maxPoints) {
    return {
      ok: false,
      message: translateNow("history.pointLimit", { max: maxPoints }),
    };
  }
  const point: NamedPointSnapshot = {
    id: existing?.id ?? `point-${input.revision}`,
    name,
    revision: input.revision,
    document: structuredClone(input.document),
    createdAt: existing?.createdAt ?? input.createdAt,
  };
  const next = points.slice();
  if (existingIndex >= 0) {
    next[existingIndex] = point;
  } else {
    next.push(point);
  }
  next.sort((a, b) => a.revision - b.revision);
  return { ok: true, points: next, point };
}

export type RestorePlan = { ok: true; targetRevision: number } | { ok: false; message: string };

export function planRestore(input: {
  currentRevision: number;
  selected: SessionHistoryEntry | null;
  availableRevisions: readonly number[];
}): RestorePlan {
  if (!input.selected) {
    return { ok: false, message: translateNow("history.pickPoint") };
  }
  if (input.selected.revision === input.currentRevision) {
    return { ok: false, message: translateNow("history.alreadyCurrent") };
  }
  if (!input.availableRevisions.includes(input.selected.revision)) {
    return {
      ok: false,
      message: translateNow("history.pointNotAvailable"),
    };
  }
  return { ok: true, targetRevision: input.selected.revision };
}

export interface RevisionDocumentSnapshot {
  revision: number;
  document: Document;
}

export interface RevisionComparison {
  currentRevision: number;
  selectedRevision: number;
  currentNodeCount: number;
  selectedNodeCount: number;
  onlyCurrent: string[];
  onlySelected: string[];
  changed: string[];
  titleChanged: boolean;
  sameContent: boolean;
  summary: string;
}

interface ComparableItem {
  label: string;
  canonical: string;
}

type ComparableMap = Map<string, ComparableItem>;

function collectNodes(document: Document): ComparableMap {
  const items: ComparableMap = new Map();
  const addNodes = (nodes: readonly Node[]) => {
    for (const node of nodes) {
      if (items.has(node.id.value)) continue;
      items.set(node.id.value, {
        label: layerWord(node.name),
        canonical: canonicalJson(node),
      });
    }
  };
  for (const page of document.manifest.pages) addNodes(page.nodes);
  for (const component of document.components ?? []) addNodes(component.nodes);
  return items;
}

function collectTokens(document: Document): ComparableMap {
  const items: ComparableMap = new Map();
  for (const token of document.tokens ?? []) {
    items.set(token.id.value, {
      label: translateNow("history.cmp.token", { name: token.name || token.id.value }),
      canonical: canonicalJson(token),
    });
  }
  return items;
}

function collectComponents(document: Document): ComparableMap {
  const items: ComparableMap = new Map();
  for (const component of document.components ?? []) {
    items.set(component.id.value, {
      label: translateNow("history.cmp.component", { name: component.name || component.id.value }),
      canonical: canonicalJson(component),
    });
  }
  return items;
}

/** The sets of variants. A set that follows the width by another property after the change says which. */
function collectSets(document: Document): ComparableMap {
  const items: ComparableMap = new Map();
  for (const set of document.component_sets ?? []) {
    items.set(set.id.value, {
      label: translateNow("history.cmp.set", { name: set.name || set.id.value }),
      canonical: canonicalJson(set),
    });
  }
  return items;
}

function nameWidthAxes(current: Document, selected: Document, changed: Set<string>): void {
  const none = translateNow("history.cmp.none");
  for (const set of current.component_sets ?? []) {
    const other = (selected.component_sets ?? []).find((item) => item.id.value === set.id.value);
    if (!other || other.width_axis === set.width_axis) continue;
    const name = set.name || set.id.value;
    const renamed = set.name === other.name ? "" : ` → ${translateNow("history.cmp.set", { name: other.name })}`;
    changed.delete(`${translateNow("history.cmp.set", { name })}${renamed}`);
    changed.add(translateNow("history.cmp.setWidth", { name, from: set.width_axis ?? none, to: other.width_axis ?? none }));
  }
}

function collectSiteFiles(document: Document): ComparableMap {
  const items: ComparableMap = new Map();
  for (const file of document.manifest.site?.files ?? []) {
    items.set(file.path.toLowerCase(), {
      label: translateNow("history.cmp.siteFile", { path: file.path }),
      canonical: canonicalJson(file),
    });
  }
  return items;
}

function collectPages(document: Document): ComparableMap {
  const items: ComparableMap = new Map();
  for (const page of document.manifest.pages) {
    items.set(page.id.value, {
      label: translateNow("history.cmp.page", { name: page.name }),
      canonical: pageSettings(page),
    });
  }
  return items;
}

/** What a page holds besides its layers and sections, which are compared one by one. A field left out and an empty one say the same. */
function pageSettings(page: Document["manifest"]["pages"][number]): string {
  const { nodes: _nodes, ordered_root_ids: _roots, sections: _sections, ...own } = page;
  return canonicalJson(Object.fromEntries(Object.entries(own).filter(([, value]) => value !== undefined && value !== null && !(Array.isArray(value) && value.length === 0))));
}

function collectSections(document: Document): ComparableMap {
  return new Map(
    document.manifest.pages.flatMap((page) =>
      (page.sections ?? []).map((section) => [
        canonicalJson([page.id.value, section.id.value]),
        { label: translateNow("history.cmp.section", { name: section.name }), canonical: canonicalJson(section) },
      ] as const),
    ),
  );
}

/** Whether what both versions hold stands in another order. Something added or removed is told on its own. */
function orderChanged(current: readonly { value: string }[], selected: readonly { value: string }[]): boolean {
  const [now, then] = [new Set(current.map((id) => id.value)), new Set(selected.map((id) => id.value))];
  return canonicalJson(current.filter((id) => then.has(id.value))) !== canonicalJson(selected.filter((id) => now.has(id.value)));
}

/** Every field of a document that is not compared piece by piece. A new field of the format has to be named here. */
const PROJECT_FIELDS = {
  library: "history.cmp.library",
  quality_reviews: "history.cmp.reviews",
  fonts: "history.cmp.fonts",
  token_collections: "history.cmp.collections",
  styles: "history.cmp.styles",
  component_sets: "history.cmp.sets",
  script_fonts: "history.cmp.scriptFonts",
  animated_pictures: "history.cmp.animatedPictures",
  export_presets: "history.cmp.exportPresets",
} satisfies Record<keyof Omit<Document, "manifest" | "tokens" | "components">, MessageKey>;

function compareSettings(current: Document, selected: Document, changed: Set<string>): void {
  const said = (value: unknown): string => canonicalJson(value === undefined || (Array.isArray(value) && value.length === 0) ? null : value);
  for (const field of Object.keys(PROJECT_FIELDS) as (keyof typeof PROJECT_FIELDS)[]) {
    // Sets are named one by one; only their order is told here.
    if (field === "component_sets") {
      if (orderChanged((current[field] ?? []).map((set) => set.id), (selected[field] ?? []).map((set) => set.id))) changed.add(translateNow(PROJECT_FIELDS[field]));
    } else if (said(current[field]) !== said(selected[field])) changed.add(translateNow(PROJECT_FIELDS[field]));
  }
  if (said(current.manifest.breakpoints) !== said(selected.manifest.breakpoints)) changed.add(translateNow("history.cmp.breakpoints"));
  const siteWithoutFiles = (site: Document["manifest"]["site"]) => {
    if (!site) return undefined;
    const { files: _files, ...rest } = site;
    return Object.keys(rest).length > 0 ? rest : undefined;
  };
  if (said(siteWithoutFiles(current.manifest.site)) !== said(siteWithoutFiles(selected.manifest.site))) changed.add(translateNow("history.cmp.site"));
  const [pages, before] = [current.manifest.pages, selected.manifest.pages];
  if (orderChanged(pages.map((page) => page.id), before.map((page) => page.id))) changed.add(translateNow("history.cmp.pageOrder"));
  if (orderChanged((current.tokens ?? []).map((token) => token.id), (selected.tokens ?? []).map((token) => token.id))) changed.add(translateNow("history.cmp.tokenOrder"));
  const beforeById = new Map(before.map((page) => [page.id.value, page]));
  for (const page of pages) {
    const other = beforeById.get(page.id.value);
    if (!other) continue;
    if (orderChanged(page.ordered_root_ids ?? [], other.ordered_root_ids ?? [])) changed.add(translateNow("history.cmp.rootOrder", { name: page.name }));
    if (orderChanged((page.sections ?? []).map((section) => section.id), (other.sections ?? []).map((section) => section.id))) {
      changed.add(translateNow("history.cmp.sectionOrder", { name: page.name }));
    }
  }
}

function diffComparableMaps(
  current: ComparableMap,
  selected: ComparableMap,
  buckets: { onlyCurrent: Set<string>; onlySelected: Set<string>; changed: Set<string> },
): void {
  for (const [id, currentItem] of current) {
    const selectedItem = selected.get(id);
    if (!selectedItem) {
      buckets.onlyCurrent.add(currentItem.label);
    } else if (selectedItem.canonical !== currentItem.canonical) {
      buckets.changed.add(
        currentItem.label === selectedItem.label
          ? currentItem.label
          : `${currentItem.label} → ${selectedItem.label}`,
      );
    }
  }
  for (const [id, selectedItem] of selected) {
    if (!current.has(id)) buckets.onlySelected.add(selectedItem.label);
  }
}

/**
 * Read-only comparison of two concrete document snapshots (current vs stored
 * history revision). It never mutates either document or the history cursor.
 */
export function compareRevisionDocuments(
  current: RevisionDocumentSnapshot,
  selected: RevisionDocumentSnapshot,
): RevisionComparison {
  const onlyCurrent = new Set<string>();
  const onlySelected = new Set<string>();
  const changed = new Set<string>();
  const buckets = { onlyCurrent, onlySelected, changed };
  diffComparableMaps(collectNodes(current.document), collectNodes(selected.document), buckets);
  diffComparableMaps(collectTokens(current.document), collectTokens(selected.document), buckets);
  diffComparableMaps(collectComponents(current.document), collectComponents(selected.document), buckets);
  diffComparableMaps(collectPages(current.document), collectPages(selected.document), buckets);
  diffComparableMaps(collectSections(current.document), collectSections(selected.document), buckets);
  diffComparableMaps(collectSiteFiles(current.document), collectSiteFiles(selected.document), buckets);
  compareSettings(current.document, selected.document, changed);
  diffComparableMaps(collectSets(current.document), collectSets(selected.document), buckets);
  nameWidthAxes(current.document, selected.document, changed);
  const currentTheme = current.document.manifest.artwork_theme ?? "light";
  const selectedTheme = selected.document.manifest.artwork_theme ?? "light";
  if (currentTheme !== selectedTheme) changed.add(translateNow("history.cmp.theme"));
  const titleChanged = current.document.manifest.title !== selected.document.manifest.title;
  const currentNodeCount = countNodes(current.document);
  const selectedNodeCount = countNodes(selected.document);
  const onlyCurrentList = [...onlyCurrent].sort((a, b) => a.localeCompare(b, localeTag(getLocaleSnapshot())));
  const onlySelectedList = [...onlySelected].sort((a, b) => a.localeCompare(b, localeTag(getLocaleSnapshot())));
  const changedList = [...changed].sort((a, b) => a.localeCompare(b, localeTag(getLocaleSnapshot())));
  const sameContent =
    !titleChanged && onlyCurrentList.length === 0 && onlySelectedList.length === 0 && changedList.length === 0;
  const parts = [
    translateNow("history.cmp.header", {
      current: current.revision,
      currentNodes: pluralLayers(currentNodeCount),
      selected: selected.revision,
      selectedNodes: pluralLayers(selectedNodeCount),
    }),
  ];
  if (sameContent) {
    parts.push(translateNow("history.cmp.identical"));
  } else {
    const none = translateNow("history.cmp.none");
    parts.push(translateNow("history.cmp.onlyCurrent", { list: onlyCurrentList.join(", ") || none }));
    parts.push(translateNow("history.cmp.onlySelected", { list: onlySelectedList.join(", ") || none }));
    parts.push(translateNow("history.cmp.changed", { list: changedList.join(", ") || none }));
    if (titleChanged) {
      parts.push(
        translateNow("history.cmp.title", {
          current: current.document.manifest.title,
          selected: selected.document.manifest.title,
        }),
      );
    }
  }
  return {
    currentRevision: current.revision,
    selectedRevision: selected.revision,
    currentNodeCount,
    selectedNodeCount,
    onlyCurrent: onlyCurrentList,
    onlySelected: onlySelectedList,
    changed: changedList,
    titleChanged,
    sameContent,
    summary: parts.join(" "),
  };
}
