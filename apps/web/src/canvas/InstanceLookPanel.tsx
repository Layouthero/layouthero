// 0.3.6: "Layers inside" of an instance. The layers of the component as a short tree, and the
// sections a layer has, writing whole values back as overrides of the instance.
import * as React from "react";
import {
  chosenComponentId,
  keepModes,
  lookKeyEditable,
  lookKeyFor,
  lookKeySpellings,
  needsCjkFont,
  textLanguageOf,
  TEXT_LANGUAGES,
  lookSectionsForLayer,
  parsePropertyPath,
  propertyTargets,
  resolveInstance,
  resolveNestedInstances,
  type BlurEffect,
  type Component,
  type Document,
  type Node,
  type ResolvedInstance,
  type ResolvedInstanceNode,
  type ResolvedNestedInstance,
} from "@layouthero/core";
import { useI18n } from "../i18n/index.ts";
import { layerLabel } from "../i18n/shownName.ts";
import { InspectorSection } from "./InspectorSection.tsx";
import { SurfaceInspector } from "./SurfaceInspector.tsx";
import { BlurRows } from "./effectsControls.tsx";
import { ColourField } from "../components/ColourField.tsx";
import { NumberField } from "../components/NumberField.tsx";
import { TextAlignSelect } from "./TextParagraphFields.tsx";
import { TextOverrideField } from "./TextOverrideField.tsx";
import { MIN_LINE_HEIGHT, MAX_COORDINATE, TEXT_ALIGNS } from "@layouthero/core";
import { cloneSurface } from "./surfaceEdit.ts";
import { PICTURE_ACCEPT } from "../components/pictureFile.ts";
import { ChevronDown, ChevronRight } from "lucide-react";
import { InstanceWhitelistRow } from "./InstanceWhitelistRow.tsx";
import { NodeKindIcon, pictureKind } from "./NodeKindIcon.tsx";
import { directKeys, matchLayer } from "@layouthero/core";
import type { Asset } from "../components/AssetPanel.tsx";
import { AssetOptions } from "../components/AssetOptions.tsx";

export interface InstanceLookPanelProps {
  document: Document;
  component: Component;
  node: Node;
  disabled: boolean;
  assets?: readonly Asset[];
  onSet: (key: string, value: unknown) => void;
  /** Several values in one undo step. */
  onSetMany: (entries: Array<readonly [string, unknown]>) => void;
  onReset: (keys: string[]) => void;
  onError: (message: string) => void;
  /** A new file for the picture: the asset and the value go in one undo step. */
  onReplacePicture?: (key: string, file: File) => Promise<{ ok: boolean; error?: string }>;
  /** Push this section's values into the component, shown first. */
  onPushSection?: (keys: string[]) => void;
}

interface TreeRow {
  /** Template ids from the top component down to this layer, for display. */
  path: string[];
  /** The path of the row above this one, or null at the top. */
  parent: string | null;
  /** The ids an override key names: instance layers on the way down, then this layer. */
  key: string[];
  component: Component;
  template: Node;
  resolved?: ResolvedInstanceNode;
  depth: number;
  expandable: boolean;
}

/** The resolved node of every layer, by its template path. */
function resolvedByPath(document: Document, node: Node, resolved: ResolvedInstance): Map<string, ResolvedInstanceNode> {
  const byPath = new Map<string, ResolvedInstanceNode>();
  for (const item of resolved.resolved_nodes) byPath.set(item.template_node_id.value, item);
  const walk = (entries: readonly ResolvedNestedInstance[]) => {
    for (const entry of entries) {
      for (const item of entry.resolved_nodes) {
        byPath.set([...entry.path.map((p) => p.value), item.template_node_id.value].join("/"), item);
      }
      walk(entry.nested);
    }
  };
  walk(resolveNestedInstances(document, node).nested);
  return byPath;
}

/** The layers of the component, nested instances open to their own layers. */
function buildRows(document: Document, component: Component, node: Node, byPath: Map<string, ResolvedInstanceNode>, expanded: ReadonlySet<string>): TreeRow[] {
  const rows: TreeRow[] = [];
  const walk = (owner: Component, parentId: string | null, path: string[], key: string[], depth: number, seen: ReadonlySet<string>) => {
    for (const layer of owner.nodes) {
      if ((layer.parent_id?.value ?? null) !== parentId) continue;
      const layerPath = [...path, layer.id.value];
      const layerKey = layer.kind === "instance" ? [...key, layer.id.value] : key;
      const expandable = layer.kind === "instance" && Boolean(chosenComponentId(owner, layer, node.overrides, document.components));
      rows.push({ path: layerPath, parent: path.length > 0 ? path.join("/") : null, key: [...layerKey, layer.id.value], component: owner, template: layer, resolved: byPath.get([...layerKey, layer.id.value].join("/")), depth, expandable });
      if (expandable && expanded.has(layerPath.join("/"))) {
        const chosen = document.components.find((item) => item.id.value === chosenComponentId(owner, layer, node.overrides, document.components));
        if (chosen && !seen.has(chosen.id.value)) {
          // The chosen component's root has no parent, as on the top level.
          walk(chosen, null, layerPath, layerKey, depth + 1, new Set([...seen, chosen.id.value]));
        }
      } else if (!expandable) {
        walk(owner, layer.id.value, layerPath, layerKey, depth + 1, seen);
      }
    }
  };
  walk(component, null, [], [], 0, new Set([component.id.value]));
  return rows;
}

const prefixOf = (row: TreeRow): string => row.key.slice(0, -1).join("/");

/** Every instance path that is open: all of them, less the collapsed ones. */
function rowsExpanded(document: Document, component: Component, node: Node, collapsed: ReadonlySet<string>): string[] {
  const open: string[] = [];
  const walk = (owner: Component, parentId: string | null, path: string[], seen: ReadonlySet<string>) => {
    for (const layer of owner.nodes) {
      if ((layer.parent_id?.value ?? null) !== parentId) continue;
      const layerPath = [...path, layer.id.value];
      const chosen = layer.kind === "instance" ? chosenComponentId(owner, layer, node.overrides, document.components) : undefined;
      if (chosen && !collapsed.has(layerPath.join("/")) && !seen.has(chosen)) {
        open.push(layerPath.join("/"));
        const target = document.components.find((item) => item.id.value === chosen);
        if (target) walk(target, null, layerPath, new Set([...seen, chosen]));
      } else {
        walk(owner, layer.id.value, layerPath, seen);
      }
    }
  };
  walk(component, null, [], new Set([component.id.value]));
  return open;
}
const has = (overrides: Node["overrides"], key: string): boolean => Object.prototype.hasOwnProperty.call(overrides, key);
/** Every key that can hold this value on the instance: the main layer of a component has two spellings. */
const spellings = (row: TreeRow, suffix: string): string[] => {
  const prefix = prefixOf(row);
  return lookKeySpellings(row.component, row.template.id.value, suffix).map((key) => (prefix ? `${prefix}/${key}` : key));
};
/** The key of a value of a layer: the one the instance holds already, or else the one its component allows. */
const keyOn = (overrides: Node["overrides"], row: TreeRow, suffix: string): string => {
  const prefix = prefixOf(row);
  const key = lookKeyFor(row.component, row.template.id.value, suffix);
  return spellings(row, suffix).find((held) => has(overrides, held)) ?? (prefix ? `${prefix}/${key}` : key);
};
/** Whether an override belongs to this layer or, for an instance, to a layer inside it. */
const isOf = (row: TreeRow, key: string): boolean => {
  const own = row.key.join("/");
  if (key.startsWith(`${own}.`) || key.startsWith(`${own}/`)) return true;
  if (row.template.id.value !== row.component.root_node_id.value) return false;
  const prefix = prefixOf(row);
  if (prefix && !key.startsWith(`${prefix}/`)) return false;
  const last = prefix ? key.slice(prefix.length + 1) : key;
  const parsed = last.includes("/") ? null : parsePropertyPath(row.component, last);
  return parsed?.ok === true && parsed.targetNodeId.value === row.template.id.value;
};

const TEXT_SIZE_KEYS: readonly string[] = ["text.font_size", "text.align", "text.line_height", "text.letter_spacing", "text.language"];

/** The layer a person chose last on each instance: the panel remounts when a panel opens over it, and the choice stays. Keyed by the node itself, so a fresh document starts fresh. */
const chosenLayer = new WeakMap<object, string>();

/** The path of a row in the component that took the place of `from`: from an instance on, the layers are those of a component inside and stay. */
function pathIn(from: Component, path: string, to: Component): string | null {
  const ids = path.split("/");
  const inner = ids.findIndex((id) => from.nodes.find((layer) => layer.id.value === id)?.kind === "instance");
  const own = inner < 0 ? ids : ids.slice(0, inner + 1);
  const there = own.map((id) => matchLayer(from, id, to));
  return there.includes(null) ? null : [...there, ...ids.slice(own.length)].join("/");
}

interface GroupPanel {
  idPrefix: string;
  disabled: boolean;
  /** The one section whose note is said aloud: every section that is off shows and describes it, one says it. */
  spoken: string | undefined;
  pushKeysFor: (suffixes: readonly string[]) => string[];
  onPushSection: InstanceLookPanelProps["onPushSection"];
}

/**
 * A group of the chosen layer: a heading, the not-allowed note under it, and the controls linked to it. It stands
 * outside the panel: made inside it, every drawing of the panel made new fields and took away what was being typed.
 */
const LookGroup: React.FC<{ panel: GroupPanel; id: string; heading: string; off: boolean; push?: readonly string[]; children: React.ReactNode }> = ({ panel, id, heading, off, push, children }) => {
  const { t } = useI18n();
  const { idPrefix, disabled, onPushSection, spoken } = panel;
  const pushKeys = push ? panel.pushKeysFor(push) : [];
  return (
    <div className="lh-instance-look-group" data-group={id}>
      <h3 className="lh-inspector-heading" id={`${idPrefix}-group-${id}`}>
        {heading}
        {onPushSection && pushKeys.length > 0 ? (
          <button type="button" className="lh-inspector-button lh-surface-quiet" data-testid={`inst-push-section-${id}`} disabled={disabled} onClick={() => onPushSection(pushKeys)}>
            {t("instPush.pushSection", { section: heading })}
          </button>
        ) : null}
      </h3>
      {off ? <p id={`${idPrefix}-hint-${id}`} className="lh-inspector-hint" {...(spoken === id ? { role: "status" } : {})}>{t("instLook.notAllowed")}</p> : null}
      <div {...(off ? { role: "group", "aria-describedby": `${idPrefix}-hint-${id}` } : {})}>{children}</div>
    </div>
  );
};

export const InstanceLookPanel: React.FC<InstanceLookPanelProps> = ({
  document,
  component,
  node,
  disabled,
  assets = [],
  onSet,
  onSetMany,
  onReset,
  onError,
  onReplacePicture,
  onPushSection,
}) => {
  const { t } = useI18n();
  const idPrefix = React.useId();
  const resolved = React.useMemo(() => resolveInstance(document, node), [document, node]);
  const byPath = React.useMemo(() => resolvedByPath(document, node, resolved), [document, node, resolved]);
  const [collapsed, setCollapsed] = React.useState<ReadonlySet<string>>(() => new Set());
  const [selected, setSelected] = React.useState<string | null>(() => chosenLayer.get(node) ?? null);
  // Every change of the document makes a new node object: carry the choice along with it.
  // Another variant or component has layers of its own: the choice goes to the one that stands in the same place.
  const previous = React.useRef({ node, component });
  React.useEffect(() => {
    const before = previous.current;
    if (before.node === node && before.component === component) return;
    previous.current = { node, component };
    const remembered = chosenLayer.get(before.node);
    if (!remembered) return;
    const swapped = before.node.id.value === node.id.value && before.component.id.value !== component.id.value;
    const chosen = swapped ? pathIn(before.component, remembered, component) : remembered;
    if (chosen === null) return setSelected(null);
    chosenLayer.set(node, chosen);
    setSelected(chosen);
  }, [node, component]);
  const [scrollTop, setScrollTop] = React.useState(0);
  // The row height, measured from a drawn row: a touch screen asks for more than the desk default.
  const [rowH, setRowH] = React.useState(28);
  const pictureInput = React.useRef<HTMLInputElement>(null);
  const listRef = React.useRef<HTMLDivElement>(null);
  const focusPending = React.useRef(false);

  const rows = React.useMemo(
    () => buildRows(document, component, node, byPath, new Set(rowsExpanded(document, component, node, collapsed))),
    [document, component, node, byPath, collapsed],
  );
  const fullKey = (row: TreeRow, suffix: string): string => keyOn(node.overrides, row, suffix);
  const heldKeys = (row: TreeRow, suffixes: readonly string[]): string[] =>
    suffixes.flatMap((suffix) => spellings(row, suffix)).filter((key) => has(node.overrides, key));
  const changed = (row: TreeRow): boolean => Object.keys(node.overrides).some((key) => isOf(row, key));
  const selectedRow = rows.find((row) => row.path.join("/") === selected) ?? rows[0] ?? null;

  // The step from one row to the next is the row height plus the gap between rows.
  const step = rowH + 2;
  const windowed = rows.length > 40;
  const start = windowed ? Math.max(0, Math.floor(scrollTop / step) - 4) : 0;
  const end = windowed ? Math.min(rows.length, start + Math.ceil(280 / step) + 8) : rows.length;

  const selectRow = (row: TreeRow) => {
    chosenLayer.set(node, row.path.join("/"));
    setSelected(row.path.join("/"));
  };
  const toggleRow = (row: TreeRow) => {
    setCollapsed((current) => {
      const next = new Set(current);
      if (next.has(row.path.join("/"))) next.delete(row.path.join("/"));
      else next.add(row.path.join("/"));
      return next;
    });
  };
  const move = (next: number) => {
    const row = rows[Math.max(0, Math.min(rows.length - 1, next))];
    if (!row) return;
    focusPending.current = true;
    selectRow(row);
  };
  // After a keyboard move: scroll the list to the row first, then focus it, so the focus is never lost.
  // The row may not be drawn yet; scroll and let this effect run again once the window draws it.
  React.useEffect(() => {
    if (!focusPending.current) return;
    const row = selectedRow;
    if (!row) return;
    const container = listRef.current;
    const target = container?.querySelector<HTMLElement>(`[data-path="${row.path.join("/")}"]`);
    if (!target) {
      if (windowed && container) {
        const top = rows.indexOf(row) * step;
        const height = container.clientHeight || 280;
        if (top < scrollTop) setScrollTop(top);
        else if (top + step > scrollTop + height) setScrollTop(top + step - height);
        else setScrollTop(top);
      }
      return;
    }
    focusPending.current = false;
    // Focusing must never scroll the shell: the tree scrolls itself.
    target.focus({ preventScroll: true });
  }, [selected, rows, windowed, step, scrollTop, selectedRow]);
  const onKeyDown = (event: React.KeyboardEvent<HTMLDivElement>) => {
    if (selectedRow === null) return;
    const index = rows.indexOf(selectedRow);
    if (event.key === "ArrowDown") { event.preventDefault(); move(index + 1); }
    else if (event.key === "ArrowUp") { event.preventDefault(); move(index - 1); }
    else if (event.key === "Home") { event.preventDefault(); move(0); }
    else if (event.key === "End") { event.preventDefault(); move(rows.length - 1); }
    else if (event.key === "ArrowRight") {
      event.preventDefault();
      if (selectedRow.expandable && collapsed.has(selectedRow.path.join("/"))) {
        focusPending.current = true;
        toggleRow(selectedRow);
      } else if (rows[index + 1] && rows[index + 1]!.depth > selectedRow.depth) move(index + 1);
    } else if (event.key === "ArrowLeft") {
      event.preventDefault();
      if (selectedRow.expandable && !collapsed.has(selectedRow.path.join("/"))) {
        focusPending.current = true;
        toggleRow(selectedRow);
      } else if (selectedRow.parent) {
        const parent = rows.find((row) => row.path.join("/") === selectedRow.parent);
        if (parent) move(rows.indexOf(parent));
      }
    } else if (event.key === "Enter" || event.key === " ") { event.preventDefault(); selectRow(selectedRow); }
  };

  const resetRow = (row: TreeRow) => {
    const keys = Object.keys(node.overrides).filter((key) => isOf(row, key));
    if (keys.length > 0) onReset(keys);
  };

  const sections = selectedRow ? lookSectionsForLayer(selectedRow.component, selectedRow.template.id.value) : [];
  const sectionById = (id: string) => sections.find((section) => section.id === id);
  // The layer as the instance shows it: its color and its text style as a token gives them in the modes of its place.
  const drawn = React.useMemo(() => {
    const seen = selectedRow?.resolved;
    if (!seen) return selectedRow?.template;
    const { node: own, effective_paint: paint, effective_typography: style } = seen;
    const shown: Node = { ...own, paint, ...(own.text && style ? { text: { ...own.text, font_size: style.font_size } } : {}) };
    keepModes(own, shown);
    return shown;
  }, [selectedRow?.resolved, selectedRow?.template]);
  const sectionChanged = (suffixes: readonly string[]) =>
    selectedRow !== null && suffixes.some((suffix) => Object.prototype.hasOwnProperty.call(node.overrides, fullKey(selectedRow, suffix)));
  const resetSection = (suffixes: readonly string[]) => {
    if (!selectedRow) return;
    const keys = heldKeys(selectedRow, suffixes);
    if (keys.length > 0) onReset(keys);
  };
  /** A property of the component that drives this section: its name stands, no second way to set it. */
  const drivenBy = (gate: string): string | undefined =>
    selectedRow?.component.properties?.find((property) => propertyTargets(property).includes(gate))?.name;
  const setList = (list: "fills" | "strokes" | "shadows", value: readonly unknown[]) => {
    if (selectedRow) onSet(fullKey(selectedRow, `surface.${list}`), [...value]);
  };
  const setBlur = (blurs: readonly BlurEffect[]) => {
    if (!selectedRow) return;
    const entries: Array<readonly [string, unknown]> = [[fullKey(selectedRow, "surface.blur"), blurs[0] ?? null]];
    if (blurs.length > 1) entries.push([fullKey(selectedRow, "surface.more_blur"), [...blurs.slice(1)]]);
    else if (Object.prototype.hasOwnProperty.call(node.overrides, fullKey(selectedRow, "surface.more_blur"))) {
      entries.push([fullKey(selectedRow, "surface.more_blur"), []]);
    }
    onSetMany(entries);
  };
  /** A lock or a missing allow-list entry switches off one list only; the others keep working. */
  const suffixLocked = (suffix: string) =>
    selectedRow !== null && lookKeySpellings(selectedRow.component, selectedRow.template.id.value, suffix).some((key) => (selectedRow.component.locked_overrides ?? []).includes(key));
  /** The values of a text besides its words are allowed one by one: a component may allow the alignment alone. */
  const mayText = (suffix: string): boolean => selectedRow !== null && lookKeyEditable(selectedRow.component, selectedRow.template.id.value, suffix);
  /** As for a text of the page: only for letters that need these fonts, or once a language is set. */
  const offersLanguage = drawn?.kind === "text" && (needsCjkFont(drawn.text?.characters ?? "") || textLanguageOf(drawn.text) !== undefined);
  const paintAllowed = sectionById("fill")?.allowed ?? false;
  const listOff = {
    fills: !paintAllowed || suffixLocked("paint") || suffixLocked("surface.fills"),
    strokes: !paintAllowed || suffixLocked("surface.strokes"),
    shadows: !paintAllowed || suffixLocked("surface.shadows"),
  };
  // The sections that are off, in the order they stand in: the first says the note aloud.
  const text = drawn?.kind === "text";
  const surfaceShown = Boolean(sectionById("fill") || sectionById("stroke") || sectionById("effects"));
  const spoken = ([
    ["text", text && !sectionById("text")?.editable],
    ["text-size", text && !TEXT_SIZE_KEYS.every((key) => (key === "text.language" && !offersLanguage) || mayText(key))],
    ["fills", surfaceShown && listOff.fills],
    ["strokes", surfaceShown && listOff.strokes],
    ["shadows", surfaceShown && listOff.shadows],
    ["blur", !sectionById("effects")?.editable],
    ["style", !(text ? sectionById("textStyle") : sectionById("fill"))?.editable],
    ["picture", drawn?.kind === "image" && !sectionById("picture")?.editable],
    ["shown", Boolean(sectionById("shown")) && !sectionById("shown")?.editable],
  ] as const).find(([, off]) => off)?.[0];
  const listHint = (list: "fills" | "strokes" | "shadows") =>
    listOff[list] ? { id: `${idPrefix}-hint-${list}`, text: t("instLook.notAllowed"), spoken: spoken === list } : undefined;
  /** A changed list stands inside its own section and resets only its own values. */
  const listNote = (suffixes: readonly string[]) => {
    if (!selectedRow || !suffixes.some((suffix) => Object.prototype.hasOwnProperty.call(node.overrides, fullKey(selectedRow, suffix)))) return undefined;
    const isList = suffixes.some((suffix) => (suffix.startsWith("surface.") || suffix === "paint") && Object.prototype.hasOwnProperty.call(node.overrides, fullKey(selectedRow, suffix)));
    return (
      <p className="lh-inspector-hint">
        {t(isList ? "instLook.noLongerFollows" : "instLook.noLongerFollowsValue")}{" "}
        <button type="button" className="lh-inspector-button lh-surface-quiet" disabled={disabled} onClick={() => resetSection(suffixes)}>
          {t("instLook.resetSection")}
        </button>
      </p>
    );
  };
  /** The keys of this section that this instance has changed, for the push button. */
  const pushKeysFor = (suffixes: readonly string[]): string[] =>
    selectedRow ? heldKeys(selectedRow, suffixes) : [];
  const ofGroup: GroupPanel = { idPrefix, disabled, spoken, pushKeysFor, onPushSection };
  /** Allow-list values of the chosen layer that no section covers: they stand here, as before. */
  const leftoverKeys = React.useMemo(() => {
    if (!selectedRow) return [] as string[];
    const covered = new Set<string>();
    for (const section of sections) for (const suffix of section.keys) covered.add(suffix);
    covered.add("paint");
    const driven = new Set(
      (selectedRow.component.properties ?? []).flatMap((property) =>
        propertyTargets(property).flatMap((target) => {
          const keys = directKeys(selectedRow.component, target);
          return [...keys.value, ...keys.bound];
        }),
      ),
    );
    const prefix = `${selectedRow.key.join("/")}.`;
    // A key whose first part is no layer id names the root layer itself: `paint`, `token_bindings.fill`.
    const layerIds = new Set(selectedRow.component.nodes.map((layer) => layer.id.value));
    const isBareRootKey = (key: string) => !layerIds.has(key.split(/[./]/)[0]!);
    const isRoot = selectedRow.template.id.value === selectedRow.component.root_node_id.value;
    return (selectedRow.component.overrides_whitelist ?? []).filter((key) =>
      ((isRoot && isBareRootKey(key) && !covered.has(key)) || (key.startsWith(prefix) && !covered.has(key.slice(prefix.length)))) &&
      (!driven.has(key) || Object.prototype.hasOwnProperty.call(node.overrides, key)),
    );
  }, [selectedRow, sections, node.overrides]);
  /** A style writes the keys it covers, so a lock on one of them keeps the select off. */
  const styleLocked = (suffixes: readonly string[]): boolean =>
    selectedRow !== null && suffixes.some((suffix) => lookKeySpellings(selectedRow.component, selectedRow.template.id.value, suffix).some((key) => (selectedRow.component.locked_overrides ?? []).includes(key)));
  const followsNote = (suffixes: readonly string[], isList = true) =>
    sectionChanged(suffixes) ? (
      <p className="lh-inspector-hint">
        {t(isList ? "instLook.noLongerFollows" : "instLook.noLongerFollowsValue")}{" "}
        <button type="button" className="lh-inspector-button lh-surface-quiet" disabled={disabled} onClick={() => resetSection(suffixes)}>
          {t("instLook.resetSection")}
        </button>
      </p>
    ) : null;

  return (
    <div className="lh-instance-look" data-testid="instance-look">
      <InspectorSection id="instance-look" title={t("instLook.title")} open>
        <p className="lh-inspector-hint">{t("instLook.hint")}</p>
        <div className="lh-inspector-token-row lh-inspector-subhead">
          {/* Also at none: the row keeps its height, and an empty one looks like something missing. */}
          <span className="lh-inspector-group-label">{t("instInsp.overrides", { active: Object.keys(node.overrides).length })}</span>
          {Object.keys(node.overrides).length > 0 ? (
            <button
              type="button"
              className="lh-inspector-button lh-surface-quiet"
              disabled={disabled}
              title={t("instInsp.resetAll")}
              aria-label={t("instInsp.resetAll")}
              onClick={() => onReset(Object.keys(node.overrides))}
            >
              {t("instInsp.reset")}
            </button>
          ) : null}
        </div>
        <div
          ref={listRef}
          className="lh-look-tree"
          role="tree"
          aria-label={t("instLook.title")}
          onKeyDown={onKeyDown}
          onScroll={(event) => setScrollTop(event.currentTarget.scrollTop)}
          data-testid="instance-look-tree"
        >
          <div>
            {windowed && start > 0 ? <div style={{ height: start * step }} aria-hidden="true" /> : null}
            {rows.slice(start, end).map((row, offset) => {
              const isChanged = changed(row);
              const isSelected = selectedRow?.path.join("/") === row.path.join("/");
              const isCollapsed = collapsed.has(row.path.join("/"));
              return (
                <div
                  key={row.path.join("/")}
                  ref={offset === 0 ? (element) => {
                    if (element && element.offsetHeight > 0 && element.offsetHeight !== rowH) setRowH(element.offsetHeight);
                  } : undefined}
                  className="lh-look-row"
                  role="treeitem"
                  tabIndex={isSelected ? 0 : -1}
                  aria-level={row.depth + 1}
                  aria-expanded={row.expandable ? !isCollapsed : undefined}
                  aria-selected={isSelected}
                  aria-label={`${layerLabel(row.template.name)}${isChanged ? `, ${t("instLook.changed")}` : ""}`}
                  data-path={row.path.join("/")}
                  data-changed={isChanged || undefined}
                  style={{ paddingLeft: 8 + row.depth * 16 }}
                  onClick={() => selectRow(row)}
                >
                  {row.expandable ? (
                    <span
                      className="lh-look-chevron"
                      aria-hidden="true"
                      data-look-expand={row.path.join("/")}
                      onClick={(event) => {
                        event.stopPropagation();
                        toggleRow(row);
                      }}
                    >
                      {isCollapsed ? <ChevronRight size={14} /> : <ChevronDown size={14} />}
                    </span>
                  ) : null}
                  {isChanged ? <span className="lh-look-dot" aria-hidden="true" /> : null}
                  <NodeKindIcon kind={pictureKind(row.template)} />
                  <span>{layerLabel(row.template.name)}</span>
                </div>
              );
            })}
            {windowed && end < rows.length ? <div style={{ height: (rows.length - end) * step }} aria-hidden="true" /> : null}
          </div>
        </div>

        {selectedRow && drawn ? (
          <div data-testid="instance-look-layer" data-path={selectedRow.path.join("/")}>
            <div className="lh-inspector-token-row">
              <strong>{layerLabel(selectedRow.template.name)}</strong>
              <button type="button" className="lh-inspector-button lh-surface-quiet" disabled={disabled || !changed(selectedRow)} onClick={() => resetRow(selectedRow)}>
                {t("instLook.resetLayer")}
              </button>
            </div>

            {drawn.kind === "text" && (
              <LookGroup panel={ofGroup} id="text" heading={t("instLook.text")} push={["text.characters"]} off={!sectionById("text")?.editable}>
              <fieldset disabled={disabled || !sectionById("text")?.editable} className="lh-surface-group">
                {drivenBy("text.characters") ? (
                  <p className="lh-inspector-hint">{t("instLook.drivenBy", { name: drivenBy("text.characters")! })}</p>
                ) : (
                  <div className="lh-inspector-row">
                    <label htmlFor={`${idPrefix}-chars`}>{t("instLook.characters")}</label>
                    <TextOverrideField
                      id={`${idPrefix}-chars`}
                      value={typeof node.overrides[fullKey(selectedRow, "text.characters")] === "string" ? (node.overrides[fullKey(selectedRow, "text.characters")] as string) : (drawn.text?.characters ?? "")}
                      overridden={Object.prototype.hasOwnProperty.call(node.overrides, fullKey(selectedRow, "text.characters"))}
                      placeholder={t("instLook.inheritedText")}
                      disabled={disabled}
                      onCommit={(value) => onSet(fullKey(selectedRow, "text.characters"), value)}
                      onClear={() => onReset([fullKey(selectedRow, "text.characters")])}
                    />
                  </div>
                )}
              </fieldset>
              </LookGroup>
            )}
            {drawn.kind === "text" && (
              <LookGroup panel={ofGroup} id="text-size" heading={t("instLook.textSize")} push={TEXT_SIZE_KEYS} off={!TEXT_SIZE_KEYS.every((key) => (key === "text.language" && !offersLanguage) || mayText(key))}>
              <fieldset disabled={disabled} className="lh-surface-group">
                <div className="lh-inspector-row">
                  <label htmlFor={`${idPrefix}-size`}>{t("instLook.fontSize")}</label>
                  <NumberField
                    id={`${idPrefix}-size`}
                    disabled={disabled || !mayText("text.font_size")}
                    min={1}
                    value={typeof node.overrides[fullKey(selectedRow, "text.font_size")] === "number" ? (node.overrides[fullKey(selectedRow, "text.font_size")] as number) : (drawn.text?.font_size ?? null)}
                    onCommit={(value) => onSet(fullKey(selectedRow, "text.font_size"), value)}
                  />
                </div>
                <div className="lh-inspector-row">
                  <label htmlFor={`${idPrefix}-align`}>{t("instLook.align")}</label>
                  <TextAlignSelect
                    id={`${idPrefix}-align`}
                    value={TEXT_ALIGNS.find((align) => align === node.overrides[fullKey(selectedRow, "text.align")]) ?? null}
                    disabled={disabled || !mayText("text.align")}
                    emptyLabel={t("instLook.inherited")}
                    onChange={(align) => (align ? onSet(fullKey(selectedRow, "text.align"), align) : onReset([fullKey(selectedRow, "text.align")]))}
                  />
                </div>
                <div className="lh-inspector-row">
                  <label htmlFor={`${idPrefix}-leading`}>{t("instLook.lineHeight")}</label>
                  <NumberField
                    id={`${idPrefix}-leading`}
                    disabled={disabled || !mayText("text.line_height")}
                    min={MIN_LINE_HEIGHT}
                    max={MAX_COORDINATE}
                    value={typeof node.overrides[fullKey(selectedRow, "text.line_height")] === "number" ? (node.overrides[fullKey(selectedRow, "text.line_height")] as number) : null}
                    onCommit={(value) => onSet(fullKey(selectedRow, "text.line_height"), value)}
                  />
                </div>
                <div className="lh-inspector-row">
                  <label htmlFor={`${idPrefix}-tracking`}>{t("instLook.letterSpacing")}</label>
                  <NumberField
                    id={`${idPrefix}-tracking`}
                    disabled={disabled || !mayText("text.letter_spacing")}
                    min={-MAX_COORDINATE}
                    max={MAX_COORDINATE}
                    value={typeof node.overrides[fullKey(selectedRow, "text.letter_spacing")] === "number" ? (node.overrides[fullKey(selectedRow, "text.letter_spacing")] as number) : null}
                    onCommit={(value) => onSet(fullKey(selectedRow, "text.letter_spacing"), value)}
                  />
                </div>
                {offersLanguage ? (
                  <div className="lh-inspector-row">
                    <label htmlFor={`${idPrefix}-language`}>{t("inspector.textLanguage")}</label>
                    <select
                      id={`${idPrefix}-language`}
                      className="lh-inspector-input"
                      disabled={disabled || !mayText("text.language")}
                      value={TEXT_LANGUAGES.find((tag) => tag === node.overrides[fullKey(selectedRow, "text.language")]) ?? ""}
                      onChange={(event) => (event.currentTarget.value ? onSet(fullKey(selectedRow, "text.language"), event.currentTarget.value) : onReset([fullKey(selectedRow, "text.language")]))}
                    >
                      <option value="">{t("instLook.inherited")}</option>
                      {TEXT_LANGUAGES.map((tag) => (
                        <option key={tag} value={tag}>
                          {t(`inspector.textLanguage.${tag}`)}
                        </option>
                      ))}
                    </select>
                  </div>
                ) : null}
              </fieldset>
              </LookGroup>
            )}

            {(sectionById("fill") || sectionById("stroke") || sectionById("effects")) && (
              <div className="lh-instance-look-surface" data-testid="instance-look-surface">
                {onPushSection && pushKeysFor(["paint", "surface.fills", "surface.strokes", "surface.shadows"]).length > 0 ? (
                  <button type="button" className="lh-inspector-button lh-surface-quiet" data-testid="inst-push-section-surface" disabled={disabled} onClick={() => onPushSection(pushKeysFor(["paint", "surface.fills", "surface.strokes", "surface.shadows"]))}>
                    {t("instPush.pushSection", { section: t("instPush.section.surface") })}
                  </button>
                ) : null}
                <SurfaceInspector
                  document={document}
                  node={drawn}
                  disabled={disabled}
                  assets={assets}
                  apply={() => true}
                  onError={onError}
                  override={{
                    setList,
                    listsOff: listOff,
                    hints: { fills: listHint("fills"), strokes: listHint("strokes"), shadows: listHint("shadows") },
                    listNotes: {
                      fills: listNote(["surface.fills", "paint"]),
                      strokes: listNote(["surface.strokes"]),
                      shadows: listNote(["surface.shadows"]),
                    },
                  }}
                  // While a list of fills is drawn, the base colour under it is not drawn, wherever the list comes from.
                  {...((drawn.surface?.fills?.length ?? 0) > 0 ? {} : { base: {
                    colour: drawn.paint?.kind === "solid" ? drawn.paint : null,
                    field: (
                      <div className={listOff.fills ? "lh-surface-off" : undefined} {...(listOff.fills ? { role: "group", "aria-describedby": `${idPrefix}-hint-fills` } : {})}>
                        <ColourField
                          name={t("instLook.plainColour")}
                          ariaLabel={t("instLook.plainColour")}
                          value={drawn.paint?.kind === "solid" ? drawn.paint : { r: 204, g: 204, b: 204, a: 255 }}
                          disabled={disabled || listOff.fills}
                          onChange={(color) => {
                            // The plain colour is the paint itself, as on a layer: it changes one value, never adds a row.
                            onSet(fullKey(selectedRow, "paint"), { solid: color });
                          }}
                        />
                      </div>
                    ),
                  } } )}
                />
              </div>
            )}

            <div data-testid="instance-look-effects" className="lh-instance-look-effects">
              <LookGroup panel={ofGroup} id="blur" heading={t("instLook.blur")} push={["surface.blur", "surface.more_blur", "effect_style"]} off={!sectionById("effects")?.editable}>
                <fieldset disabled={disabled || !sectionById("effects")?.editable} className="lh-surface-group">
                  <BlurRows
                    surface={cloneSurface(drawn.surface)}
                    behindToo={drawn.kind !== "text"}
                    disabled={disabled || !sectionById("effects")?.editable}
                    onInvalid={() => onError(t("instLook.blurInvalid"))}
                    onChange={(blurs) => { setBlur(blurs); return true; }}
                  />
                </fieldset>
                <div className="lh-inspector-row lh-inspector-row--wide">
                  <select
                    id={`${idPrefix}-effect-style`}
                    aria-labelledby={`${idPrefix}-group-blur`}
                    className="lh-inspector-input"
                    value={Object.prototype.hasOwnProperty.call(node.overrides, fullKey(selectedRow, "effect_style")) ? (node.overrides[fullKey(selectedRow, "effect_style")] === null ? "__none__" : (node.overrides[fullKey(selectedRow, "effect_style")] as string)) : "__component__"}
                    disabled={disabled || !sectionById("effects")?.editable || styleLocked(["surface.shadows", "surface.blur", "surface.more_blur"])}
                    onChange={(event) => {
                      const value = event.currentTarget.value;
                      if (value === "__component__") onReset([fullKey(selectedRow, "effect_style")]);
                      else if (value === "__none__") onSet(fullKey(selectedRow, "effect_style"), null);
                      else onSet(fullKey(selectedRow, "effect_style"), value);
                    }}
                  >
                    <option value="__component__">{t("instLook.asInComponent")}</option>
                    <option value="__none__">{t("instLook.noStyle")}</option>
                    {(document.styles ?? []).filter((style) => style.kind === "effects").map((style) => (
                      <option key={style.id.value} value={style.id.value}>{style.name}</option>
                    ))}
                  </select>
                </div>
                {followsNote(["effect_style"], false)}
              </LookGroup>
            </div>

            <div data-testid="instance-look-styles">
              <LookGroup panel={ofGroup} id="style" heading={t("instLook.style")} push={["style"]} off={!(drawn.kind === "text" ? sectionById("textStyle") : sectionById("fill"))?.editable}>
              <div className="lh-inspector-row lh-inspector-row--wide">
                <select
                  id={`${idPrefix}-style`}
                  aria-labelledby={`${idPrefix}-group-style`}
                  className="lh-inspector-input"
                  value={Object.prototype.hasOwnProperty.call(node.overrides, fullKey(selectedRow, "style")) ? (node.overrides[fullKey(selectedRow, "style")] === null ? "__none__" : (node.overrides[fullKey(selectedRow, "style")] as string)) : "__component__"}
                  disabled={disabled || !(drawn.kind === "text" ? sectionById("textStyle")?.editable : sectionById("fill")?.editable) || styleLocked(["surface.fills", "surface.strokes", "surface.shadows", "surface.blur", "surface.more_blur"])}
                  onChange={(event) => {
                    const value = event.currentTarget.value;
                    if (value === "__component__") onReset([fullKey(selectedRow, "style")]);
                    else if (value === "__none__") onSet(fullKey(selectedRow, "style"), null);
                    else onSet(fullKey(selectedRow, "style"), value);
                  }}
                >
                  <option value="__component__">{t("instLook.asInComponent")}</option>
                  <option value="__none__">{t("instLook.noStyle")}</option>
                  {(document.styles ?? []).filter((style) => style.kind === "appearance").map((style) => (
                    <option key={style.id.value} value={style.id.value}>{style.name}</option>
                  ))}
                </select>
              </div>

                {followsNote(["style"], false)}
              </LookGroup>
            </div>

            {drawn.kind === "image" && (
              <div data-testid="instance-look-picture">
              <LookGroup panel={ofGroup} id="picture" heading={t("instLook.picture")} push={["asset_ref"]} off={!sectionById("picture")?.editable}>
                <div className="lh-inspector-row">
                  <label htmlFor={`${idPrefix}-picture`}>{t("instLook.replacePicture")}</label>
                  <select
                    id={`${idPrefix}-picture`}
                    className="lh-inspector-input"
                    value={typeof node.overrides[fullKey(selectedRow, "asset_ref")] === "string" ? (node.overrides[fullKey(selectedRow, "asset_ref")] as string) : (drawn.asset_ref ?? "")}
                    disabled={disabled || !sectionById("picture")?.editable}
                    onChange={(event) => {
                      if (event.currentTarget.value) onSet(fullKey(selectedRow, "asset_ref"), event.currentTarget.value);
                    }}
                  >
                    <option value="">{t("instLook.inherited")}</option>
                    <AssetOptions document={document} assets={assets} />
                  </select>
                  {onReplacePicture ? (
                    <>
                      <button type="button" className="lh-inspector-button" disabled={disabled || !sectionById("picture")?.editable} onClick={() => pictureInput.current?.click()}>
                        {t("surface.image.replace")}
                      </button>
                      <input
                        ref={pictureInput}
                        type="file"
                        hidden
                        accept={PICTURE_ACCEPT}
                        aria-label={t("surface.image.replaceFile")}
                        data-testid="instance-replace-picture-input"
                        onChange={(event) => {
                          const file = event.currentTarget.files?.[0];
                          event.currentTarget.value = "";
                          if (file) void onReplacePicture(fullKey(selectedRow, "asset_ref"), file).then((result) => { if (!result.ok && result.error) onError(result.error); });
                        }}
                      />
                    </>
                  ) : null}
                </div>
                {followsNote(["asset_ref"])}
              </LookGroup>
              </div>
            )}

            {sectionById("shown") && (
              <div data-testid="instance-look-shown">
              <LookGroup panel={ofGroup} id="shown" heading={t("instLook.shown")} push={["visible"]} off={!sectionById("shown")?.editable}>
                <label className="lh-surface-check">
                  <input
                    type="checkbox"
                    aria-labelledby={`${idPrefix}-group-shown`}
                    checked={typeof node.overrides[fullKey(selectedRow, "visible")] === "boolean" ? (node.overrides[fullKey(selectedRow, "visible")] as boolean) : (drawn.visible ?? true)}
                    disabled={disabled || !sectionById("shown")?.editable}
                    onChange={(event) => onSet(fullKey(selectedRow, "visible"), event.currentTarget.checked)}
                  />
                  <span className="visually-hidden">{t("instLook.shown")}</span>
                </label>
              </LookGroup>
              </div>
            )}

            {leftoverKeys.length > 0 && (
              <div className="lh-inspector-rows" data-testid="instance-look-leftover">
                {leftoverKeys.map((key) => (
                  <InstanceWhitelistRow
                    key={key}
                    document={document}
                    component={selectedRow.component}
                    instanceId={node.id.value}
                    overrideKey={key}
                    value={node.overrides[key]}
                    overridden={Object.prototype.hasOwnProperty.call(node.overrides, key)}
                    drawn={selectedRow.resolved}
                    template={selectedRow.template}
                    disabled={disabled}
                    onSet={onSet}
                    onReset={(resetKey) => onReset([resetKey])}
                    onError={onError}
                  />
                ))}
              </div>
            )}
          </div>
        ) : null}
      </InspectorSection>
    </div>
  );
};
