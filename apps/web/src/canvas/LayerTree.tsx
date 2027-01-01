import * as React from "react";
import { useSaid } from "../components/saidAt.ts";
import { ChevronsDownUp, ChevronsUpDown, CircleHelp, ListFilter, Plus, Search } from "lucide-react";
import { mainLayerHidden, withHiddenCopies, boundTokenId, documentInUse, type ApplyResult, type CommandResult, type Document, type Page, type PreviewResult } from "@layouthero/core";
import { Button } from "../components/Button.tsx";
import { ContextMenu, type MenuItem } from "../components/Menu.tsx";
import { useStateOf } from "../components/useStateOf.ts";
import { CommandIcon } from "../editor/commandIcons.tsx";
import { defaultShortcutFor, formatShortcut, isMacPlatform } from "../editor/commands.ts";
import { resolveBinding } from "../editor/keymap.ts";
import { useKeymap } from "../preferences.ts";
import { pluralLayers, useI18n, type MessageKey } from "../i18n/index.ts";
import { layerLabel } from "../i18n/shownName.ts";
import { ComponentSourceContext } from "./ComponentSource.tsx";
import { slotFrames, slotOffers } from "./slotSourceCommand.ts";
import { makeSlot } from "./SlotSourceSection.tsx";
import { FullLayerName } from "./FullLayerName.tsx";
import { keepInSight } from "./keepInSight.ts";
import { pictureKind } from "./NodeKindIcon.tsx";
import { LayerRowView, type RowHandlers } from "./LayerRowView.tsx";
import { layerElementMark } from "./layerMark.ts";
import "./canvas.css";
import {
  isReparentContainer,
  keyboardReparentCommand,
  listedFromFront,
  groupSelectionCommand,
  reparentCommand,
  resolveDropTarget,
  stackCommand,
  ungroupSelectionCommand,
  type DropZone,
  type HierarchyResult,
} from "./hierarchyCommand.ts";
import { autoLayoutCommand } from "./autoLayout.ts";
import { duplicateSelectionCommand, type DuplicateMemory } from "./duplicate.ts";
import { countDetachInstances, detachBatch, detachLockedReason, detachTargets, DetachDialog, hasNestedInstance, needsDetachConfirm } from "./detachMenu.tsx";
import { localizeCommandResult } from "../i18n/commandErrors.ts";
import { moveNodeOrderCommand, setFlagCommand, updateNodeCommand } from "./nodeCommand.ts";
import {
  MAX_PAGE_NAME_LENGTH,
  createSectionCommand,
  deleteSectionCommand,
  renameSectionCommand,
  setSectionFramesCommand,
  validateSectionName,
} from "./pageCommand.ts";
import {
  describeSelectionBlock,
  selectionBlock,
  selectionBlockIn,
  type SelectBlock,
  toggleSelection,
  topmostIds,
  type SelectBlockReason,
} from "./selection.ts";
import { byId } from "./byId.ts";
import { flagToggle, leftOutText, splitChangeable, splitHideable, withLeftOut } from "./changeable.ts";
import { shownPage } from "./drawnRange.ts";
import { hiddenInFocus, type Focus } from "./focus.ts";
import { SmartSelectionContext } from "./useSmartSelection.ts";
import { FocusBanner } from "./FocusBanner.tsx";
import { kindsOfLayer, LAYER_KINDS, type LayerKind } from "./layerKinds.ts";
import { moveSelection } from "./smartSelect.ts";
import type { CanvasBatch, SceneBox } from "./types.ts";

export interface LayerTreeProps {
  document: Document;
  pageId: string;
  selection: readonly string[];
  onSelectionChange: (ids: string[]) => void;
  onCommand?: (batch: CanvasBatch) => CommandResult<ApplyResult>;
  onPreview?: (batch: CanvasBatch) => CommandResult<PreviewResult>;
  onStatus?: (message: string) => void;
  /** Engine scene boxes (world space). Used to keep world position when reparenting. */
  sceneNodes?: readonly SceneBox[] | null;
  /** Context menu "Select on canvas": reveal the selected layers on the canvas. Omitted = item hidden. */
  onSelectOnCanvas?: (ids: string[]) => void;
  /** Cut, copy and paste of the editor, for the menu of a row. They work on the selection, which the row is part of. */
  clipboard?: { cut?: () => void; copy?: () => void; paste?: () => void; pasteReplace?: () => void; replaceLabel?: () => string | null };
  /** Puts the layer into the library as a component. */
  onCreateComponent?: (nodeId: string) => void;
  /** Opens the component list to replace the chosen layers with an instance. */
  onReplaceWithComponent?: (nodeIds: string[]) => void;
  /** V5-F14: the rows as one picture, on the clipboard or in the export window. */
  onCopyPng?: (ids: string[]) => void;
  onCopySvg?: (ids: string[]) => void;
  onExportPicture?: (ids: string[]) => void;
  /** V5-F11: the view "Show only selection": the list has its layers only, and says so. */
  focus?: Focus | null;
  changedOutside?: number;
  onShowAll?: () => void;
  /** Opens the window that moves these layers to another page. */
  onMoveToPage?: (ids: string[]) => void;
  /** Outline stroke / flatten, from the same commands as the canvas menu. */
  onOutlineStroke?: (ids: readonly string[]) => void;
  onFlatten?: (ids: readonly string[]) => void;
  outlineReason?: string | null;
  flattenReason?: string | null;
}

interface LayerMenuState {
  anchor: { x: number; y: number };
  rowId: string;
  /** The list of the selection commands stands in place of the menu. */
  select?: boolean;
}

interface DropIndicator {
  rowId: string;
  zone: DropZone;
  valid: boolean;
}

interface DragState {
  pointerId: number;
  startX: number;
  startY: number;
  ids: string[];
  active: boolean;
  indicator: DropIndicator | null;
  message: string | null;
}

const DRAG_THRESHOLD_PX = 4;
/** Commands of a row that the registry knows under another name; both have the same sign. */
const SIGN_OF: Readonly<Record<string, string>> = { rename: "rename-project", visibility: "toggle-visible", lock: "toggle-locked", "select-on-canvas": "select", replace: "insert-component" };

export interface Row {
  id: string;
  name: string;
  kind: string;
  /** The kind the icon shows: a drawn path is stored as another kind. */
  picture: string;
  /** The components made from this layer, by name; null when there are none. */
  sourceOf: string | null;
  /** The name of the slot whose frame this layer is, in the component made from it. */
  slot: string | null;
  level: number;
  expandable: boolean;
  locked: boolean;
  hidden: boolean;
  context: boolean;
  /** The name of the token that hides the layer, or null. */
  hiddenBy: string | null;
  /** The modes the layer switches to, as "Collection: Mode", or null. */
  modes: string | null;
  selectable: boolean;
  /** Whether the layer can be changed as on the canvas: neither locked nor hidden, itself or around it. */
  editable: boolean;
  reason: SelectBlockReason | null;
  /** `H1`, `nav`: what the layer is in the code, when it is more than a box or a paragraph. */
  mark: string | null;
  /** The layer's own order number (`layout.order.1`), or null when it has none. */
  stackOrder: number | null;
  /** 1-based position among the row's visible siblings. */
  siblingPos: number;
  siblingCount: number;
}

/** Rows above this count are windowed. Smaller trees stay fully mounted for existing keyboard tests. */
const LAYER_VIRTUALIZE_MIN_ROWS = 41;
const LAYER_WINDOW_ROWS = 24;
/** Rows drawn beyond the visible part of a tall panel, so that a scroll meets drawn rows. */
const LAYER_WINDOW_SPARE_ROWS = 8;
/** Until two rows are on screen to measure. */
const LAYER_ROW_ESTIMATE_PX = 32;

function isDescendantOf(
  nodes: ReadonlyArray<{ id: { value: string }; parent_id: { value: string } | null }>,
  ancestorId: string,
  nodeId: string,
): boolean {
  const byId = new Map(nodes.map((node) => [node.id.value, node]));
  const seen = new Set<string>();
  let current = byId.get(nodeId);
  while (current?.parent_id) {
    if (seen.has(current.id.value)) return false;
    seen.add(current.id.value);
    if (current.parent_id.value === ancestorId) return true;
    current = byId.get(current.parent_id.value);
  }
  return false;
}

interface BlockEntry {
  node: Document["manifest"]["pages"][number]["nodes"][number] | undefined;
  parentNode: Document["manifest"]["pages"][number]["nodes"][number] | undefined;
  block: SelectBlock;
  /** The verdict came from the previous pass: node, parent object and parent verdict all unchanged. */
  reused: boolean;
}

/** "Density: Roomy, Brand: Night" for the modes a layer names itself. */
function modeNames(collections: Document["token_collections"], own: Record<string, string> | null | undefined): string | null {
  if (!own || !collections) return null;
  const named = collections.flatMap((collection) => {
    const mode = collection.modes?.find((entry) => entry.id === own[collection.id.value]);
    return mode ? [`${collection.name}: ${mode.name}`] : [];
  });
  return named.length > 0 ? named.join(", ") : null;
}

function sameRow(a: Row, b: Row): boolean {
  return (
    a.id === b.id &&
    a.name === b.name &&
    a.kind === b.kind &&
    a.picture === b.picture &&
    a.sourceOf === b.sourceOf &&
    a.slot === b.slot &&
    a.mark === b.mark &&
    a.level === b.level &&
    a.expandable === b.expandable &&
    a.locked === b.locked &&
    a.hidden === b.hidden &&
    a.hiddenBy === b.hiddenBy &&
    a.modes === b.modes &&
    a.stackOrder === b.stackOrder &&
    a.context === b.context &&
    a.selectable === b.selectable &&
    a.editable === b.editable &&
    a.reason === b.reason &&
    a.siblingPos === b.siblingPos &&
    a.siblingCount === b.siblingCount
  );
}

/** The drop zone on the screen as a zone in the order of the document, which most lists show from its end. */
function zoneInOrder(page: Page, targetId: string, zone: DropZone): DropZone {
  if (zone === "inside") return zone;
  const target = page.nodes.find((node) => node.id.value === targetId);
  if (!listedFromFront(page.nodes.find((node) => node.id.value === target?.parent_id?.value))) return zone;
  return zone === "before" ? "after" : "before";
}

function normalizeLayerName(value: string): string {
  return value
    .normalize("NFKD")
    .replace(/[\u0300-\u036f]/g, "")
    .toLowerCase();
}

const NO_KINDS: ReadonlySet<LayerKind> = new Set();

export const LayerTree: React.FC<LayerTreeProps> = ({
  document,
  pageId,
  selection,
  onSelectionChange,
  onCommand,
  onPreview,
  onStatus,
  sceneNodes = null,
  onSelectOnCanvas,
  clipboard,
  onCreateComponent,
  onReplaceWithComponent,
  onCopyPng,
  onCopySvg,
  onExportPicture,
  focus,
  changedOutside,
  onShowAll,
  onMoveToPage,
  onOutlineStroke,
  onFlatten,
  outlineReason,
  flattenReason,
}) => {
  const { t, dir, locale } = useI18n();
  const componentSource = React.useContext(ComponentSourceContext);
  const sources = componentSource?.sources;
  const slots = React.useMemo(
    () => (componentSource ? slotFrames(componentSource.document, pageId, componentSource.sources) : undefined),
    [componentSource, pageId],
  );
  const page = document.manifest.pages.find((item) => item.id.value === pageId) ?? null;
  // The list says what the canvas shows: where a screen's width range hides or locks out a layer, so does its row.
  const rangeScene = document.manifest.breakpoints?.length && page?.nodes.some((node) => node.width_overrides?.length) ? sceneNodes : null;
  const asShown = React.useMemo(() => (page ? shownPage(document, page, rangeScene) : null), [document, page, rangeScene]);
  const baseId = React.useId();
  const filterInputRef = React.useRef<HTMLInputElement>(null);
  const treeRef = React.useRef<HTMLDivElement>(null);
  const [expanded, setExpanded] = React.useState<Record<string, boolean>>({});
  const [query, setQuery] = useStateOf(pageId, "");
  const [activeId, setActiveId] = React.useState<string | null>(null);
  const [status, setStatus] = useSaid("", "", document.manifest.revision);
  /** A plain selection is announced, but the highlighted row already shows it. */
  const [statusSeen, setStatusSeen] = React.useState(true);
  const sectionHintId = React.useId();
  const [renamingSectionId, setRenamingSectionId] = React.useState<string | null>(null);
  const [sectionDraftName, setSectionDraftName] = React.useState("");
  const sectionRenameInputRef = React.useRef<HTMLInputElement>(null);
  const sectionsRef = React.useRef<HTMLElement>(null);
  const [dropIndicator, setDropIndicator] = React.useState<DropIndicator | null>(null);
  const [dragIds, setDragIds] = React.useState<string[]>([]);
  const [dropHint, setDropHint] = React.useState("");
  const dragRef = React.useRef<DragState | null>(null);
  const dragCleanupRef = React.useRef<(() => void) | null>(null);
  const suppressClickRef = React.useRef(false);
  const keymapPref = useKeymap();
  const shortcutHint = (id: string): string | null =>
    formatShortcut(resolveBinding(id, defaultShortcutFor(id), keymapPref));
  /** Range anchor for Shift+click / Shift+Arrow (the last plainly selected or toggled row). */
  const anchorRef = React.useRef<string | null>(null);
  const duplicateMemoryRef = React.useRef<DuplicateMemory | null>(null);
  const [menu, setMenu] = React.useState<LayerMenuState | null>(null);
  const [detachAsk, setDetachAsk] = React.useState<{ deep: boolean; count: number; ids: string[] } | null>(null);
  const [renamingId, setRenamingId] = React.useState<string | null>(null);
  const [renameDraft, setRenameDraft] = React.useState("");
  const renameInputRef = React.useRef<HTMLInputElement>(null);
  const renameDoneRef = React.useRef(false);
  const latestRef = React.useRef({ document, pageId, selection, sceneNodes, onCommand, onPreview });
  latestRef.current = { document, pageId, selection, sceneNodes, onCommand, onPreview };

  React.useEffect(() => {
    setStatus("");
    setActiveId(null);
    setRenamingSectionId(null);
    setSectionDraftName("");
    setMenu(null);
    setRenamingId(null);
    anchorRef.current = null;
  }, [pageId]);

  React.useEffect(() => {
    if (!renamingId) return;
    renameInputRef.current?.focus();
    renameInputRef.current?.select();
  }, [renamingId]);

  React.useEffect(() => {
    if (!renamingSectionId) return;
    sectionRenameInputRef.current?.focus();
    sectionRenameInputRef.current?.select();
  }, [renamingSectionId]);

  React.useEffect(() => {
    if (!page) return;
    setExpanded((prev) => {
      const next = { ...prev };
      for (const node of page.nodes) {
        if (node.children.length > 0 && next[node.id.value] === undefined) {
          next[node.id.value] = true;
        }
      }
      return next;
    });
  }, [page]);

  const smart = React.useContext(SmartSelectionContext);
  // The list of kinds lies over the layers: a press anywhere else closes it.
  const kindsRef = React.useRef<HTMLDetailsElement>(null);
  React.useEffect(() => {
    const close = (event: PointerEvent) => {
      const list = kindsRef.current;
      if (list?.open && !list.contains(event.target as globalThis.Node)) list.open = false;
    };
    window.document.addEventListener("pointerdown", close, true);
    return () => window.document.removeEventListener("pointerdown", close, true);
  }, []);
  // V5-F11: the kinds the list is narrowed to, and what "Show only selection" leaves out of it.
  const [kinds, setKinds] = useStateOf<ReadonlySet<LayerKind>>(pageId, NO_KINDS);
  const focused = focus && page && focus.pageId === pageId ? focus : null;
  const hidden = React.useMemo(() => (focused && page ? hiddenInFocus(page, focused) : null), [focused, page]);
  const filterText = query.trim();
  const filterActive = filterText.length > 0 || kinds.size > 0;

  // K07: rows that did not change keep their object, so a commit that only moves geometry hands
  // every memoised row the very props it had.
  const previousRowsRef = React.useRef<Map<string, Row>>(new Map());
  // K07 stage 3: whether a row can be selected depends on the node and on every ancestor (hidden,
  // locked). A snapshot keeps an untouched node as the same object, so a verdict is reused when the
  // node, its parent object and the parent's own verdict are all unchanged.
  const previousBlocksRef = React.useRef<Map<string, BlockEntry>>(new Map());
  // As instances show them: a pinned library draws its published ones.
  const components = documentInUse(document).components;
  const rows = React.useMemo<Row[]>(() => {
    if (!page || !asShown) return [];
    const byId = new Map(asShown.nodes.map((node) => [node.id.value, node]));
    const previousBlocks = previousBlocksRef.current;
    const blocks = new Map<string, BlockEntry>();
    const blockOf = (id: string): BlockEntry => {
      const done = blocks.get(id);
      if (done) return done;
      const node = byId.get(id);
      if (!node) return { node: undefined, parentNode: undefined, block: selectionBlockIn(byId, id), reused: false };
      const parentId = node.parent_id?.value;
      const parentNode = parentId === undefined ? undefined : byId.get(parentId);
      // The parent chain is resolved first so a cycle or a missing ancestor falls back to the full check.
      blocks.set(id, { node, parentNode, block: { ok: false, reason: "missing" }, reused: false });
      const parent = parentId !== undefined && parentNode ? blockOf(parentId) : null;
      const before = previousBlocks.get(id);
      const reuse =
        before !== undefined &&
        before.node === node &&
        before.parentNode === parentNode &&
        (parent === null || parent.reused);
      const block = reuse ? before.block : selectionBlockIn(byId, id);
      const entry: BlockEntry = { node, parentNode, block, reused: reuse };
      blocks.set(id, entry);
      return entry;
    };
    let included: Set<string> | null = null;
    let matched: Set<string> | null = null;
    if (filterActive) {
      const needle = normalizeLayerName(filterText);
      included = new Set<string>();
      matched = new Set<string>();
      for (const node of asShown.nodes) {
        if (hidden?.has(node.id.value)) continue;
        if (!normalizeLayerName(node.name).includes(needle)) continue;
        if (kinds.size > 0 && !kindsOfLayer(node, sources?.has(node.id.value) ?? false).some((kind) => kinds.has(kind))) continue;
        matched.add(node.id.value);
        const seen = new Set<string>();
        let current: typeof node | undefined = node;
        while (current && !seen.has(current.id.value)) {
          seen.add(current.id.value);
          included.add(current.id.value);
          current = current.parent_id ? byId.get(current.parent_id.value) : undefined;
        }
      }
    }

    const list: Row[] = [];
    const walk = (id: string, level: number, siblingPos: number, siblingCount: number) => {
      if (hidden?.has(id) || (included && !included.has(id))) return;
      const node = byId.get(id);
      if (!node) return;
      const children = listedFromFront(node) ? [...node.children].reverse() : node.children;
      const includableChildren = included || hidden ? children.filter((child) => !hidden?.has(child.value) && (!included || included.has(child.value))) : children;
      const block = blockOf(id).block;
      const sourceOf = sources?.get(id)?.map((component) => component.name).join(", ") ?? null;
      list.push({
        id,
        name: node.name,
        kind: node.kind,
        picture: sourceOf ? "component" : pictureKind(node),
        sourceOf,
        slot: slots?.get(id) ?? null,
        mark: layerElementMark(node, components),
        level,
        expandable: includableChildren.length > 0,
        locked: node.locked,
        hidden: !node.visible || mainLayerHidden(document, node),
        hiddenBy: node.visible ? null : (document.tokens.find((token) => token.id.value === boundTokenId(node, "visible")?.value)?.name ?? null),
        modes: modeNames(document.token_collections, node.modes),
        stackOrder: node.stack_order ?? null,
        context: Boolean(matched && !matched.has(id)),
        // A hidden layer is selected, named and shown from its row; only a lock closes the row.
        selectable: block.ok || selectionBlockIn(byId, id, true).ok,
        editable: block.ok,
        reason: block.ok ? null : block.reason,
        siblingPos,
        siblingCount,
      });
      if (
        includableChildren.length > 0 &&
        (filterActive || expanded[id] !== false)
      ) {
        includableChildren.forEach((child, index) =>
          walk(child.value, level + 1, index + 1, includableChildren.length),
        );
      }
    };
    const roots = [...page.ordered_root_ids].reverse().filter((root) => !hidden?.has(root.value));
    roots.forEach((root, index) => walk(root.value, 1, index + 1, roots.length));
    const previous = previousRowsRef.current;
    const kept = new Map<string, Row>();
    const stable = list.map((row) => {
      const before = previous.get(row.id);
      const reuse = before !== undefined && sameRow(before, row);
      kept.set(row.id, reuse ? before : row);
      return reuse ? before : row;
    });
    previousRowsRef.current = kept;
    previousBlocksRef.current = blocks;
    return stable;
  }, [page, asShown, expanded, filterActive, filterText, kinds, hidden, sources, slots, components, document.token_collections]);

  const foundActiveIndex = activeId ? rows.findIndex((row) => row.id === activeId) : -1;
  const activeIndex = foundActiveIndex >= 0 ? foundActiveIndex : 0;
  const virtualized = rows.length >= LAYER_VIRTUALIZE_MIN_ROWS;
  /** The rows the user scrolled to. Holds while the same row stays active; a key press goes back to the active row. */
  const [scrolled, setScrolled] = React.useState<{ activeIndex: number; center: number } | null>(null);
  const [rowPx, setRowPx] = React.useState(LAYER_ROW_ESTIMATE_PX);
  const [windowRows, setWindowRows] = React.useState(LAYER_WINDOW_ROWS);
  const revealActive = React.useRef(false);

  let windowStart = 0;
  let windowEnd = rows.length;
  if (virtualized) {
    const center = scrolled?.activeIndex === activeIndex ? scrolled.center : activeIndex;
    windowStart = Math.max(0, center - Math.floor(windowRows / 2));
    windowEnd = Math.min(rows.length, windowStart + windowRows);
    windowStart = Math.max(0, windowEnd - windowRows);
  }
  /** The boxes the tree scrolls in, looked for when the tree starts to draw only a part of its rows and when one changes size. */
  const scrollersRef = React.useRef<HTMLElement[]>([]);
  /** The first and the last row (as fractions) that the user sees; null when nothing of the tree shows. */
  const seenRows = React.useCallback((): [number, number] | null => {
    const box = treeRef.current?.getBoundingClientRect();
    if (!box) return null;
    let top = Math.max(0, box.top);
    let bottom = Math.min(window.innerHeight, box.bottom);
    for (const scroller of scrollersRef.current) {
      const view = scroller.getBoundingClientRect();
      top = Math.max(top, view.top);
      bottom = Math.min(bottom, view.bottom);
    }
    return bottom <= top ? null : [(top - box.top) / rowPx, (bottom - box.top) / rowPx];
  }, [rowPx]);

  React.useEffect(() => {
    if (!virtualized) return undefined;
    const onScroll = (event: Event) => {
      if (!(event.target instanceof window.Node) || !event.target.contains(treeRef.current)) return;
      const seen = seenRows();
      if (!seen) return;
      const center = Math.floor((seen[0] + seen[1]) / 2);
      setScrolled((current) =>
        current && current.activeIndex === activeIndex && Math.abs(current.center - center) < 2
          ? current
          : { activeIndex, center },
      );
    };
    window.document.addEventListener("scroll", onScroll, { capture: true, passive: true });
    return () => window.document.removeEventListener("scroll", onScroll, { capture: true });
  }, [activeIndex, seenRows, virtualized]);

  // Row height and visible height come from the page itself, and only when a size changes: a commit measures nothing.
  React.useLayoutEffect(() => {
    const tree = treeRef.current;
    if (!tree || !virtualized) return undefined;
    // Which box scrolls changes while the tree stands (an open page outline makes the list scroll on its own), so
    // every box around it is watched. The nearest that can scroll may be as tall as its rows and sit in the one that
    // does scroll: the shortest counts.
    const around: HTMLElement[] = [];
    for (let box: HTMLElement | null = tree.parentElement; box; box = box.parentElement) around.push(box);
    const measure = () => {
      const scrollers = around.filter((box) => /auto|scroll/.test(window.getComputedStyle(box).overflowY));
      scrollersRef.current = scrollers;
      const [first, second] = tree.querySelectorAll('[role="treeitem"]');
      const pitch = first && second ? second.getBoundingClientRect().top - first.getBoundingClientRect().top : 0;
      if (pitch <= 0) return;
      const visible = Math.ceil(Math.min(window.innerHeight, ...scrollers.map((box) => box.clientHeight)) / pitch);
      setRowPx((current) => (Math.abs(pitch - current) > 0.5 ? pitch : current));
      setWindowRows(Math.max(LAYER_WINDOW_ROWS, visible + LAYER_WINDOW_SPARE_ROWS));
    };
    measure();
    if (typeof ResizeObserver === "undefined") return undefined;
    const observer = new ResizeObserver(measure);
    observer.observe(tree);
    for (const box of around) observer.observe(box);
    return () => observer.disconnect();
  }, [virtualized]);

  // The tree keeps the focus and names its active row, so the browser does not scroll to that row by itself.
  React.useLayoutEffect(() => {
    const tree = treeRef.current;
    if (!tree || !revealActive.current) return;
    revealActive.current = false;
    const row = window.document.getElementById(tree.getAttribute("aria-activedescendant") ?? "");
    row?.scrollIntoView?.({ block: "nearest" });
  });
  React.useLayoutEffect(() => {
    if (activeId === null) return;
    // A layer picked on the canvas can be thousands of rows away, or one row below the edge of the list.
    keepInSight(window.document.getElementById(treeRef.current?.getAttribute("aria-activedescendant") ?? ""));
  }, [activeId, rowPx]);
  // The rows are drawn around the active one, and it may stand at the edge of what the user sees, or out of it: rows
  // came or went above it, or the page is scrolled elsewhere. No scroll event tells about that.
  React.useLayoutEffect(() => {
    const seen = virtualized ? seenRows() : null;
    if (!seen || (seen[0] >= windowStart && Math.min(seen[1], rows.length) <= windowEnd)) return;
    setScrolled({ activeIndex, center: Math.floor((seen[0] + seen[1]) / 2) });
    // eslint-disable-next-line react-hooks/exhaustive-deps -- only a change of these can leave a part without rows
  }, [activeIndex, rows.length, rowPx, windowRows, virtualized]);

  React.useEffect(() => {
    if (selection.length !== 1) return;
    const selectedId = selection[0]!;
    if (rows.some((row) => row.id === selectedId)) {
      setActiveId(selectedId);
    }
  }, [selection, rows]);

  const report = React.useCallback(
    (message: string, seen = true) => {
      setStatus(message);
      setStatusSeen(seen);
      onStatus?.(message);
    },
    [onStatus],
  );

  const activate = React.useCallback(
    (row: Row) => {
      if (!page) return;
      if (!row.selectable && row.reason) {
        report(describeSelectionBlock(page, row.id, row.reason));
        return;
      }
      if (!row.selectable) return;
      onSelectionChange([row.id]);
      report(t("layers.selected", { name: row.name }), false);
    },
    [onSelectionChange, page, report, t],
  );

  const setRowExpanded = React.useCallback(
    (rowId: string, open: boolean) => {
      setExpanded((prev) => ({ ...prev, [rowId]: open }));
      if (!open && page && activeId && activeId !== rowId && isDescendantOf(page.nodes, rowId, activeId)) {
        setActiveId(rowId);
      }
      treeRef.current?.focus();
    },
    [activeId, page],
  );

  /** One row up (-1) or down (1) in the list. */
  const reorder = React.useCallback(
    (row: Row, rows: -1 | 1) => {
      if (!page) return;
      if (!row.editable && row.reason) {
        report(describeSelectionBlock(page, row.id, row.reason));
        return;
      }
      if (!onCommand) {
        report(t("layers.reorderNotConnected"));
        return;
      }
      const node = page.nodes.find((item) => item.id.value === row.id);
      if (!node) return;
      const parent = node.parent_id ? page.nodes.find((item) => item.id.value === node.parent_id!.value) : undefined;
      const container = node.parent_id ? parent?.children ?? [] : page.ordered_root_ids;
      const delta = listedFromFront(parent) ? -rows : rows;
      const currentIndex = container.findIndex((item) => item.value === row.id);
      const nextIndex = currentIndex + delta;
      if (currentIndex < 0 || nextIndex < 0 || nextIndex >= container.length) {
        report(
          t("layers.atEdge", {
            name: row.name,
            edge: delta < 0 ? t("layers.edgeBack") : t("layers.edgeFront"),
          }),
        );
        return;
      }
      const built = moveNodeOrderCommand({
        document,
        pageId,
        id: row.id,
        newIndex: nextIndex,
      });
      if (!built.ok) {
        report(built.message);
        return;
      }
      if (onPreview) {
        const preview = onPreview(built.batch);
        if (!preview.ok) {
          report(preview.error.message);
          return;
        }
      }
      const applied = onCommand(built.batch);
      if (!applied.ok) {
        report(applied.error.message);
        return;
      }
      onSelectionChange([row.id]);
      report(
        t("layers.moved", {
          name: row.name,
          direction: delta < 0 ? t("layers.directionBackward") : t("layers.directionForward"),
        }),
      );
    },
    [document, onCommand, onPreview, onSelectionChange, page, pageId, report, t],
  );

  React.useEffect(() => () => dragCleanupRef.current?.(), []);

  const runHierarchyBatch = React.useCallback(
    (built: ReturnType<typeof reparentCommand>, focusId: string | null): boolean => {
      if (!built.ok) {
        report(built.message);
        return false;
      }
      if (built.batch.operations.length === 0) {
        report(built.message);
        return false;
      }
      if (!onCommand) {
        report(t("layers.reparentNotConnected"));
        return false;
      }
      if (onPreview) {
        const preview = onPreview(built.batch);
        if (!preview.ok) {
          report(preview.error.message);
          return false;
        }
      }
      const applied = onCommand(built.batch);
      if (!applied.ok) {
        report(applied.error.message);
        return false;
      }
      onSelectionChange(built.selection);
      if (focusId) setActiveId(focusId);
      report(built.message);
      return true;
    },
    [onCommand, onPreview, onSelectionChange, report, t],
  );

  /** Detach without a question for one plain instance; several, or everything inside, ask first. */
  const applyDetach = React.useCallback(
    (ids: string[], deep: boolean) => {
      if (!onCommand) return;
      const built = detachBatch(document, pageId, ids, deep);
      if (built.operations.length === 0) return;
      if (onPreview) {
        const preview = onPreview(built);
        if (!preview.ok) {
          const localized = localizeCommandResult(preview);
          if (!localized.ok) report(localized.error.message);
          return;
        }
      }
      const applied = onCommand(built);
      const localized = localizeCommandResult(applied);
      if (!localized.ok) report(localized.error.message);
      else report(t("instInsp.msg.detached"));
    },
    [document, pageId, onCommand, onPreview, report, t],
  );
  const requestDetach = React.useCallback(
    (ids: string[], deep: boolean) => {
      const targets = detachTargets(document, pageId, ids);
      if (targets.length === 0) return;
      if (needsDetachConfirm(targets, deep)) setDetachAsk({ deep, count: countDetachInstances(document, pageId, ids, deep), ids });
      else applyDetach(ids, deep);
    },
    [document, pageId, applyDetach],
  );

  const reparentByKeyboard = React.useCallback(
    (row: Row, direction: "out" | "in") => {
      const ids = selection.includes(row.id) && selection.length > 1 ? [...selection] : [row.id];
      const built = keyboardReparentCommand({ document, pageId, ids, direction, sceneNodes });
      if (runHierarchyBatch(built, row.id) && built.ok) {
        const move = built.batch.operations.find((op) => op.kind === "MoveNode");
        const parentId = move && move.kind === "MoveNode" ? move.parent_id?.value : undefined;
        if (parentId) setExpanded((prev) => ({ ...prev, [parentId]: true }));
      }
    },
    [document, pageId, runHierarchyBatch, sceneNodes, selection],
  );

  const toggleFlag = React.useCallback(
    (row: Row, field: "locked" | "visible") => {
      if (!page) return;
      if (!onCommand) {
        report(t("layers.toggleNotConnected"));
        return;
      }
      const node = page.nodes.find((item) => item.id.value === row.id);
      if (!node) return;
      const nextValue = field === "locked" ? !node.locked : row.hidden;
      const built = setFlagCommand({ document, pageId, ids: [row.id], field, value: nextValue, sceneNodes });
      if (!built.ok) {
        report(built.message);
        return;
      }
      if (onPreview) {
        const preview = onPreview(built.batch);
        if (!preview.ok) {
          report(preview.error.message);
          return;
        }
      }
      const applied = onCommand(built.batch);
      if (!applied.ok) {
        report(applied.error.message);
        return;
      }
      if (field === "locked") {
        report(t(nextValue ? "layers.lockedDone" : "layers.unlockedDone", { name: row.name }));
      } else {
        report(t(nextValue ? "layers.shownDone" : "layers.hiddenDone", { name: row.name }));
      }
    },
    [document, onCommand, onPreview, page, pageId, report, t],
  );

  /** Preview then apply one batch through the shared command path. Returns true when applied. */
  const runBatch = React.useCallback(
    (batch: CanvasBatch): boolean => {
      if (!onCommand) {
        report(t("layers.actionNotConnected"));
        return false;
      }
      if (onPreview) {
        const preview = onPreview(batch);
        if (!preview.ok) {
          report(preview.error.message);
          return false;
        }
      }
      const applied = onCommand(batch);
      if (!applied.ok) {
        report(applied.error.message);
        return false;
      }
      return true;
    },
    [onCommand, onPreview, report, t],
  );

  const focusTree = React.useCallback(() => treeRef.current?.focus(), []);

  /** Rows a row action targets: the whole selection when the row is part of a multi-selection. */
  const targetsFor = React.useCallback(
    (rowId: string): string[] =>
      selection.includes(rowId) && selection.length > 1 ? [...selection] : [rowId],
    [selection],
  );

  const selectRange = React.useCallback(
    (row: Row) => {
      if (!page) return;
      if (!row.selectable && row.reason) {
        report(describeSelectionBlock(page, row.id, row.reason));
        return;
      }
      const anchorId =
        anchorRef.current && rows.some((item) => item.id === anchorRef.current)
          ? anchorRef.current
          : selection.length > 0
            ? selection[selection.length - 1]!
            : row.id;
      const from = rows.findIndex((item) => item.id === anchorId);
      const to = rows.findIndex((item) => item.id === row.id);
      if (to < 0) return;
      const [lo, hi] = from < 0 ? [to, to] : [Math.min(from, to), Math.max(from, to)];
      // Hidden rows in between stay out, so that an edit of the range changes nothing unseen.
      const ids = rows.slice(lo, hi + 1).filter((item) => (item.id === row.id || item.id === anchorId ? item.selectable : item.editable)).map((item) => item.id);
      anchorRef.current = from < 0 ? row.id : anchorId;
      onSelectionChange(ids);
      report(t("layers.rangeSelected", { count: ids.length }));
    },
    [onSelectionChange, page, report, rows, selection, t],
  );

  const toggleRowSelection = React.useCallback(
    (row: Row) => {
      if (!page) return;
      if (!row.selectable && row.reason) {
        report(describeSelectionBlock(page, row.id, row.reason));
        return;
      }
      anchorRef.current = row.id;
      const next = toggleSelection(selection, row.id);
      onSelectionChange(next);
      report(t("layers.selectionToggled", { count: next.length }));
    },
    [onSelectionChange, page, report, selection, t],
  );

  const startRename = React.useCallback(
    (row: Row) => {
      if (!onCommand) {
        report(t("layers.renameNotConnected"));
        return;
      }
      if (!row.selectable) {
        if (page && row.reason) report(describeSelectionBlock(page, row.id, row.reason));
        return;
      }
      renameDoneRef.current = false;
      setRenameDraft(row.name);
      setRenamingId(row.id);
    },
    [onCommand, page, report, t],
  );

  const finishRename = React.useCallback(
    (row: Row, commit: boolean) => {
      if (renameDoneRef.current) return;
      renameDoneRef.current = true;
      setRenamingId(null);
      const name = renameDraft.trim();
      if (commit && name.length === 0) {
        report(t("layers.renameEmpty"));
      } else if (commit && name !== row.name) {
        const built = updateNodeCommand({ document, pageId, id: row.id, patch: { name } });
        if (!built.ok) report(built.message);
        else if (runBatch(built.batch)) report(t("layers.renamed", { name }));
      }
      focusTree();
    },
    [document, focusTree, pageId, renameDraft, report, runBatch, t],
  );

  const duplicateRows = React.useCallback(
    (ids: readonly string[]) => {
      if (!page || ids.length === 0) return;
      const built = duplicateSelectionCommand({
        document,
        pageId,
        selection: ids,
        sceneNodes,
        memory: duplicateMemoryRef.current,
      });
      if (!built.ok) {
        report(built.message);
        return;
      }
      if (onPreview) {
        const preview = onPreview(built.batch);
        if (!preview.ok) {
          report(preview.error.message);
          return;
        }
      }
      if (!onCommand) {
        report(t("layers.actionNotConnected"));
        return;
      }
      const applied = onCommand(built.batch);
      if (!applied.ok) {
        report(applied.error.message);
        return;
      }
      duplicateMemoryRef.current = {
        revision: applied.value.revision,
        selectionIds: [...built.newIds],
        offset: { ...built.offset },
      };
      onSelectionChange(built.newIds);
      if (built.newIds[0]) {
        anchorRef.current = built.newIds[0];
        setActiveId(built.newIds[0]);
      }
      report(t("layers.duplicated", { count: built.newIds.length }));
    },
    [document, onCommand, onPreview, onSelectionChange, page, pageId, report, t],
  );

  const deleteRows = React.useCallback(
    (ids: readonly string[]) => {
      if (!page || ids.length === 0) return;
      const wanted = topmostIds(page, ids);
      // With several rows the locked and hidden ones stay; one row alone is refused with its reason.
      const split = wanted.length > 1 ? splitChangeable(asShown!, wanted) : { ids: wanted, leftOut: [] };
      const targets = split.ids;
      if (targets.length === 0) return report(leftOutText(locale, split.leftOut.length));
      for (const id of targets) {
        const block = selectionBlock(asShown!, id);
        if (!block.ok) {
          report(t("layers.deleteBlocked", { reason: describeSelectionBlock(page, id, block.reason) }));
          return;
        }
      }
      // Pick the row that keeps focus: next surviving row after the first removed one, else the previous.
      const gone = new Set<string>();
      const collect = (id: string) => {
        if (gone.has(id)) return;
        gone.add(id);
        byId(page.nodes).get(id)?.children.forEach((child) => collect(child.value));
      };
      targets.forEach(collect);
      const firstGone = rows.findIndex((item) => gone.has(item.id));
      const survivor =
        rows.slice(firstGone + 1).find((item) => !gone.has(item.id)) ??
        [...rows.slice(0, Math.max(0, firstGone))].reverse().find((item) => !gone.has(item.id)) ??
        null;
      const batch: CanvasBatch = {
        expected_revision: document.manifest.revision,
        operations: targets.map((id) => ({ kind: "DeleteNode", id: { value: id } })),
      };
      if (!runBatch(batch)) return;
      onSelectionChange([]);
      anchorRef.current = null;
      setActiveId(survivor?.id ?? null);
      report(withLeftOut(locale, t("layers.deleted", { count: targets.length }), split.leftOut.length));
      focusTree();
    },
    [document, focusTree, locale, onSelectionChange, page, report, rows, runBatch, t],
  );

  const setFlagFor = React.useCallback(
    (ids: readonly string[], field: "locked" | "visible", value: boolean, name: string) => {
      if (!page) return;
      // Hiding leaves locked layers as they are; lock, unlock and show exist to change them.
      const split = field === "visible" && !value ? splitHideable(asShown!, ids) : { ids, leftOut: [] };
      if (split.ids.length === 0) return report(leftOutText(locale, split.leftOut.length));
      const built = setFlagCommand({ document, pageId, ids: split.ids, field, value, sceneNodes });
      if (!built.ok) {
        report(built.message);
        return;
      }
      if (built.batch.operations.length === 0 || !runBatch(built.batch)) return;
      if (field === "locked") report(t(value ? "layers.lockedDone" : "layers.unlockedDone", { name }));
      else report(withLeftOut(locale, t(value ? "layers.shownDone" : "layers.hiddenDone", { name }), split.leftOut.length));
    },
    [document, locale, page, pageId, report, runBatch, t],
  );

  const openMenuAt = React.useCallback(
    (row: Row, x: number, y: number) => {
      if (row.selectable && !selection.includes(row.id)) {
        anchorRef.current = row.id;
        onSelectionChange([row.id]);
      }
      setActiveId(row.id);
      if (!onCommand && !onSelectOnCanvas) return;
      setMenu({ anchor: { x, y }, rowId: row.id });
    },
    [onCommand, onSelectOnCanvas, onSelectionChange, selection],
  );

  const closeMenu = React.useCallback(
    (restoreFocus: boolean) => {
      setMenu(null);
      if (restoreFocus) focusTree();
    },
    [focusTree],
  );

  const menuItems = (row: Row): MenuItem[] => {
    const ids = targetsFor(row.id);
    const single = ids.length === 1;
    const items: MenuItem[] = [];
    // A hidden layer has no picture; a locked one has. Of several, the picture holds those that are shown.
    const noPicture = single && row.hidden;
    const pictures: MenuItem[] = [];
    if (onCopyPng) pictures.push({ id: "copy-png", label: t("command.copyPng"), shortcut: shortcutHint("copy-png"), disabled: noPicture, testId: "layer-menu-copy-png", onSelect: () => onCopyPng(ids) });
    if (onCopySvg) pictures.push({ id: "copy-svg", label: t("command.copySvg"), shortcut: shortcutHint("copy-svg"), disabled: noPicture, testId: "layer-menu-copy-svg", onSelect: () => onCopySvg(ids) });
    if (onExportPicture) pictures.push({ id: "export-picture", label: t("command.exportPicture"), disabled: noPicture, testId: "layer-menu-export-picture", onSelect: () => onExportPicture(ids) });
    if (onCommand) {
      if (single) {
        items.push({
          id: "rename",
          label: t("layers.menu.rename"),
          shortcut: "F2",
          disabled: !row.selectable,
          testId: "layer-menu-rename",
          onSelect: () => startRename(row),
        });
      }
      for (const id of ["cut", "copy", "paste"] as const) {
        const action = clipboard?.[id];
        if (!action) continue;
        items.push({
          id,
          label: t(`command.${id}`),
          shortcut: shortcutHint(id),
          disabled: !row.editable,
          separatorBefore: id === "cut" && items.length > 0,
          testId: `layer-menu-${id}`,
          onSelect: action,
        });
      }
      items.push({
        id: "duplicate",
        label: t("layers.menu.duplicate"),
        shortcut: shortcutHint("duplicate"),
        disabled: !row.editable,
        testId: "layer-menu-duplicate",
        onSelect: () => duplicateRows(ids),
      });
      if (clipboard?.pasteReplace) {
        items.push({
          id: "paste-replace",
          // It says what goes before it is pressed.
          label: clipboard.replaceLabel?.() ?? t("command.pasteReplace"),
          disabled: !row.selectable,
          testId: "layer-menu-paste-replace",
          onSelect: clipboard.pasteReplace,
        });
      }
      // The same order and groups as in the menu of the canvas, for the rows this menu is for.
      const run = (id: string, label: MessageKey, build: () => HierarchyResult, separatorBefore = false) =>
        items.push({
          id,
          label: t(label),
          shortcut: shortcutHint(id),
          disabled: !row.editable,
          separatorBefore,
          testId: `layer-menu-${id}`,
          onSelect: () => {
            const built = build();
            runHierarchyBatch(built, built.ok && !built.selection.includes(row.id) ? built.selection[0] ?? null : row.id);
          },
        });
      for (const move of ["front", "forward", "backward", "back"] as const) {
        run(`stack-${move}`, `command.stack.${move}`, () => stackCommand({ document, pageId, selection: ids, move, sceneNodes }), move === "front");
      }
      run("group", "command.group", () => groupSelectionCommand({ document, pageId, selection: ids, sceneNodes }), true);
      run("frame-selection", "command.frameSelection", () => groupSelectionCommand({ document, pageId, selection: ids, sceneNodes, into: "frame" }));
      run("auto-layout", "command.autoLayout", () => autoLayoutCommand({ document, pageId, selection: ids, sceneNodes }));
      if (onOutlineStroke) {
        items.push({
          id: "outline-stroke",
          label: t("surface.cmd.outlineStroke"),
          disabled: !row.editable || Boolean(outlineReason),
          ...(outlineReason ? { title: outlineReason } : {}),
          testId: "layer-menu-outline-stroke",
          onSelect: () => onOutlineStroke(ids),
        });
      }
      if (onFlatten) {
        items.push({
          id: "flatten",
          label: t("surface.cmd.flatten"),
          disabled: !row.editable || Boolean(flattenReason),
          ...(flattenReason ? { title: flattenReason } : {}),
          testId: "layer-menu-flatten",
          onSelect: () => onFlatten(ids),
        });
      }
      if (detachTargets(document, pageId, ids).length > 0) {
        const locked = detachLockedReason(document, pageId, ids);
        const disabled = !row.editable || locked !== null;
        items.push({
          id: "detach",
          label: t("layers.menu.detach"),
          disabled,
          ...(locked ? { title: locked } : {}),
          testId: "layer-menu-detach",
          onSelect: () => requestDetach(ids, false),
        });
        if (hasNestedInstance(document, pageId, ids)) {
          items.push({
            id: "detach-deep",
            label: t("layers.menu.detachDeep"),
            disabled,
            ...(locked ? { title: locked } : {}),
            testId: "layer-menu-detach-deep",
            onSelect: () => requestDetach(ids, true),
          });
        }
      }
      const instanceOf = single ? page?.nodes.find((node) => node.id.value === row.id && node.kind === "instance")?.component_ref?.value : undefined;
      if (componentSource && instanceOf) {
        items.push({
          id: "edit-component",
          label: t("compsrc.edit"),
          disabled: !row.editable,
          testId: "layer-menu-edit-component",
          onSelect: () => componentSource.edit(instanceOf),
        });
      }
      const offer = componentSource ? slotOffers(document, pageId, ids).find(({ kind }) => kind !== "edit") : undefined;
      if (componentSource && offer) {
        items.push({
          id: "slot",
          label: t(offer.kind === "make" ? "slotsrc.make" : "slotsrc.wrap"),
          disabled: !row.selectable,
          testId: "layer-menu-slot",
          onSelect: () => makeSlot(componentSource, offer, ids, (name) => t("slotsrc.made", { name })),
        });
      }
      const made = single ? (componentSource?.at(row.id) ?? []) : [];
      if (made.length > 0) {
        const differs = made.some((item) => item.differs);
        items.push({
          id: "update-component",
          label: t(differs ? "compsrc.update" : "compsrc.upToDate"),
          disabled: !row.editable || !differs,
          testId: "layer-menu-update-component",
          onSelect: () => componentSource!.update(made),
        });
      }
      if (onReplaceWithComponent && ids.length > 0) {
        items.push({
          id: "replace",
          label: t("layers.menu.replace"),
          disabled: !row.editable,
          testId: "layer-menu-replace",
          onSelect: () => {
            onSelectionChange(ids);
            onReplaceWithComponent(ids);
          },
        });
      }
      if (onCreateComponent && single && page?.nodes.find((node) => node.id.value === row.id)?.kind !== "instance") {
        items.push({
          id: "create-component",
          label: t("complib.create"),
          shortcut: shortcutHint("create-component"),
          disabled: !row.editable,
          testId: "layer-menu-create-component",
          onSelect: () => onCreateComponent(row.id),
        });
      }
      const targets = ids.map((id) => (page ? byId(page.nodes).get(id) : undefined));
      if (targets.some((node) => node?.kind === "group")) {
        run("ungroup", "command.ungroup", () => ungroupSelectionCommand({ document, pageId, selection: ids, sceneNodes }));
      }
      if (onMoveToPage) {
        items.push({
          id: "move-to-page",
          label: t("command.moveToPage"),
          disabled: !row.selectable,
          testId: "layer-menu-move-to-page",
          onSelect: () => onMoveToPage(ids),
        });
      }
      // Figma rule: one decision for the whole selection. Any visible layer -> hide all, otherwise show all;
      // any unlocked layer -> lock all, otherwise unlock all. A single row is the same rule over one node.
      const anyVisible = page ? !flagToggle(shownPage(document, withHiddenCopies(document).manifest.pages.find((item) => item.id.value === pageId)!, sceneNodes), ids, "visible").value : !row.hidden;
      const anyUnlocked = targets.some((node) => (node ? !node.locked : !row.locked));
      items.push({
        id: "visibility",
        label: anyVisible ? t("layers.menu.hide") : t("layers.menu.show"),
        shortcut: "H",
        separatorBefore: true,
        testId: "layer-menu-visibility",
        onSelect: () => setFlagFor(ids, "visible", !anyVisible, row.name),
      });
      items.push({
        id: "lock",
        label: anyUnlocked ? t("layers.menu.lock") : t("layers.menu.unlock"),
        shortcut: "L",
        testId: "layer-menu-lock",
        onSelect: () => setFlagFor(ids, "locked", anyUnlocked, row.name),
      });
    }
    items.push(...pictures.map((item, index) => ({ ...item, separatorBefore: index === 0 && items.length > 0 })));
    if (onSelectOnCanvas) {
      items.push({
        id: "select-on-canvas",
        label: t("layers.menu.selectOnCanvas"),
        disabled: !row.editable,
        separatorBefore: items.length > 0,
        testId: "layer-menu-select-canvas",
        onSelect: () => {
          onSelectionChange(ids);
          onSelectOnCanvas(ids);
          report(t("layers.selectedOnCanvas", { name: row.name }));
        },
      });
    }
    // V5-F11, as in the menu of the canvas.
    if (smart) {
      items.push({
        id: "select-menu",
        label: t("command.selectMenu"),
        separatorBefore: items.length > 0,
        testId: "layer-menu-select-menu",
        onSelect: () => setMenu(menu && { ...menu, select: true }),
      });
      if (smart.showOnly) {
        items.push({
          id: "show-only",
          label: t(smart.showOnly.on ? "command.showAll" : "command.showOnly"),
          shortcut: shortcutHint("show-only"),
          testId: "layer-menu-show-only",
          onSelect: smart.showOnly.toggle,
        });
      }
    }
    if (onCommand) {
      items.push({
        id: "delete",
        label: t("layers.menu.delete"),
        shortcut: "Del",
        danger: true,
        disabled: !row.editable,
        separatorBefore: true,
        testId: "layer-menu-delete",
        onSelect: () => deleteRows(ids),
      });
    }
    return items.map((item) => ({ ...item, icon: <CommandIcon id={SIGN_OF[item.id] ?? item.id} /> }));
  };

  const endDrag = React.useCallback(() => {
    dragCleanupRef.current?.();
    dragCleanupRef.current = null;
    dragRef.current = null;
    setDropIndicator(null);
    setDragIds([]);
    setDropHint("");
  }, []);

  const startDrag = React.useCallback(
    (event: React.PointerEvent<HTMLDivElement>, row: Row) => {
      if (event.button !== 0 || !onCommand || !row.editable) return;
      if ((event.target as HTMLElement).closest("button, input")) return;
      if (event.shiftKey || event.ctrlKey || event.metaKey) return;
      const ids =
        selection.includes(row.id) && selection.length > 1 ? topmostIds(page!, selection) : [row.id];
      const state: DragState = {
        pointerId: event.pointerId,
        startX: event.clientX,
        startY: event.clientY,
        ids,
        active: false,
        indicator: null,
        message: null,
      };
      dragRef.current = state;

      const resolve = (move: PointerEvent): { indicator: DropIndicator | null; message: string | null; hint: string } => {
        const latest = latestRef.current;
        const currentPage = latest.document.manifest.pages.find((item) => item.id.value === latest.pageId);
        if (!currentPage) return { indicator: null, message: null, hint: "" };
        const under =
          typeof globalThis.document.elementFromPoint === "function"
            ? globalThis.document.elementFromPoint(move.clientX, move.clientY)
            : null;
        const origin = (under ?? (move.target as Element | null)) as Element | null;
        const rowEl = origin?.closest?.("[data-node-id]") as HTMLElement | null | undefined;
        if (!rowEl || !treeRef.current?.contains(rowEl)) return { indicator: null, message: null, hint: "" };
        const targetId = rowEl.dataset.nodeId!;
        const targetNode = currentPage.nodes.find((node) => node.id.value === targetId);
        if (!targetNode) return { indicator: null, message: null, hint: "" };
        const rect = rowEl.getBoundingClientRect();
        const rel = rect.height > 0 ? (move.clientY - rect.top) / rect.height : 0.5;
        const container = isReparentContainer(targetNode);
        const zone: DropZone = container
          ? rel < 0.25
            ? "before"
            : rel > 0.75
              ? "after"
              : "inside"
          : rel < 0.5
            ? "before"
            : "after";
        const resolved = resolveDropTarget(currentPage, state.ids, targetId, zoneInOrder(currentPage, targetId, zone));
        if (!resolved.ok) {
          return {
            indicator: { rowId: targetId, zone, valid: false },
            message: resolved.message,
            hint: t("layers.dropInvalid", { reason: resolved.message }),
          };
        }
        const dry = reparentCommand({
          document: latest.document,
          pageId: latest.pageId,
          ids: state.ids,
          parentId: resolved.target.parentId,
          index: resolved.target.index,
          sceneNodes: latest.sceneNodes,
        });
        if (!dry.ok) {
          return {
            indicator: { rowId: targetId, zone, valid: false },
            message: dry.message,
            hint: t("layers.dropInvalid", { reason: dry.message }),
          };
        }
        const hint =
          zone === "inside"
            ? t(dry.layoutPlaced ? "layers.dropInsideLayout" : "layers.dropInside", { name: targetNode.name })
            : t(zone === "before" ? "layers.dropBefore" : "layers.dropAfter", { name: targetNode.name });
        return { indicator: { rowId: targetId, zone, valid: true }, message: null, hint };
      };

      const onMove = (move: PointerEvent) => {
        if (move.pointerId !== state.pointerId) return;
        if (!state.active) {
          if (Math.hypot(move.clientX - state.startX, move.clientY - state.startY) < DRAG_THRESHOLD_PX) return;
          state.active = true;
          setDragIds(state.ids);
        }
        const next = resolve(move);
        state.indicator = next.indicator;
        state.message = next.message;
        setDropIndicator(next.indicator);
        setDropHint(next.hint);
      };

      const onUp = (up: PointerEvent) => {
        if (up.pointerId !== state.pointerId) return;
        const wasActive = state.active;
        const indicator = state.indicator;
        const message = state.message;
        const ids = state.ids;
        endDrag();
        if (!wasActive) return;
        suppressClickRef.current = true;
        setTimeout(() => {
          suppressClickRef.current = false;
        }, 0);
        const latest = latestRef.current;
        const currentPage = latest.document.manifest.pages.find((item) => item.id.value === latest.pageId);
        if (!indicator || !currentPage) return;
        if (!indicator.valid) {
          if (message) report(message);
          return;
        }
        const resolved = resolveDropTarget(currentPage, ids, indicator.rowId, zoneInOrder(currentPage, indicator.rowId, indicator.zone));
        if (!resolved.ok) {
          report(resolved.message);
          return;
        }
        const built = reparentCommand({
          document: latest.document,
          pageId: latest.pageId,
          ids,
          parentId: resolved.target.parentId,
          index: resolved.target.index,
          sceneNodes: latest.sceneNodes,
        });
        if (runHierarchyBatch(built, row.id) && resolved.target.parentId) {
          const parentId = resolved.target.parentId;
          setExpanded((prev) => ({ ...prev, [parentId]: true }));
        }
        treeRef.current?.focus();
      };

      const onCancel = (cancel: PointerEvent) => {
        if (cancel.pointerId !== state.pointerId) return;
        endDrag();
      };

      const onEscape = (key: KeyboardEvent) => {
        if (key.key !== "Escape") return;
        key.preventDefault();
        key.stopPropagation();
        endDrag();
        report(t("layers.dropCancelled"));
      };

      window.addEventListener("pointermove", onMove);
      window.addEventListener("pointerup", onUp);
      window.addEventListener("pointercancel", onCancel);
      window.addEventListener("keydown", onEscape, true);
      dragCleanupRef.current = () => {
        window.removeEventListener("pointermove", onMove);
        window.removeEventListener("pointerup", onUp);
        window.removeEventListener("pointercancel", onCancel);
        window.removeEventListener("keydown", onEscape, true);
      };
    },
    [endDrag, onCommand, page, report, runHierarchyBatch, selection, t],
  );

  // K07: row events go through one object whose identity never changes and which always calls the
  // current handler, so a row's props stay equal across commits (see LayerRowView).
  const rowHandlersRef = React.useRef<RowHandlers | null>(null);
  rowHandlersRef.current = {
    pointerDown: (event, row) => startDrag(event, row),
    contextMenu: (event, row) => {
      event.preventDefault();
      openMenuAt(row, event.clientX, event.clientY);
    },
    doubleClick: (event, row) => {
      if ((event.target as HTMLElement).closest("button, input")) return;
      startRename(row);
    },
    click: (event, row) => {
      if (suppressClickRef.current) return;
      setActiveId(row.id);
      if (event.shiftKey) {
        selectRange(row);
      } else if (event.ctrlKey && !event.metaKey && isMacPlatform()) {
        // macOS: Ctrl+click is a secondary click (contextmenu semantics), never a selection toggle.
        openMenuAt(row, event.clientX, event.clientY);
      } else if (event.ctrlKey || event.metaKey) {
        toggleRowSelection(row);
      } else {
        anchorRef.current = row.id;
        activate(row);
      }
    },
    setExpanded: (row, open) => setRowExpanded(row.id, open),
    toggleFlag: (row, field) => toggleFlag(row, field),
    renameChange: (value) => setRenameDraft(value),
    renameFinish: (row, commit) => finishRename(row, commit),
  };
  const rowHandlers = React.useMemo<RowHandlers>(() => {
    const current = () => rowHandlersRef.current!;
    return {
      pointerDown: (event, row) => current().pointerDown(event, row),
      contextMenu: (event, row) => current().contextMenu(event, row),
      doubleClick: (event, row) => current().doubleClick(event, row),
      click: (event, row) => current().click(event, row),
      setExpanded: (row, open) => current().setExpanded(row, open),
      toggleFlag: (row, field) => current().toggleFlag(row, field),
      renameChange: (value) => current().renameChange(value),
      renameFinish: (row, commit) => current().renameFinish(row, commit),
    };
  }, []);

  if (!page) {
    return <p role="alert">{t("layers.pageNotInDocument", { pageId })}</p>;
  }

  const sections = page.sections ?? [];
  const selectedFrameIds = selection.filter((id) => byId(page.nodes).get(id)?.kind === "frame");
  const sectionByFrameId = new Map<string, string>();
  for (const sec of sections) {
    for (const fid of sec.frame_ids) {
      sectionByFrameId.set(fid.value, sec.name);
    }
  }

  /** The button that was pressed may be gone after it: the focus goes to the same section, or to what is left. */
  const keepSectionFocus = (sectionId: string) => {
    window.requestAnimationFrame(() => {
      if (window.document.activeElement !== window.document.body) return;
      const list = sectionsRef.current;
      const card = [...(list?.querySelectorAll<HTMLElement>("[data-section-id]") ?? [])].find((item) => item.dataset.sectionId === sectionId);
      const next = card?.querySelector<HTMLElement>("[data-section-rename]") ?? list?.querySelector<HTMLElement>("button:not(:disabled)") ?? treeRef.current;
      next?.focus();
    });
  };

  const runSectionBatch = (
    built: { ok: true; sectionId: string; batch: CanvasBatch } | { ok: false; message: string },
    successMessage: string,
  ): boolean => {
    if (!built.ok) {
      report(built.message);
      return false;
    }
    if (!onCommand) {
      report(t("sections.notConnected"));
      return false;
    }
    if (onPreview) {
      const preview = onPreview(built.batch);
      if (!preview.ok) {
        report(preview.error.message);
        return false;
      }
    }
    const applied = onCommand(built.batch);
    if (!applied.ok) {
      report(applied.error.message);
      return false;
    }
    report(successMessage);
    keepSectionFocus(built.sectionId);
    return true;
  };

  const handleCreateSection = () => {
    const built = createSectionCommand({
      document,
      pageId,
      frameIds: selectedFrameIds,
    });
    runSectionBatch(
      built,
      selectedFrameIds.length > 0
        ? t("sections.createdFor", { count: selectedFrameIds.length })
        : t("sections.created"),
    );
  };

  const handleSubmitSectionRename = (event: React.FormEvent, sectionId: string) => {
    event.preventDefault();
    const validated = validateSectionName(sectionDraftName);
    if (!validated.ok) {
      report(validated.message);
      return;
    }
    const built = renameSectionCommand({
      document,
      pageId,
      sectionId,
      name: validated.name,
    });
    if (runSectionBatch(built, t("sections.renamed", { name: validated.name }))) {
      setRenamingSectionId(null);
    }
  };

  const hasFrames = page.nodes.some((node) => node.kind === "frame" && node.parent_id === null);
  // Without a section and without a frame to put in one there is nothing to say about sections.
  const renderSections = () =>
    sections.length === 0 && onCommand && hasFrames ? (
      <section ref={sectionsRef} className="lh-page-sections" aria-label={t("sections.aria")}>
        <Button
          type="button"
          variant="ghost"
          size="compact"
          className="lh-page-sections-first"
          title={t("sections.empty")}
          disabled={selectedFrameIds.length === 0}
          aria-describedby={selectedFrameIds.length === 0 ? sectionHintId : undefined}
          onClick={handleCreateSection}
        >
          <Plus size={15} aria-hidden="true" />
          {t("sections.new")}
        </Button>
        {selectedFrameIds.length === 0 ? <span id={sectionHintId} className="lh-page-sections-hint" dir="auto" title={t("sections.empty")}>{t("sections.needsFrame")}</span> : null}
      </section>
    ) : sections.length > 0 ? (
      <section ref={sectionsRef} className="lh-page-sections" aria-label={t("sections.aria")}>
        <div className="lh-page-sections-head">
          <span className="lh-page-sections-title">{t("sections.count", { count: sections.length })}</span>
          {onCommand ? (
            <Button
              type="button"
              variant="ghost"
              size="compact"
              className="lh-page-icon-btn"
              onClick={handleCreateSection}
              aria-label={t("sections.new")}
              title={t("sections.new")}
            >
              <Plus size={15} aria-hidden="true" />
            </Button>
          ) : null}
        </div>
        {(
          <ul className="lh-page-sections-list">
            {sections.map((section) => {
              const frames = section.frame_ids
                .map((fid) => page.nodes.find((n) => n.id.value === fid.value))
                .filter((n): n is NonNullable<typeof n> => Boolean(n));
              const isRenaming = renamingSectionId === section.id.value;
              return (
                <li
                  key={section.id.value}
                  className="lh-page-section-card"
                  data-section-id={section.id.value}
                >
                  {isRenaming ? (
                    <form
                      className="lh-page-section-rename"
                      onSubmit={(event) => handleSubmitSectionRename(event, section.id.value)}
                      onKeyDown={(event) => {
                        if (event.key === "Escape") {
                          event.preventDefault();
                          setRenamingSectionId(null);
                          keepSectionFocus(section.id.value);
                        }
                      }}
                    >
                      <label className="lh-sr-only" htmlFor={`${baseId}-sec-${section.id.value}`}>
                        {t("sections.nameLabel")}
                      </label>
                      <input
                        ref={sectionRenameInputRef}
                        id={`${baseId}-sec-${section.id.value}`}
                        className="lh-layer-filter-input"
                        value={sectionDraftName}
                        maxLength={MAX_PAGE_NAME_LENGTH}
                        onChange={(event) => setSectionDraftName(event.currentTarget.value)}
                      />
                      <Button type="submit" variant="primary" size="compact">
                        {t("sections.save")}
                      </Button>
                      <Button
                        type="button"
                        variant="ghost"
                        size="compact"
                        onClick={() => {
                          setRenamingSectionId(null);
                          keepSectionFocus(section.id.value);
                        }}
                      >
                        {t("sections.cancel")}
                      </Button>
                    </form>
                  ) : (
                    <div className="lh-page-section-row">
                      <button
                        type="button"
                        className="lh-button lh-button--ghost lh-button--compact"
                        aria-label={t("sections.selectAria", { name: section.name })}
                        disabled={frames.length === 0}
                        onClick={() => onSelectionChange(frames.map((frame) => frame.id.value))}
                      >
                        <span className="lh-page-section-name" dir="auto" title={section.name}>{section.name}</span>
                        <span className="lh-page-section-count">{` (${frames.length})`}</span>
                      </button>
                      {onCommand ? (
                        <div className="lh-page-section-actions">
                          <Button
                            type="button"
                            variant="ghost"
                            size="compact"
                            data-section-rename=""
                            aria-label={t("sections.renameAria", { name: section.name })}
                            onClick={() => {
                              setRenamingSectionId(section.id.value);
                              setSectionDraftName(section.name);
                            }}
                          >
                            {t("sections.rename")}
                          </Button>
                          <Button
                            type="button"
                            variant="ghost"
                            size="compact"
                            disabled={selectedFrameIds.length === 0}
                            aria-label={t("sections.addAria", { name: section.name })}
                            onClick={() => {
                              const merged = [
                                ...new Set([
                                  ...section.frame_ids.map((id) => id.value),
                                  ...selectedFrameIds,
                                ]),
                              ];
                              runSectionBatch(
                                setSectionFramesCommand({
                                  document,
                                  pageId,
                                  sectionId: section.id.value,
                                  frameIds: merged,
                                }),
                                t("sections.assigned", { name: section.name }),
                              );
                            }}
                          >
                            {t("sections.addFrames")}
                          </Button>
                          <Button
                            type="button"
                            variant="ghost"
                            size="compact"
                            aria-label={t("sections.deleteAria", { name: section.name })}
                            onClick={() =>
                              runSectionBatch(
                                deleteSectionCommand({
                                  document,
                                  pageId,
                                  sectionId: section.id.value,
                                }),
                                t("sections.removed", { name: section.name }),
                              )
                            }
                          >
                            {t("sections.delete")}
                          </Button>
                        </div>
                      ) : null}
                    </div>
                  )}
                  {frames.length > 0 ? (
                    <div className="lh-page-section-frames">
                      {frames.map((frame) => (
                        <span key={frame.id.value} className="lh-page-section-chip">
                          <button
                            type="button"
                            className="lh-button lh-button--ghost lh-button--compact"
                            onClick={() => onSelectionChange([frame.id.value])}
                          >
                            <span className="lh-page-section-name" dir="auto" title={layerLabel(frame.name)}>{layerLabel(frame.name)}</span>
                          </button>
                          {onCommand ? (
                            <button
                              type="button"
                              className="lh-button lh-button--ghost lh-button--compact"
                              aria-label={t("sections.detachAria", { frame: frame.name, section: section.name })}
                              onClick={() =>
                                runSectionBatch(
                                  setSectionFramesCommand({
                                    document,
                                    pageId,
                                    sectionId: section.id.value,
                                    frameIds: section.frame_ids
                                      .map((id) => id.value)
                                      .filter((id) => id !== frame.id.value),
                                  }),
                                  t("sections.detached", { frame: frame.name, section: section.name }),
                                )
                              }
                            >
                              ×
                            </button>
                          ) : null}
                        </span>
                      ))}
                    </div>
                  ) : null}
                </li>
              );
            })}
          </ul>
        )}
      </section>
    ) : null;

  if (page.nodes.length === 0) {
    return (
      <div className="lh-layer-tree-wrap">
        <p>{t("layers.emptyPage")}</p>
        {renderSections()}
        {status ? <p className="lh-layer-status" role="status">{status}</p> : null}
      </div>
    );
  }

  const active = rows.length > 0 ? rows[activeIndex]! : null;
  const visibleRows = rows.slice(windowStart, windowEnd);
  const selectedIds = new Set(selection);

  const clearFilter = () => {
    setQuery("");
    filterInputRef.current?.focus();
  };

  const toggleKind = (kind: LayerKind, on: boolean) =>
    setKinds((current) => {
      const next = new Set(current);
      if (on) next.add(kind);
      else next.delete(kind);
      return next;
    });
  const kindNames = LAYER_KINDS.filter((kind) => kinds.has(kind)).map((kind) => t(`layers.kind.${kind}`)).join(", ");
  // Without the layers a view does not show; a parent that only leads to a match is not counted.
  const countLine = (): string => {
    if (!page) return "";
    const total = page.nodes.length - (hidden?.size ?? 0);
    if (kinds.size > 0) return t("layers.kindCount", { kinds: kindNames, shown: rows.filter((row) => !row.context).length, total });
    return filterActive ? t("layers.shownOf", { shown: rows.length, total }) : pluralLayers(total);
  };

  const onKeyDown = (event: React.KeyboardEvent<HTMLDivElement>) => {
    const row = active;
    if (!row) return;
    if (event.nativeEvent.isComposing || event.keyCode === 229) return;
    if (event.target !== event.currentTarget) return;
    if (/^(Arrow|Home$|End$)/.test(event.key)) {
      revealActive.current = true;
      setScrolled(null);
    }
    if (event.key === "ContextMenu" || (event.shiftKey && event.key === "F10")) {
      event.preventDefault();
      event.stopPropagation();
      const el = treeRef.current?.querySelector<HTMLElement>(`[data-node-id="${row.id}"]`);
      const rect = el?.getBoundingClientRect();
      openMenuAt(row, (rect?.left ?? 0) + 24, (rect?.bottom ?? 0));
      return;
    }
    if (event.key === "F2" && !event.altKey && !event.ctrlKey && !event.metaKey && !event.shiftKey) {
      event.preventDefault();
      event.stopPropagation();
      startRename(row);
      return;
    }
    if ((event.key === "Delete" || event.key === "Backspace") && !event.altKey && !event.ctrlKey && !event.metaKey) {
      event.preventDefault();
      event.stopPropagation();
      if (!onCommand) {
        report(t("layers.actionNotConnected"));
        return;
      }
      deleteRows(selection.includes(row.id) ? selection : [row.id]);
      return;
    }
    // Duplicate (Mod+D by default) is not handled here: the editor key registry (UX09) owns it, so a user's
    // rebinding applies in the tree too. The event bubbles to the window dispatcher.
    if (event.shiftKey && !event.altKey && !event.ctrlKey && !event.metaKey && (event.key === "ArrowDown" || event.key === "ArrowUp")) {
      event.preventDefault();
      event.stopPropagation();
      const next = rows[Math.max(0, Math.min(rows.length - 1, activeIndex + (event.key === "ArrowDown" ? 1 : -1)))]!;
      setActiveId(next.id);
      selectRange(next);
      return;
    }
    if ((event.key === " " || event.key === "Enter") && (event.ctrlKey || event.metaKey) && !event.altKey) {
      event.preventDefault();
      event.stopPropagation();
      toggleRowSelection(row);
      return;
    }
    if (
      event.altKey &&
      event.shiftKey &&
      !event.ctrlKey &&
      !event.metaKey &&
      (event.key === "ArrowLeft" || event.key === "ArrowRight")
    ) {
      event.preventDefault();
      event.stopPropagation();
      const outKey = dir === "rtl" ? "ArrowRight" : "ArrowLeft";
      reparentByKeyboard(row, event.key === outKey ? "out" : "in");
      return;
    }
    if (
      !event.altKey &&
      !event.ctrlKey &&
      !event.metaKey &&
      !event.shiftKey &&
      (event.key === "l" || event.key === "L" || event.key === "h" || event.key === "H")
    ) {
      event.preventDefault();
      event.stopPropagation();
      toggleFlag(row, event.key.toLowerCase() === "l" ? "locked" : "visible");
      return;
    }
    if (event.altKey && (event.key === "ArrowUp" || event.key === "ArrowDown")) {
      event.preventDefault();
      event.stopPropagation();
      reorder(row, event.key === "ArrowUp" ? -1 : 1);
      return;
    }
    // Cmd or Ctrl and the arrows resize what is chosen (the editor's keys): the tree does not move as well.
    if ((event.ctrlKey || event.metaKey) && event.key.startsWith("Arrow")) return;
    if (event.key === "ArrowDown") {
      event.preventDefault();
      setActiveId(rows[Math.min(rows.length - 1, activeIndex + 1)]!.id);
    } else if (event.key === "ArrowUp") {
      event.preventDefault();
      setActiveId(rows[Math.max(0, activeIndex - 1)]!.id);
    } else if (event.key === "Home") {
      event.preventDefault();
      setActiveId(rows[0]!.id);
    } else if (event.key === "End") {
      event.preventDefault();
      setActiveId(rows[rows.length - 1]!.id);
    } else if (event.key === (dir === "rtl" ? "ArrowLeft" : "ArrowRight")) {
      event.preventDefault();
      if (row.expandable && !filterActive && expanded[row.id] === false) {
        setRowExpanded(row.id, true);
      } else {
        setActiveId(rows[Math.min(rows.length - 1, activeIndex + 1)]!.id);
      }
    } else if (event.key === (dir === "rtl" ? "ArrowRight" : "ArrowLeft")) {
      event.preventDefault();
      if (row.expandable && !filterActive && expanded[row.id] !== false) {
        setRowExpanded(row.id, false);
      } else {
        const node = page.nodes.find((candidate) => candidate.id.value === row.id);
        const parentIndex = rows.findIndex((item) => item.id === node?.parent_id?.value);
        if (parentIndex >= 0) setActiveId(rows[parentIndex]!.id);
      }
    } else if (event.key === "Enter" && event.shiftKey && !event.altKey && !event.ctrlKey && !event.metaKey) {
      // As on the canvas: the parent of what is chosen.
      event.preventDefault();
      event.stopPropagation();
      const from = selection.includes(row.id) ? selection : [row.id];
      const { ids } = moveSelection(page, from, "parent");
      if (ids.length === 0) return report(t("select.noOther"));
      onSelectionChange(ids);
      anchorRef.current = ids[0]!;
      setActiveId(ids[0]!);
    } else if (event.key === "Enter" || event.key === " ") {
      event.preventDefault();
      activate(row);
    }
  };

  const parents = page.nodes.filter((node) => node.children.length > 0).map((node) => node.id.value);
  const allCollapsed = parents.every((id) => expanded[id] === false);

  return (
    <div className="lh-layer-tree-wrap">
      <div className="lh-layer-filter">
        <label className="lh-sr-only" htmlFor={`${baseId}-filter`}>
          {t("layers.filterLabel")}
        </label>
        <Search className="lh-layer-filter-icon" size={14} aria-hidden="true" />
        <input
          ref={filterInputRef}
          id={`${baseId}-filter`}
          className="lh-layer-filter-input"
          type="search"
          placeholder={t("layers.filterPlaceholder")}
          value={query}
          onChange={(event) => setQuery(event.currentTarget.value)}
          onKeyDown={(event) => {
            if (event.key === "Escape" && query.length > 0) {
              event.preventDefault();
              event.stopPropagation();
              setQuery("");
            }
          }}
        />
        {query.length > 0 ? (
          <Button variant="ghost" size="compact" type="button" onClick={clearFilter}>
            {t("layers.clearFilter")}
          </Button>
        ) : parents.length > 0 ? (
          <Button
            variant="ghost"
            size="compact"
            type="button"
            className="lh-layer-tool"
            aria-label={allCollapsed ? t("layers.expandAll") : t("layers.collapseAll")}
            title={allCollapsed ? t("layers.expandAll") : t("layers.collapseAll")}
            onClick={() => setExpanded(allCollapsed ? {} : Object.fromEntries(parents.map((id) => [id, false])))}
          >
            {allCollapsed ? <ChevronsUpDown size={15} aria-hidden="true" /> : <ChevronsDownUp size={15} aria-hidden="true" />}
          </Button>
        ) : null}
        <details
          ref={kindsRef}
          className="lh-layer-kinds"
          onBlur={(event) => {
            // Only a focus elsewhere closes the list. A press on a word of it must keep the focus in it (`tabIndex`
            // below): closing the list in the middle of a press ends the tab in Chromium 140.
            if (event.relatedTarget && !event.currentTarget.contains(event.relatedTarget)) event.currentTarget.open = false;
          }}
          onKeyDown={(event) => {
            if (event.key !== "Escape" || !event.currentTarget.open) return;
            event.stopPropagation();
            event.currentTarget.open = false;
            event.currentTarget.querySelector("summary")?.focus();
          }}
        >
          <summary aria-label={t("layers.kinds")} title={t("layers.kinds")} data-on={kinds.size > 0 || undefined}>
            <ListFilter size={15} aria-hidden="true" />
          </summary>
          <fieldset className="lh-layer-kinds-list" tabIndex={-1}>
            <legend className="lh-sr-only">{t("layers.kinds")}</legend>
            {LAYER_KINDS.map((kind) => (
              <label key={kind}>
                <input type="checkbox" checked={kinds.has(kind)} onChange={(event) => toggleKind(kind, event.currentTarget.checked)} />
                <span>{t(`layers.kind.${kind}`)}</span>
              </label>
            ))}
          </fieldset>
        </details>
        <details
          className="lh-layer-help"
          onBlur={(event) => {
            if (!event.currentTarget.contains(event.relatedTarget)) event.currentTarget.open = false;
          }}
          onKeyDown={(event) => {
            if (event.key !== "Escape" || !event.currentTarget.open) return;
            event.stopPropagation();
            event.currentTarget.open = false;
          }}
        >
          <summary aria-label={t("layers.helpSummary")} title={t("layers.helpSummary")}>
            <CircleHelp size={15} aria-hidden="true" />
          </summary>
          <p id={`${baseId}-hint`} className="lh-layer-hint" tabIndex={-1}>
            {t("layers.reorderHint")} {onCommand ? t("layers.reparentHint") : null} {t("layers.actionsHint")}
          </p>
        </details>
      </div>
      {focused && onShowAll ? <FocusBanner page={page} focus={focused} changedOutside={changedOutside} onShowAll={onShowAll} /> : null}
      <div className={filterActive ? "lh-layer-filter-line" : undefined}>
        <p className={filterActive ? "lh-layer-filter-count" : "lh-sr-only"} aria-live="polite">
          {countLine()}
        </p>
        {kinds.size > 0 ? (
          <Button variant="ghost" size="compact" type="button" onClick={() => setKinds(new Set())}>
            {t("layers.clearKinds")}
          </Button>
        ) : null}
      </div>
      {rows.length === 0 ? (
        <p className="lh-layer-empty">{t("layers.emptyFilter")}</p>
      ) : (
        <div
          ref={treeRef}
          className="lh-layer-tree"
          role="tree"
          aria-multiselectable="true"
          aria-label={t("layers.treeAria")}
          aria-describedby={`${baseId}-hint`}
          data-autofocus="true"
          data-virtualized={virtualized ? "true" : "false"}
          data-rendered-rows={visibleRows.length}
          tabIndex={0}
          aria-activedescendant={`${baseId}-${active!.id}`}
          onKeyDown={onKeyDown}
          onFocus={(event) => {
            // Reached with Tab, the tree shows its active row, which the user may have scrolled away from.
            if (event.target !== event.currentTarget || !event.currentTarget.matches(":focus-visible")) return;
            const row = window.document.getElementById(event.currentTarget.getAttribute("aria-activedescendant") ?? "");
            if (row) return row.scrollIntoView?.({ block: "nearest" });
            revealActive.current = true;
            setScrolled(null);
          }}
          style={
            virtualized
              ? {
                  paddingTop: windowStart * rowPx,
                  paddingBottom: (rows.length - windowEnd) * rowPx,
                }
              : undefined
          }
        >
          {visibleRows.map((row, offset) => (
            <LayerRowView
              key={row.id}
              row={row}
              domId={`${baseId}-${row.id}`}
              active={windowStart + offset === activeIndex}
              selected={selectedIds.has(row.id)}
              expanded={filterActive ? true : expanded[row.id] !== false}
              dropZone={dropIndicator?.rowId === row.id ? dropIndicator.zone : undefined}
              dropInvalid={dropIndicator?.rowId === row.id && !dropIndicator.valid}
              dragging={dragIds.includes(row.id)}
              renaming={renamingId === row.id}
              renameDraft={renamingId === row.id ? renameDraft : ""}
              sectionName={sectionByFrameId.get(row.id)}
              showActions={Boolean(onCommand)}
              renameInputRef={renameInputRef}
              handlers={rowHandlers}
              t={t}
            />
          ))}
        </div>
      )}
      {active ? <FullLayerName tree={treeRef} rowId={`${baseId}-${active.id}`} /> : null}
      <p className="lh-sr-only" aria-live="polite" data-testid="layer-drop-hint">
        {dropHint}
      </p>
      {menu && rows.some((item) => item.id === menu.rowId) ? (
        <ContextMenu
          key={menu.select ? "select" : "row"}
          label={t("layers.menuAria", { name: rows.find((item) => item.id === menu.rowId)!.name })}
          items={menu.select && smart
            ? smart.menu().map((entry) => ({
              id: entry.id,
              label: entry.label,
              shortcut: shortcutHint(entry.id) ?? formatShortcut(entry.key ?? null),
              testId: `layer-menu-${entry.id}`,
              onSelect: entry.run,
            }))
            : menuItems(rows.find((item) => item.id === menu.rowId)!)}
          anchor={menu.anchor}
          onClose={closeMenu}
        />
      ) : null}
      <DetachDialog
        open={detachAsk !== null}
        count={detachAsk?.count ?? 0}
        onCancel={() => setDetachAsk(null)}
        onConfirm={() => {
          if (detachAsk) applyDetach(detachAsk.ids, detachAsk.deep);
          setDetachAsk(null);
        }}
      />
      <div className="lh-layer-foot">
        {renderSections()}
        <p className={statusSeen ? "lh-layer-status" : "lh-sr-only"} role="status">{status}</p>
      </div>
    </div>
  );
};
