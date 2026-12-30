import * as React from "react";
import { createPortal } from "react-dom";
import { Component as ComponentIcon, Plus, Search } from "lucide-react";
import { formatLocaleNumber, type LocaleId } from "../i18n/format.ts";
import { LocaleNumberInput, numberDraft } from "../components/LocaleNumberInput.tsx";
import {
  componentImpactReport,
  componentUsage,
  documentDependencyGraph,
  effectiveArtworkTheme,
  missingVariantCombinations,
  type ApplyResult,
  type CommandResult,
  type Component,
  type ComponentVariant,
  type Document,
  type Node,
  type PreviewResult,
  type VariantAxis,
  seenLayer,
  setOfComponent,
  findComponents,
  MAX_DESCRIPTION,
  MAX_KEYWORD,
  MAX_KEYWORDS,
  uniqueWords,
} from "@layouthero/core";
import { ComponentSetPanel } from "./ComponentSetPanel.tsx";
import { CombineVariantsDialog } from "./CombineVariantsDialog.tsx";
import { useStateOf } from "../components/useStateOf.ts";
import { useI18n } from "../i18n/index.ts";
import { pageWord } from "../i18n/shownName.ts";
import type { CanvasBatch, SceneBox } from "./types.ts";
import {
  addVariantCommand,
  createComponentFromNodeCommand,
  newComponentName,
  createInstanceCommand,
  overrideKeyLabel,
  retargetNestedInstanceCommand,
  updateComponentCommand,
  type ComponentCommandResult,
} from "./componentCommand.ts";
import { allowInstanceParagraphCommand, instancesMaySetParagraph } from "./textParagraphCommand.ts";
import { buildLongLabelOverride } from "./componentMatrix.ts";
import { ComponentMatrixSection } from "./ComponentMatrixSection.tsx";
import type { MatrixRenderLoader } from "./useMatrixRenders.ts";
import { LibraryAside } from "./LibraryAside.tsx";
import { LibraryEditor } from "./LibraryEditor.tsx";
import { LeftOutMark } from "../components/LeftOutNote.tsx";
import { dragSource } from "./libraryDrag.ts";
import { useComponentPictures } from "./useComponentPictures.ts";
import { SelectAllInstances } from "./SelectAllInstances.tsx";
import { DeleteComponentDialog, type DeleteComponentDialogProps } from "./DeleteComponentDialog.tsx";
import { createSeveralComponentsCommand, creatableSelection } from "./createSeveralComponents.ts";
import { InstanceMigrationPanel } from "./InstanceMigrationPanel.tsx";
import { Button } from "../components/Button.tsx";
import { ConfirmDialog } from "../components/ConfirmDialog.tsx";
import { ComponentPropertiesEditor, EditComponentButton } from "./ComponentSource.tsx";
import { removedFields, type RemovedField } from "./removedFields.ts";
import { ComponentDeprecationPanel } from "./ComponentDeprecationPanel.tsx";
import { LibraryDuplicatesPanel } from "./LibraryDuplicatesPanel.tsx";
import type { InsertOnCanvas } from "./newLayer.ts";
import { VariantRuleForm } from "./VariantRuleForm.tsx";
import { ComponentImpactPanel, impactIsEmpty } from "./ComponentImpactPanel.tsx";

export interface ComponentLibrarySectionProps {
  document: Document;
  pageId: string;
  selectedNode: Node | null;
  /** Every selected layer id, for creating several components at once. */
  selection?: readonly string[];
  onCommand: (batch: CanvasBatch) => CommandResult<ApplyResult>;
  onPreview?: (batch: CanvasBatch) => CommandResult<PreviewResult>;
  onSelectionChange?: (ids: string[]) => void;
  /** Selects the instances of a component; for another page, opens that page. */
  onSelectInstances?: (pageId: string, ids: string[]) => void;
  /** Applies a delete batch; the text says why it could not. */
  onDeleteComponent?: DeleteComponentDialogProps["onDelete"];
  /** P1-B-05: adds a new instance where it can be seen and covers nothing; answers what was wrong, or null. */
  onInsert?: InsertOnCanvas;
  /** Opens the components view, where every component stands as a card. */
  onSeeAllComponents?: () => void;
  /** The boxes drawn on the page: a component is as large as its layer is seen. */
  sceneNodes?: readonly SceneBox[] | null;
  report: (message: string, isError: boolean) => void;
  /** The component that is open at first; without it the first one. */
  initialComponentId?: string | null;
  /** The panel on the other side: with it a component that is opened has its details there, not under the cards. */
  asideHost?: HTMLElement | null;
  asideOpen?: boolean;
  onAside?: (open: boolean) => void;
  /** An example of the matrix was inserted: the details stay open for the next one. */
  onExample?: () => void;
  status?: React.ReactNode;
  panelId?: string;
  labelledById?: string;
  /** Renderer for the DS14 matrix previews (defaults to the canvas WASM renderer). */
  loadRenderer?: MatrixRenderLoader;
  assetUrls?: Readonly<Record<string, string>>;
}

function paintToHex(paint: Node["paint"]): string {
  if (paint.kind !== "solid") return "#3b82f6";
  return "#" + [paint.r, paint.g, paint.b].map((c) => Math.max(0, Math.min(255, Math.round(c))).toString(16).padStart(2, "0")).join("");
}

/** The root's padding when all four sides agree; empty when they differ or there is no auto layout. */
function uniformPadding(node: Node | undefined, locale: LocaleId): string {
  if (!node || node.layout.kind === "none") return "";
  const { top, right, bottom, left } = node.layout.padding;
  return top === right && top === bottom && top === left ? formatLocaleNumber(top, locale) : "";
}

export const ComponentLibrarySection: React.FC<ComponentLibrarySectionProps> = ({
  document,
  pageId,
  selectedNode,
  selection = [],
  onCommand,
  onPreview,
  onSelectionChange,
  onSelectInstances,
  onDeleteComponent,
  onInsert,
  onSeeAllComponents,
  sceneNodes,
  report,
  initialComponentId = null,
  asideHost = null,
  asideOpen = false,
  onAside,
  onExample,
  status,
  panelId,
  labelledById,
  loadRenderer,
  assetUrls,
}) => {
  const { t, tCount, locale } = useI18n();
  const idPrefix = React.useId();
  const [deleting, setDeleting] = React.useState<Component | null>(null);
  const [search, setSearch] = React.useState("");
  const [groupFilter, setGroupFilter] = React.useState("all");
  const [selectedCompId, setSelectedCompId] = React.useState<string | null>(
    initialComponentId ?? document.components[0]?.id.value ?? null,
  );
  const [newCompName, setNewCompName] = React.useState("");
  const [newCompGroup, setNewCompGroup] = React.useState("");

  // Variant axis editor state (Screen 48)
  const [axisName, setAxisName] = React.useState("state");
  const [axisValues, setAxisValues] = React.useState("default, hover, disabled");
  const [axisDefault, setAxisDefault] = React.useState("default");

  // UX11 variant quick-add state
  const [variantName, setVariantName] = React.useState("");
  const [variantToken, setVariantToken] = React.useState("");
  const [variantHex, setVariantHex] = React.useState("#e2e8f0");
  const [lastPreviewDiff, setLastPreviewDiff] = React.useState<string | null>(null);

  const selectedComp =
    (selectedCompId
      ? document.components.find((c) => c.id.value === selectedCompId)
      : undefined) ??
    document.components[0] ??
    null;

  // Master edit state. What is typed belongs to the value it stands in for: another component, or another value from
  // outside, starts it again.
  const masterId = selectedComp?.id.value;
  const masterRoot = selectedComp?.nodes.find((n) => n.id.value === selectedComp.root_node_id.value);
  const master = {
    name: selectedComp?.name ?? "",
    group: selectedComp?.group ?? "",
    description: selectedComp?.description ?? "",
    words: (selectedComp?.keywords ?? []).join(", "),
    hex: masterRoot ? paintToHex(masterRoot.paint) : "#3b82f6",
    token: masterRoot?.token_bindings?.fill?.value ?? "",
    padding: uniformPadding(masterRoot, locale),
  };
  const [masterName, setMasterName] = useStateOf(`${masterId} ${master.name}`, master.name);
  const [masterGroup, setMasterGroup] = useStateOf(`${masterId} ${master.group}`, master.group);
  const [masterDescription, setMasterDescription] = useStateOf(`${masterId} ${master.description}`, master.description);
  const [masterWords, setMasterWords] = useStateOf(`${masterId} ${master.words}`, master.words);
  const [masterFillHex, setMasterFillHex] = useStateOf(`${masterId} ${master.hex}`, master.hex);
  const [masterFillToken, setMasterFillToken] = useStateOf(`${masterId} ${master.token}`, master.token);
  const [masterPadding, setMasterPadding] = useStateOf(`${masterId} ${master.padding}`, master.padding);
  const [impactAck, setImpactAck] = useStateOf(masterId, false);

  const groups = React.useMemo(() => {
    const set = new Set<string>();
    for (const c of document.components) {
      if (c.group) set.add(c.group);
    }
    return [...set].sort();
  }, [document.components]);
  // Components without a group are a choice too: they are what the list shows besides the groups.
  const canFilter = groups.length > 1 || (groups.length === 1 && document.components.some((c) => !c.group));
  const shownGroup = canFilter && groups.includes(groupFilter) ? groupFilter : "all";

  const filteredComponents = React.useMemo(() => {
    const inGroup = document.components.filter((c) => shownGroup === "all" || (c.group ?? "") === shownGroup);
    // Without a query the list keeps the order of the document; with one the best match comes first.
    return search.trim() ? findComponents(inGroup, search).map((found) => found.component) : inGroup;
  }, [document.components, shownGroup, search]);

  const pictures = useComponentPictures({ document, loadRenderer, assetUrls });

  const depGraph = React.useMemo(() => documentDependencyGraph(document), [document]);

  const runCompCommand = React.useCallback(
    (built: ComponentCommandResult, successMsg: string, inserted?: Component): boolean => {
      if (!built.ok) {
        report(built.message, true);
        return false;
      }
      if (onPreview) {
        const preview = onPreview(built.batch);
        if (!preview.ok) {
          report(preview.error.message, true);
          return false;
        }
        const affected = preview.value.diff.affected_instance_ids?.length ?? 0;
        // A new instance reaches nothing but itself.
        if (affected > 0 && !inserted) {
          setLastPreviewDiff(t("complib.msg.propagation", { count: affected }));
        } else {
          setLastPreviewDiff(null);
        }
      }
      const root = inserted?.nodes.find((node) => node.id.value === inserted.root_node_id.value);
      if (inserted && root && onInsert) {
        const fault = onInsert(built.batch, seenLayer(document, root).geometry, inserted.name);
        if (fault !== null) {
          report(fault, true);
          return false;
        }
      } else {
        const applied = onCommand(built.batch);
        if (!applied.ok) {
          report(applied.error.message, true);
          return false;
        }
        if (inserted && built.instanceId) onSelectionChange?.([built.instanceId]);
      }
      report(successMsg, false);
      return true;
    },
    [onCommand, onInsert, onPreview, onSelectionChange, report, t],
  );

  const handleCreateComponent = (e: React.FormEvent) => {
    e.preventDefault();
    if (!selectedNode) {
      report(t("complib.msg.selectLayer"), true);
      return;
    }
    const name = newCompName || newComponentName(selectedNode.name, new Set(document.components.map((component) => component.name)));
    const built = createComponentFromNodeCommand({
      document,
      pageId,
      sourceNodeId: selectedNode.id.value,
      drawn: sceneNodes?.find((box) => box.id === selectedNode.id.value),
      name,
      group: newCompGroup || null,
    });
    if (runCompCommand(built, t("complib.msg.created", { name })) && built.ok && built.componentId) {
      setSelectedCompId(built.componentId);
      onAside?.(true);
      setNewCompName("");
    }
  };

  const creatable = creatableSelection(document, pageId, selection);
  const handleCreateSeveral = () => {
    const built = createSeveralComponentsCommand({
      document,
      pageId,
      nodeIds: creatable,
      group: newCompGroup || null,
      drawnById: new Map(sceneNodes?.map((box) => [box.id, { width: box.width, height: box.height }]) ?? []),
    });
    if (!built.ok) {
      report(built.message, true);
      return;
    }
    if (runCompCommand(built, tCount("createSeveral.done", built.componentIds.length))) {
      const page = document.manifest.pages.find((item) => item.id.value === pageId);
      for (const skipped of built.skipped) {
        const name = page?.nodes.find((node) => node.id.value === skipped.id)?.name ?? skipped.id;
        report(skipped.reason === "instance" ? t("createSeveral.skippedInstance", { name }) : t("createSeveral.skippedInside", { name }), false);
      }
    }
  };

  const handleInsertInstance = (comp: Component) => {
    const built = createInstanceCommand({
      document,
      pageId,
      componentId: comp.id.value,
    });
    runCompCommand(built, t("complib.msg.inserted", { name: comp.name }), comp);
  };

  const handleInsertMatrixExample = React.useCallback(
    (comp: Component, combination: Record<string, string>, longLabel: boolean): boolean => {
      const overrides = longLabel ? buildLongLabelOverride(comp) : null;
      const built = createInstanceCommand({
        document,
        pageId,
        componentId: comp.id.value,
        variant: combination,
        ...(longLabel ? { name: `${comp.name}${t("matrix.kindLong")}` } : {}),
        ...(overrides ? { overrides } : {}),
      });
      const inserted = runCompCommand(
        built,
        longLabel
          ? t("complib.msg.longLabel", { name: comp.name })
          : t("complib.msg.example", { name: comp.name }),
        comp,
      );
      if (inserted) onExample?.();
      return inserted;
    },
    [document, onExample, pageId, runCompCommand, t],
  );

  const handleAddVariant = (e: React.FormEvent) => {
    e.preventDefault();
    if (!selectedComp) return;
    const ok = runCompCommand(
      addVariantCommand({
        document,
        componentId: selectedComp.id.value,
        name: variantName,
        colour: variantToken ? { kind: "token", tokenId: variantToken } : { kind: "hex", hex: variantHex },
      }),
      t("complib.msg.variantAdded", { name: variantName.trim() }),
    );
    if (ok) setVariantName("");
  };

  const handleRetargetNested = (templateNodeId: string, targetComponentId: string) => {
    if (!selectedComp) return;
    const nodeName = selectedComp.nodes.find((n) => n.id.value === templateNodeId)?.name ?? templateNodeId;
    const target = document.components.find((c) => c.id.value === targetComponentId);
    runCompCommand(
      retargetNestedInstanceCommand({
        document,
        componentId: selectedComp.id.value,
        templateNodeId,
        targetComponentId,
      }),
      t("complib.msg.nestedRetargeted", { name: nodeName, target: target?.name ?? targetComponentId }),
    );
  };

  const handleAddAxis = (e: React.FormEvent) => {
    e.preventDefault();
    if (!selectedComp) return;
    const name = axisName.trim();
    const values = axisValues
      .split(",")
      .map((s) => s.trim())
      .filter((s) => s.length > 0);
    if (!name || values.length === 0) {
      report(t("complib.msg.axisRequired"), true);
      return;
    }
    const nextAxes: VariantAxis[] = [
      ...(selectedComp.variant_axes ?? []),
      {
        name,
        values,
        default_value: values.includes(axisDefault.trim()) ? axisDefault.trim() : values[0]!,
      },
    ];
    runCompCommand(
      updateComponentCommand({
        document,
        id: selectedComp.id.value,
        patch: { variant_axes: nextAxes },
      }),
      t("complib.msg.axisAdded", { name }),
    );
  };

  /** Set while removing an axis would drop variant choices instances made themselves. */
  const [axisToConfirm, setAxisToConfirm] = React.useState<RemovedField | null>(null);
  const requestRemoveAxis = (axis: string) => {
    if (!selectedComp) return;
    const without = { ...selectedComp, variant_axes: (selectedComp.variant_axes ?? []).filter((a) => a.name !== axis) };
    const field = removedFields(document, selectedComp, without).find((f) => f.kind === "variantAxis");
    if (field && field.instances.length > 0) setAxisToConfirm(field);
    else handleRemoveAxis(axis);
  };

  const handleRemoveAxis = (axisToRemove: string) => {
    if (!selectedComp) return;
    const nextAxes = (selectedComp.variant_axes ?? []).filter((a) => a.name !== axisToRemove);
    // Without the axis two variants can name the same combination; the one on the default value stays.
    const removed = (selectedComp.variant_axes ?? []).find((a) => a.name === axisToRemove);
    const onDefault = removed?.default_value ?? removed?.values[0];
    const byCombination = new Map<string, NonNullable<typeof selectedComp.variants>[number]>();
    for (const v of selectedComp.variants ?? []) {
      const combination = { ...v.combination };
      delete combination[axisToRemove];
      const key = JSON.stringify(Object.entries(combination).sort());
      if (!byCombination.has(key) || v.combination[axisToRemove] === onDefault) {
        byCombination.set(key, { combination, properties: v.properties });
      }
    }
    const nextVariants = [...byCombination.values()];
    const built = updateComponentCommand({
      document,
      id: selectedComp.id.value,
      patch: {
        variant_axes: nextAxes.length > 0 ? nextAxes : null,
        variants: nextAxes.length > 0 && nextVariants.length > 0 ? nextVariants : null,
      },
    });
    // Instances drop their own choice on the removed axis in the same undoable step.
    const dropped = (variant: Record<string, string>) => {
      const rest = { ...variant };
      delete rest[axisToRemove];
      return Object.keys(rest).length > 0 ? rest : null;
    };
    const uses = (node: Node) =>
      node.kind === "instance" &&
      node.component_ref?.value === selectedComp.id.value &&
      node.variant?.[axisToRemove] !== undefined;
    const pageOps: CanvasBatch["operations"] = document.manifest.pages.flatMap((page) =>
      page.nodes.filter(uses).map((node) => ({ kind: "UpdateNode" as const, id: node.id, patch: { variant: dropped(node.variant!) } })),
    );
    const nestedOps: CanvasBatch["operations"] = document.components.flatMap((component) => {
      const patches = component.nodes.filter(uses).map((node) => ({ id: node.id, patch: { variant: dropped(node.variant!) } }));
      return patches.length > 0 ? [{ kind: "UpdateComponent" as const, id: component.id, patch: { node_patches: patches } }] : [];
    });
    runCompCommand(
      built.ok ? { ok: true, batch: { ...built.batch, operations: [...pageOps, ...nestedOps, ...built.batch.operations] } } : built,
      t("complib.msg.axisRemoved", { name: axisToRemove }),
    );
  };

  const handleAddMissingCombinations = () => {
    if (!selectedComp) return;
    const missing = missingVariantCombinations(selectedComp);
    if (missing.length === 0) return;
    const nextVariants: ComponentVariant[] = [
      ...(selectedComp.variants ?? []),
      ...missing.map((combination) => ({ combination, properties: {} })),
    ];
    runCompCommand(
      updateComponentCommand({
        document,
        id: selectedComp.id.value,
        patch: { variants: nextVariants },
      }),
      t("complib.msg.combosAdded", { count: missing.length }),
    );
  };

  const handleUpdateMasterMeta = (e: React.FormEvent) => {
    e.preventDefault();
    if (!selectedComp) return;
    if (!impactIsEmpty(componentImpactReport(document, selectedComp.id)) && !impactAck) {
      report(t("complib.msg.confirmImpact"), true);
      return;
    }
    const rootNode = selectedComp.nodes.find((n) => n.id.value === selectedComp.root_node_id.value);
    const match = /^#([0-9a-fA-F]{2})([0-9a-fA-F]{2})([0-9a-fA-F]{2})$/.exec(masterFillHex.trim());
    const paintPatch =
      match && rootNode && masterFillHex.trim().toLowerCase() !== paintToHex(rootNode.paint)
        ? {
            paint: {
              kind: "solid" as const,
              r: Number.parseInt(match[1]!, 16),
              g: Number.parseInt(match[2]!, 16),
              b: Number.parseInt(match[3]!, 16),
              a: 255,
            },
          }
        : {};
    let tokenPatch: { token_bindings: Node["token_bindings"] | null } | Record<string, never> = {};
    if (rootNode && masterFillToken !== (rootNode.token_bindings?.fill?.value ?? "")) {
      const bindings = { ...(rootNode.token_bindings ?? {}) };
      if (masterFillToken === "") delete bindings.fill;
      else bindings.fill = { value: masterFillToken };
      tokenPatch = { token_bindings: Object.keys(bindings).length > 0 ? bindings : null };
    }
    let paddingPatch: { layout: Node["layout"] } | Record<string, never> = {};
    if (rootNode && rootNode.layout.kind !== "none" && masterPadding.trim() !== uniformPadding(rootNode, locale)) {
      const px = numberDraft(masterPadding, locale);
      if (masterPadding.trim() === "" || !Number.isFinite(px) || px < 0) {
        report(t("complib.msg.paddingInvalid"), true);
        return;
      }
      paddingPatch = { layout: { ...rootNode.layout, padding: { top: px, right: px, bottom: px, left: px } } };
    }
    const description = masterDescription.trim() || null;
    if (description !== null && [...description].length > MAX_DESCRIPTION) {
      report(t("complib.msg.descriptionLimit", { count: MAX_DESCRIPTION }), true);
      return;
    }
    const words = uniqueWords(masterWords.split(/[,\n]/).map((word) => word.trim()).filter(Boolean));
    if (words.length > MAX_KEYWORDS || words.some((word) => [...word].length > MAX_KEYWORD)) {
      report(t("complib.msg.keywordsLimit", { count: MAX_KEYWORDS, length: MAX_KEYWORD }), true);
      return;
    }
    // Named only when changed, so that a save of something else leaves a project without them as it was.
    const wordsPatch = {
      ...(description !== (selectedComp.description ?? null) ? { description } : {}),
      ...(JSON.stringify(words) !== JSON.stringify(selectedComp.keywords ?? []) ? { keywords: words.length ? words : null } : {}),
    };
    const rootPatch = { ...paintPatch, ...tokenPatch, ...paddingPatch };
    const nodePatches =
      Object.keys(rootPatch).length > 0
        ? [{ id: selectedComp.root_node_id, patch: { ...rootPatch } }]
        : undefined;
    runCompCommand(
      updateComponentCommand({
        document,
        id: selectedComp.id.value,
        patch: {
          name: masterName.trim() || selectedComp.name,
          group: masterGroup.trim() || null,
          ...wordsPatch,
          ...(nodePatches ? { node_patches: nodePatches } : {}),
        },
      }),
      t("complib.msg.masterUpdated", { name: masterName.trim() || selectedComp.name }),
    );
  };

  const [combining, setCombining] = React.useState(false);
  const inSet = selectedComp ? setOfComponent(document.component_sets, selectedComp.id.value) : null;
  const freeToCombine = document.components.filter((component) => !setOfComponent(document.component_sets, component.id.value));
  const missingCombos = selectedComp ? missingVariantCombinations(selectedComp) : [];
  const selectedUsage = selectedComp ? componentUsage(document, selectedComp.id) : null;

  const pagesOfUse = selectedUsage
    ? Object.entries(selectedUsage.count_by_page).map(([pg, cnt]) => `${pageWord(document.manifest.pages.find((page) => page.id.value === pg)?.name ?? pg)}: ${cnt}`)
    : [];
  const facts: [string, string][] = selectedComp && selectedUsage
    ? [
        [t("complib.group"), selectedComp.group ?? t("complib.none")],
        [
          t("complib.facts.instances"),
          pagesOfUse.length > 0
            ? `${selectedUsage.instance_ids.length} (${pagesOfUse.join(", ")})`
            : String(selectedUsage.instance_ids.length),
        ],
        [
          t("complib.facts.editable"),
          selectedComp.overrides_whitelist.map((k) => overrideKeyLabel(selectedComp, k)).join(", ") || t("complib.noneLower"),
        ],
        [
          t("complib.facts.tokens"),
          Object.entries(depGraph.tokens_to_components)
            .filter(([, comps]) => comps.includes(selectedComp.id.value))
            .map(([tid]) => document.tokens.find((token) => token.id.value === tid)?.name ?? tid)
            .join(", ") || t("complib.noneLower"),
        ],
      ]
    : [];

  const details =
    selectedComp && selectedUsage ? (
      <div className="lh-library-usage-card" data-testid="component-detail-panel">
        <strong>
          {selectedComp.name}
        </strong>
        <span className="lh-component-picture" data-ground={effectiveArtworkTheme(document)}>
          {pictures[selectedComp.id.value] ? (
            <img src={pictures[selectedComp.id.value]!.src} width={pictures[selectedComp.id.value]!.width} height={pictures[selectedComp.id.value]!.height} alt="" />
          ) : (
            <ComponentIcon size={20} aria-hidden="true" />
          )}
          <LeftOutMark names={pictures[selectedComp.id.value]?.leftOut} />
        </span>
        {selectedComp.description && (
          <p className="lh-component-description" data-testid="component-description" dir="auto">
            {selectedComp.description}
          </p>
        )}
        <button type="button" className="lh-inspector-button lh-inspector-button--primary" onClick={() => handleInsertInstance(selectedComp)}>
          {t("complib.insertHere")}
        </button>
        <EditComponentButton componentId={selectedComp.id.value} />
        {onSelectInstances ? (
          <SelectAllInstances document={document} componentId={selectedComp.id.value} pageId={pageId} onSelect={onSelectInstances} />
        ) : null}
        {onDeleteComponent ? (
          <button type="button" className="lh-inspector-button lh-inspector-button--danger" data-testid="delete-component" onClick={() => setDeleting(selectedComp)}>
            {t("delete.title")}
          </button>
        ) : null}
        {lastPreviewDiff && <p className="lh-inspector-hint">{lastPreviewDiff}</p>}

        {inSet && (
          <LibraryEditor title={t("sets.title", { name: inSet.set.name })} open>
            <ComponentSetPanel
              key={inSet.set.id.value}
              document={document}
              componentId={selectedComp.id.value}
              onCommand={onCommand}
              onOpen={setSelectedCompId}
              report={report}
            />
          </LibraryEditor>
        )}

        {/* Inserting is the daily work, changing the component is not: it is one row that opens when something is amiss. */}
        <LibraryEditor title={t("complib.manage")} open={missingCombos.length > 0 || Boolean(selectedComp.deprecation)} data-testid="component-manage">
        <dl className="lh-component-facts">
          {facts.map(([name, value]) => (
            <div key={name}>
              <dt>{name}</dt>
              <dd>{value}</dd>
            </div>
          ))}
        </dl>
        <LibraryEditor title={t("complib.masterEdit")}>
        {/* What the change reaches, right where it is made. */}
        <ComponentImpactPanel
          document={document}
          component={selectedComp}
          acknowledged={impactAck}
          onAcknowledgedChange={setImpactAck}
        />
        <form className="lh-library-form" onSubmit={handleUpdateMasterMeta}>
          <div className="lh-inspector-grid">
            <div className="lh-inspector-field">
              <label htmlFor={`${idPrefix}-master-name`}>{t("complib.masterName")}</label>
              <input
                id={`${idPrefix}-master-name`}
                className="lh-inspector-input"
                value={masterName}
                onChange={(e) => setMasterName(e.currentTarget.value)}
              />
            </div>
            <div className="lh-inspector-field">
              <label htmlFor={`${idPrefix}-master-group`}>{t("complib.group")}</label>
              <input
                id={`${idPrefix}-master-group`}
                className="lh-inspector-input"
                value={masterGroup}
                onChange={(e) => setMasterGroup(e.currentTarget.value)}
              />
            </div>
            <div className="lh-inspector-field">
              <label htmlFor={`${idPrefix}-master-description`}>{t("complib.description")}</label>
              <textarea
                id={`${idPrefix}-master-description`}
                className="lh-inspector-textarea"
                rows={3}
                dir="auto"
                value={masterDescription}
                onChange={(e) => setMasterDescription(e.currentTarget.value)}
              />
            </div>
            <div className="lh-inspector-field">
              <label htmlFor={`${idPrefix}-master-words`}>{t("complib.keywords")}</label>
              <input
                id={`${idPrefix}-master-words`}
                className="lh-inspector-input"
                aria-describedby={`${idPrefix}-master-words-hint`}
                dir="auto"
                value={masterWords}
                onChange={(e) => setMasterWords(e.currentTarget.value)}
              />
              <span id={`${idPrefix}-master-words-hint`} className="lh-inspector-hint">{t("complib.keywordsHint")}</span>
            </div>
            <div className="lh-inspector-field">
              <label htmlFor={`${idPrefix}-master-fill`}>{t("complib.masterFill")}</label>
              <input
                id={`${idPrefix}-master-fill`}
                className="lh-inspector-input"
                value={masterFillHex}
                onChange={(e) => setMasterFillHex(e.currentTarget.value)}
              />
            </div>
            <div className="lh-inspector-field">
              <label htmlFor={`${idPrefix}-master-fill-token`}>{t("complib.fillToken")}</label>
              <select
                id={`${idPrefix}-master-fill-token`}
                className="lh-inspector-input"
                value={masterFillToken}
                onChange={(e) => setMasterFillToken(e.currentTarget.value)}
              >
                <option value="">{t("complib.fillTokenNone")}</option>
                {document.tokens
                  .filter((tok) => tok.kind.kind === "color")
                  .map((tok) => (
                    <option key={tok.id.value} value={tok.id.value}>
                      {tok.name}
                    </option>
                  ))}
              </select>
            </div>
            {selectedComp.nodes.find((n) => n.id.value === selectedComp.root_node_id.value)?.layout.kind !== "none" && (
              <div className="lh-inspector-field">
                <label htmlFor={`${idPrefix}-master-padding`}>{t("complib.masterPadding")}</label>
                <LocaleNumberInput
                  id={`${idPrefix}-master-padding`}
                  className="lh-inspector-input"
                  value={masterPadding}
                  onChange={setMasterPadding}
                />
              </div>
            )}
          </div>
          <button type="submit" className="lh-inspector-button">
            {t("complib.masterSave", { count: selectedUsage.instance_ids.length })}
          </button>
        </form>
        {instancesMaySetParagraph(selectedComp) === false && (
          <button
            type="button"
            className="lh-inspector-button"
            onClick={() =>
              runCompCommand(allowInstanceParagraphCommand(document, selectedComp), t("complib.msg.paragraphAllowed"))
            }
          >
            {t("complib.allowParagraph")}
          </button>
        )}
        </LibraryEditor>

        <ComponentPropertiesEditor componentId={selectedComp.id.value}>
          {(editor) => <LibraryEditor title={t("compprops.title")}>{editor}</LibraryEditor>}
        </ComponentPropertiesEditor>

        <LibraryEditor title={t("complib.addVariantTitle")}>
        <form className="lh-library-form" onSubmit={handleAddVariant} data-testid="component-add-variant">
          <div className="lh-inspector-grid">
            <div className="lh-inspector-field">
              <label htmlFor={`${idPrefix}-variant-name`}>{t("complib.variantName")}</label>
              <input
                id={`${idPrefix}-variant-name`}
                className="lh-inspector-input"
                value={variantName}
                onChange={(e) => setVariantName(e.currentTarget.value)}
              />
            </div>
            <div className="lh-inspector-field">
              <label htmlFor={`${idPrefix}-variant-token`}>{t("complib.variantTokenLabel")}</label>
              <select
                id={`${idPrefix}-variant-token`}
                className="lh-inspector-input"
                value={variantToken}
                onChange={(e) => setVariantToken(e.currentTarget.value)}
              >
                <option value="">{t("complib.variantTokenNone")}</option>
                {document.tokens
                  .filter((tok) => tok.kind.kind === "color")
                  .map((tok) => (
                    <option key={tok.id.value} value={tok.id.value}>
                      {tok.name}
                    </option>
                  ))}
              </select>
            </div>
            <div className="lh-inspector-field">
              <label htmlFor={`${idPrefix}-variant-hex`}>{t("complib.variantHexLabel")}</label>
              <input
                id={`${idPrefix}-variant-hex`}
                className="lh-inspector-input"
                value={variantHex}
                disabled={variantToken !== ""}
                onChange={(e) => setVariantHex(e.currentTarget.value)}
              />
            </div>
          </div>
          <button type="submit" className="lh-inspector-button">
            {t("complib.addVariant")}
          </button>
        </form>
        </LibraryEditor>

        {selectedComp.nodes.some((n) => n.kind === "instance") && (
          <div className="lh-library-form" data-testid="component-nested">
            <span className="lh-inspector-group-label">{t("complib.nestedTitle")}</span>
            {selectedComp.nodes
              .filter((n) => n.kind === "instance")
              .map((n) => (
                <div key={n.id.value} className="lh-inspector-field">
                  <label htmlFor={`${idPrefix}-nested-${n.id.value}`}>
                    {t("complib.nestedTarget", { name: n.name })}
                  </label>
                  <select
                    id={`${idPrefix}-nested-${n.id.value}`}
                    className="lh-inspector-input"
                    value={n.component_ref?.value ?? ""}
                    onChange={(e) => handleRetargetNested(n.id.value, e.currentTarget.value)}
                  >
                    {document.components.map((c) => (
                      <option key={c.id.value} value={c.id.value}>
                        {c.name}
                      </option>
                    ))}
                  </select>
                </div>
              ))}
          </div>
        )}

        <ConfirmDialog
          open={axisToConfirm !== null}
          onClose={() => setAxisToConfirm(null)}
          tone="danger"
          title={t("complib.removeAxisTitle", { name: axisToConfirm?.name ?? "" })}
          actions={
            <>
              <Button variant="ghost" data-autofocus onClick={() => setAxisToConfirm(null)}>
                {t("complib.removeAxisCancel")}
              </Button>
              <Button
                variant="danger"
                onClick={() => {
                  if (axisToConfirm) handleRemoveAxis(axisToConfirm.name);
                  setAxisToConfirm(null);
                }}
              >
                {t("complib.removeAxis")}
              </Button>
            </>
          }
        >
          <p>{t("complib.removeAxisAffected", { count: axisToConfirm?.instances.length ?? 0 })}</p>
          <ul data-testid="axis-affected-instances" style={{ paddingInlineStart: 18 }}>
            {axisToConfirm?.instances.map((instance) => (
              <li key={instance.nodeId}>
                {t("assets.usage", { container: instance.container, layer: instance.nodeName })}
              </li>
            ))}
          </ul>
        </ConfirmDialog>

        <LibraryEditor title={t("complib.variantsTitle")} open={missingCombos.length > 0}>
        <div className="lh-component-variants-editor" data-testid="component-variants-editor">
          {(selectedComp.variant_axes ?? []).map((ax) => (
            <div key={ax.name} className="lh-library-token-item">
              <span className="lh-inspector-hint">
                <strong>{ax.name}</strong>: {ax.values.join(", ")} {t("complib.axisDefault", { value: ax.default_value ?? ax.values[0] ?? "" })}
              </span>
              <button
                type="button"
                className="lh-inspector-button lh-inspector-button--danger"
                onClick={() => requestRemoveAxis(ax.name)}
              >
                {t("complib.removeAxis")}
              </button>
            </div>
          ))}

          {missingCombos.length > 0 && (
            <div className="lh-library-warning" role="status" data-testid="missing-combinations-alert">
              {t("complib.missingCombos", {
                count: missingCombos.length,
                combos: missingCombos.slice(0, 3).map((c) => Object.values(c).join(" / ")).join(", "),
              })}
              <button
                type="button"
                className="lh-inspector-button"
                onClick={handleAddMissingCombinations}
              >
                {t("complib.addMissing")}
              </button>
            </div>
          )}

          <form className="lh-library-form" onSubmit={handleAddAxis}>
            <div className="lh-inspector-grid">
              <div className="lh-inspector-field">
                <label htmlFor={`${idPrefix}-axis-name`}>{t("complib.newAxis")}</label>
                <input
                  id={`${idPrefix}-axis-name`}
                  className="lh-inspector-input"
                  value={axisName}
                  onChange={(e) => setAxisName(e.currentTarget.value)}
                />
              </div>
              <div className="lh-inspector-field">
                <label htmlFor={`${idPrefix}-axis-values`}>{t("complib.axisValues")}</label>
                <input
                  id={`${idPrefix}-axis-values`}
                  className="lh-inspector-input"
                  value={axisValues}
                  onChange={(e) => setAxisValues(e.currentTarget.value)}
                />
              </div>
              <div className="lh-inspector-field">
                <label htmlFor={`${idPrefix}-axis-default`}>{t("complib.axisDefaultLabel")}</label>
                <input
                  id={`${idPrefix}-axis-default`}
                  className="lh-inspector-input"
                  value={axisDefault}
                  onChange={(e) => setAxisDefault(e.currentTarget.value)}
                />
              </div>
            </div>
            <button type="submit" className="lh-inspector-button">
              {t("complib.addAxis")}
            </button>
          </form>

          {(selectedComp.variant_axes ?? []).length > 0 && (
            <VariantRuleForm document={document} component={selectedComp} run={runCompCommand} />
          )}
        </div>
        </LibraryEditor>

        <LibraryEditor title={t("migration.title")}>
          <InstanceMigrationPanel document={document} component={selectedComp} run={runCompCommand} />
        </LibraryEditor>

        <LibraryEditor title={t("dep.title")} open={Boolean(selectedComp.deprecation)}>
          <ComponentDeprecationPanel
            document={document}
            component={selectedComp}
            run={runCompCommand}
            onInsertReplacement={handleInsertInstance}
          />
        </LibraryEditor>
        </LibraryEditor>

        <ComponentMatrixSection
          document={document}
          component={selectedComp}
          onInsertExample={handleInsertMatrixExample}
          loadRenderer={loadRenderer}
          assetUrls={assetUrls}
        />
      </div>
    ) : null;

  return (
    <div
      id={panelId}
      className="lh-library-section"
      role="region"
      aria-labelledby={labelledById}
      aria-label={labelledById ? undefined : t("complib.title")}
      data-testid="component-library-section"
    >
      <h3>{t("complib.title")}</h3>
      {onSeeAllComponents ? (
        <button type="button" className="lh-inspector-button lh-inspector-button--compact" data-testid="see-all-components" onClick={onSeeAllComponents}>
          {t("complib.viewAll")}
        </button>
      ) : null}

      <div className="lh-component-filter-row">
        <label className="lh-sr-only" htmlFor={`${idPrefix}-comp-search`}>
          {t("complib.searchLabel")}
        </label>
        <span className="lh-library-search">
          <Search size={14} aria-hidden="true" />
          <input
            id={`${idPrefix}-comp-search`}
            type="search"
            className="lh-inspector-input"
            aria-label={t("complib.searchLabel")}
            placeholder={t("complib.searchPlaceholder")}
            value={search}
            onChange={(e) => setSearch(e.currentTarget.value)}
          />
        </span>
        {canFilter ? (
          <>
            <label className="lh-sr-only" htmlFor={`${idPrefix}-comp-group`}>
              {t("complib.groupFilter")}
            </label>
            <select
              id={`${idPrefix}-comp-group`}
              aria-label={t("complib.groupFilter")}
              className="lh-inspector-input"
              value={shownGroup}
              onChange={(e) => setGroupFilter(e.currentTarget.value)}
            >
              <option value="all">{t("complib.allGroups")}</option>
              {groups.map((g) => (
                <option key={g} value={g}>
                  {g}
                </option>
              ))}
            </select>
          </>
        ) : null}
      </div>

      {filteredComponents.length === 0 ? (
        <p className="lh-inspector-hint" data-testid="component-library-empty">
          {document.components.length === 0
            ? t("complib.emptyLibrary")
            : t("complib.emptySearch")}
        </p>
      ) : (
        <ul className="lh-component-cards" data-testid="component-library-list">
          {filteredComponents.map((comp) => {
            const usage = componentUsage(document, comp.id);
            const axesCount = comp.variant_axes?.length ?? 0;
            return (
              <li key={comp.id.value} className="lh-component-card" {...dragSource({ componentId: comp.id.value })}>
                <button
                  type="button"
                  className={`lh-library-row ${selectedComp?.id.value === comp.id.value && (!asideHost || asideOpen) ? "lh-library-row--active" : ""}`}
                  title={`${t("complib.rowMeta", { axes: axesCount, count: usage.instance_ids.length })} ${t("complib.dragHint")}`}
                  onClick={() => {
                    setSelectedCompId(comp.id.value);
                    onAside?.(true);
                  }}
                >
                  <span className="lh-component-picture" data-ground={effectiveArtworkTheme(document)}>
                    {pictures[comp.id.value] ? (
                      <img src={pictures[comp.id.value]!.src} width={pictures[comp.id.value]!.width} height={pictures[comp.id.value]!.height} alt="" draggable={false} />
                    ) : (
                      <ComponentIcon size={20} aria-hidden="true" />
                    )}
                    <LeftOutMark names={pictures[comp.id.value]?.leftOut} />
                  </span>
                  <span className="lh-component-name">
                    <span className="lh-component-name-text">{comp.name}</span>
                    {comp.group ? <em className="lh-component-group-badge">{comp.group}</em> : null}
                    {setOfComponent(document.component_sets, comp.id.value) ? (
                      <em className="lh-component-group-badge" data-testid={`set-badge-${comp.id.value}`}>
                        {setOfComponent(document.component_sets, comp.id.value)!.set.name}
                      </em>
                    ) : null}
                    {comp.deprecation ? (
                      <em className="lh-component-group-badge" data-testid={`deprecated-badge-${comp.id.value}`}>
                        {t("complib.deprecated")}
                      </em>
                    ) : null}
                  </span>
                  <span className="lh-sr-only">
                    {t("complib.rowMeta", { axes: axesCount, count: usage.instance_ids.length })}
                  </span>
                </button>
                <button
                  type="button"
                  className="lh-inspector-button lh-inspector-button--icon lh-component-insert"
                  title={t("complib.insertInstance")}
                  onClick={() => handleInsertInstance(comp)}
                >
                  <Plus size={15} aria-hidden="true" />
                  <span className="lh-sr-only">{t("complib.insertInstance")}</span>
                </button>
              </li>
            );
          })}
        </ul>
      )}

      {freeToCombine.length >= 2 ? (
        <button type="button" className="lh-inspector-button" data-testid="combine-variants-open" onClick={() => setCombining(true)}>
          {t("sets.combine.open")}
        </button>
      ) : null}
      {combining ? (
        <CombineVariantsDialog
          document={document}
          initial={[]}
          onCommand={onCommand}
          onClose={() => setCombining(false)}
          onDone={(message) => {
            setCombining(false);
            report(message, false);
          }}
          onError={(message) => report(message, true)}
        />
      ) : null}

      <LibraryDuplicatesPanel document={document} run={runCompCommand} />

      {creatable.length > 1 && (
        <button type="button" className="lh-inspector-button" data-testid="create-several" onClick={handleCreateSeveral}>
          {tCount("createSeveral.title", creatable.length)}
        </button>
      )}
      {selectedNode && selectedNode.kind !== "instance" && (
        <LibraryEditor title={t("complib.createFromSelection", { name: selectedNode.name })} open={document.components.length === 0}>
        <form className="lh-library-form" onSubmit={handleCreateComponent}>
          <div className="lh-inspector-grid">
            <div className="lh-inspector-field">
              <label htmlFor={`${idPrefix}-new-comp-name`}>{t("complib.nameLabel")}</label>
              <input
                id={`${idPrefix}-new-comp-name`}
                className="lh-inspector-input"
                placeholder={newComponentName(selectedNode.name, new Set(document.components.map((component) => component.name)))}
                value={newCompName}
                onChange={(e) => setNewCompName(e.currentTarget.value)}
              />
            </div>
            <div className="lh-inspector-field">
              <label htmlFor={`${idPrefix}-new-comp-group`}>{t("complib.group")}</label>
              <input
                id={`${idPrefix}-new-comp-group`}
                className="lh-inspector-input"
                placeholder={t("complib.groupPlaceholder")}
                list={groups.length > 0 ? `${idPrefix}-groups` : undefined}
                value={newCompGroup}
                onChange={(e) => setNewCompGroup(e.currentTarget.value)}
              />
              <datalist id={`${idPrefix}-groups`}>
                {groups.map((g) => (
                  <option key={g} value={g} />
                ))}
              </datalist>
            </div>
          </div>
          <button type="submit" className="lh-inspector-button">
            {t("complib.create")}
          </button>
        </form>
        </LibraryEditor>
      )}

      {details === null || (asideHost && !asideOpen) ? null : asideHost ? (
        <LibraryAside host={asideHost} title={selectedComp!.name} itemId={selectedComp!.id.value} status={status} onClose={() => onAside?.(false)}>
          {details}
        </LibraryAside>
      ) : (
        details
      )}
      {deleting && onDeleteComponent
        ? createPortal(<DeleteComponentDialog open document={document} component={deleting} onClose={() => setDeleting(null)} onDelete={onDeleteComponent} />, window.document.body)
        : null}
    </div>
  );
};
