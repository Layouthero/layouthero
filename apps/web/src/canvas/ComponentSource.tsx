import * as React from "react";
import { componentsBySource, componentSource, followBlocker, type ApplyResult, type CommandResult, type Component, type ComponentLoss, type Document, type Operation } from "@layouthero/core";
import { Button } from "../components/Button.tsx";
import { ConfirmDialog } from "../components/ConfirmDialog.tsx";
import { commandErrorText } from "../i18n/commandErrors.ts";
import { useI18n } from "../i18n/index.ts";
import { overrideKeyLabel } from "./componentCommand.ts";
import { LayerProperties, PropertyList } from "./ComponentProperties.tsx";
import { templateLayerOf } from "./componentPropertyEdits.ts";
import { variantLayers, waitingBesides, type VariantLayers, type WaitingInVariant } from "./variantSetEdits.ts";
import { editableCopyCommand, sourcesAt, updateFromSourceCommand, type SourceOf, type SourceUpdate, pinnedAway } from "./componentSourceCommand.ts";
import { InspectorSection } from "./InspectorSection.tsx";
import { SlotLossDialog, type SlotAsked, type SlotContentChange } from "./SlotLossDialog.tsx";
import { boundsForIds } from "./selection.ts";
import type { CanvasBatch, SceneBox } from "./types.ts";
import "./componentSource.css";

/** Room between the content of a page and a source that is put next to it. */
const BESIDE = 80;

export interface ComponentSourceActions {
  document: Document;
  pageId: string;
  /** Where the layers of the shown page are drawn, when they are. */
  sceneNodes: () => readonly SceneBox[] | null;
  /** Says why nothing was changed. */
  refuse: (message: string) => void;
  /** Changes what a component is made of. A change that takes something in use away is listed and asked about first. */
  change: (component: Component, operations: Operation[], done: string, level?: "done" | "info") => void;
  /** The components made from a layer or from what it lies in. */
  at: (nodeId: string) => SourceOf[];
  /** The components made from each layer that is a source. */
  sources: ReadonlyMap<string, readonly Component[]>;
  update: (components: readonly SourceOf[]) => void;
  /** Leads to the source; when the document has none, an editable one is put on the page first. */
  edit: (componentId: string) => void;
  /** The layer in every variant of its set, when it stands in the source of one. */
  variants: (nodeId: string) => VariantLayers | null;
  /** The variants whose source, on any page, has changes that wait. */
  behind: (sources: VariantLayers["sources"]) => SourceOf[];
  select: (nodeIds: string[]) => void;
  say: (message: string) => void;
}

/** Null where a document is only shown: then there is nothing to update or to go to. */
export const ComponentSourceContext = React.createContext<ComponentSourceActions | null>(null);

export interface ComponentSourceOptions {
  document: Document | undefined;
  pageId: string | undefined;
  sceneNodes: readonly SceneBox[] | null;
  onCommand: ((batch: CanvasBatch) => CommandResult<ApplyResult>) | undefined;
  notify: (message: string, level: "done" | "info" | "error") => void;
  /** Shows a layer of this page. */
  show: (nodeId: string) => void;
  /** Opens another page at a layer. */
  open: ((pageId: string, nodeId: string) => void) | undefined;
  /** Selects layers of this page together. */
  select: (nodeIds: string[]) => void;
}

export function useComponentSource(options: ComponentSourceOptions): { actions: ComponentSourceActions | null; dialog: React.ReactNode } {
  const { t } = useI18n();
  const { document, pageId, onCommand } = options;
  const latest = React.useRef(options);
  latest.current = options;
  const [asked, setAsked] = React.useState<Extract<SourceUpdate, { ok: true }> | null>(null);
  const [slotAsked, setSlotAsked] = React.useState<SlotAsked | null>(null);
  const [changing, setChanging] = React.useState<{ component: Component; operations: Operation[]; done: string; level: "done" | "info"; losses: ComponentLoss[] } | null>(null);

  const run = React.useCallback(
    (batch: CanvasBatch, done: string): boolean => {
      const applied = latest.current.onCommand!(batch);
      latest.current.notify(applied.ok ? done : commandErrorText(applied.error), applied.ok ? "done" : "error");
      return applied.ok;
    },
    [],
  );
  const updated = React.useCallback(
    ({ components }: Extract<SourceUpdate, { ok: true }>) => t("compsrc.updated", { name: components.map(({ name }) => name).join(", ") }),
    [t],
  );

  const change = React.useCallback((component: Component, operations: Operation[], done: string, level: "done" | "info" = "done") => {
    const { document: current, onCommand: send, notify } = latest.current;
    if (!current || !send || operations.length === 0) return;
    // The same words as "Update component", in the language of the interface.
    const pinned = pinnedAway(current, component);
    if (pinned) return notify(pinned, "error");
    const applied = send({ expected_revision: current.manifest.revision, operations });
    if (applied.ok) return notify(done, level);
    const { losses, slot_content } = (applied.error.details ?? {}) as { losses?: ComponentLoss[]; slot_content?: SlotContentChange[] };
    if (losses?.length) setChanging({ component, operations, done, level, losses });
    else if (slot_content?.length) setSlotAsked({ component, operations, done, level, content: slot_content });
    else notify(commandErrorText(applied.error), "error");
  }, []);

  const actions = React.useMemo<ComponentSourceActions | null>(() => {
    if (!document || !pageId || !onCommand) return null;
    const sources = componentsBySource(document);
    return {
      document,
      pageId,
      sceneNodes: () => latest.current.sceneNodes,
      refuse: (message) => latest.current.notify(message, "error"),
      change,
      sources,
      at: (nodeId) => sourcesAt(document, pageId, nodeId, sources),
      variants: (nodeId) => variantLayers(document, pageId, nodeId),
      behind: (list) => list.flatMap((source) => sourcesAt(document, source.pageId, source.rootId, sources).filter((item) => item.component === source.component && item.differs)),
      select: (nodeIds) => latest.current.select(nodeIds),
      say: (message) => latest.current.notify(message, "done"),
      update: (list) => {
        const built = updateFromSourceCommand(document, list.filter(({ differs }) => differs).map(({ component }) => component.id.value));
        if (!built.ok) latest.current.notify(built.message, "error");
        else if (built.losses.length > 0) setAsked(built);
        else run(built.batch, updated(built));
      },
      edit: (componentId) => {
        const { notify, open, show, sceneNodes } = latest.current;
        const component = document.components.find(({ id }) => id.value === componentId);
        const page = document.manifest.pages.find(({ id }) => id.value === pageId);
        if (!component || !page) return notify(t("compsrc.noSource"), "error");
        const source = componentSource(document, component);
        if (source) return source.page === page ? show(source.root.id.value) : open?.(source.page.id.value, source.root.id.value);
        const all = boundsForIds(page, sceneNodes, page.ordered_root_ids.map(({ value }) => value));
        const built = editableCopyCommand(document, page, component, all ? { x: Math.round(all.x + all.width + BESIDE), y: Math.round(all.y) } : { x: 0, y: 0 });
        if (!built.ok) return notify(built.message, "error");
        if (run(built.batch, t("compsrc.laid", { name: component.name }))) show(built.rootId);
      },
    };
  }, [change, document, onCommand, pageId, run, t, updated]);

  const close = () => setAsked(null);
  const dialog = (
    <ConfirmDialog
      open={asked !== null}
      onClose={close}
      tone="danger"
      title={t("compsrc.confirm.title", { name: asked?.components.map(({ name }) => name).join(", ") ?? "" })}
      actions={
        <>
          <Button variant="ghost" data-autofocus onClick={close}>
            {t("complib.removeAxisCancel")}
          </Button>
          <Button
            variant="danger"
            data-testid="source-update-confirm"
            onClick={() => {
              if (asked) run(asked.batch, updated(asked));
              close();
            }}
          >
            {t("compsrc.update")}
          </Button>
        </>
      }
    >
      {asked && document ? <Losses document={document} losses={asked.losses} components={asked.components} /> : null}
    </ConfirmDialog>
  );
  const forget = () => setChanging(null);
  const changeDialog = (
    <ConfirmDialog
      open={changing !== null}
      onClose={forget}
      tone="danger"
      title={t("compprops.confirm.title", { name: changing?.component.name ?? "" })}
      actions={
        <>
          <Button variant="ghost" data-autofocus onClick={forget}>
            {t("complib.removeAxisCancel")}
          </Button>
          <Button
            variant="danger"
            data-testid="property-change-confirm"
            onClick={() => {
              forget();
              // A yes to what layers lose is none to what slot content loses: that is asked about next.
              if (changing) change(changing.component, confirmed(changing.operations), changing.done, changing.level);
            }}
          >
            {t("compprops.confirm.apply")}
          </Button>
        </>
      }
    >
      {changing && document ? <Losses document={document} losses={changing.losses} components={[changing.component]} body={t("compprops.confirm.body")} /> : null}
    </ConfirmDialog>
  );
  const slotDialog = (
    <SlotLossDialog
      document={document}
      asked={slotAsked}
      onClose={() => setSlotAsked(null)}
      onAnswer={(operations) => {
        setSlotAsked(null);
        if (slotAsked) change(slotAsked.component, operations, slotAsked.done, slotAsked.level ?? "done");
      }}
    />
  );
  return { actions, dialog: <>{dialog}{changeDialog}{slotDialog}</> };
}

const confirmed = (operations: readonly Operation[]): Operation[] =>
  operations.map((operation) => (operation.kind === "UpdateComponent" && operation.patch.slots === undefined ? { ...operation, confirm: true } : operation));

/** What an update takes away, counted and by name. */
const Losses: React.FC<{ document: Document; losses: readonly ComponentLoss[]; components: readonly Component[]; body?: string }> = ({ document, losses, components, body }) => {
  const { t } = useI18n();
  const all = [...components, ...document.components];
  /** The key of a layer in words; the last part of a key that leads through other components is the one that says what. */
  const what = (loss: ComponentLoss) => {
    const key = loss.key.split("/").at(-1)!;
    const owner = all.find(({ nodes }) => nodes.some(({ id }) => id.value === key.split(".")[0])) ?? components[0]!;
    const words = overrideKeyLabel(owner, key);
    return words.startsWith(loss.layer) ? words : `${loss.layer} — ${words}`;
  };
  const line = (loss: ComponentLoss): string => {
    const count = loss.instances.length;
    if (loss.kind === "override") return t("compsrc.loss.override", { what: what(loss), count });
    if (loss.kind === "variant_rule") return t("compsrc.loss.rule", { what: what(loss), variants: (loss.variants ?? []).map((variant) => Object.values(variant).join(" / ")).join(", ") });
    if (loss.kind === "slot") return t("compsrc.loss.slot", { name: loss.key, layer: loss.layer, count });
    // A property can lose one of its layers, or all of it.
    const sentence = loss.layer ? t("compsrc.loss.property", { name: loss.key, layer: loss.layer, count }) : t("compprops.loss.property", { name: loss.key, count });
    return loss.kept === undefined ? sentence : `${sentence}. ${t(loss.kept ? "compprops.loss.kept" : "compprops.loss.dropped")}`;
  };
  const overrides = losses.filter(({ kind }) => kind === "override").reduce((sum, { instances }) => sum + instances.length, 0);
  return (
    <>
      <p>{body ?? t("compsrc.confirm.body")}</p>
      {overrides > 0 ? <p>{t("compsrc.confirm.count", { count: overrides })}</p> : null}
      <ul className="lh-source-losses" data-testid="source-losses">
        {losses.map((loss) => (
          <li key={`${loss.kind} ${loss.key}`} dir="auto">
            {line(loss)}
            {loss.instances.length > 0 ? (
              <ul>
                {loss.instances.map((place) => (
                  <li key={place.node_id.value}>{t("assets.usage", { container: place.container, layer: place.node_name })}</li>
                ))}
              </ul>
            ) : null}
          </li>
        ))}
      </ul>
    </>
  );
};

/** Why a source that differs waits, from the same `followBlocker` the follow checks. */
function waitReason(document: Document, item: SourceOf): string {
  const blocker = followBlocker(document, item.component);
  if (blocker === "pinned") return "compsrc.waitPinned";
  if (blocker === "update-by-hand") return "compsrc.waitByHand";
  if (blocker === "locked") return "compsrc.waitLocked";
  const update = updateFromSourceCommand(document, [item.component.id.value]);
  if (update.ok && update.losses.length > 0) return "compsrc.waitInUse";
  return "compsrc.waits";
}

/** The part of the inspector for a layer that components are made from. */
export const ComponentSourceSection: React.FC<{ nodeId: string }> = ({ nodeId }) => {
  const { t } = useI18n();
  const actions = React.useContext(ComponentSourceContext);
  const list = React.useMemo(() => actions?.at(nodeId) ?? [], [actions, nodeId]);
  if (!actions || list.length === 0) return null;
  return (
    <InspectorSection id="component-source" title={t("compsrc.title")} open data-testid="component-source">
      {list.map((item) => (
        <div key={item.component.id.value} className="lh-source" data-source-of={item.component.id.value}>
          <p className="lh-inspector-hint">
            {t(item.whole ? "compsrc.of" : "compsrc.partOf", { name: item.component.name, count: item.instances })}
          </p>
          <button
            type="button"
            className="lh-inspector-button"
            data-testid="source-update"
            data-differs={item.differs ? "true" : undefined}
            disabled={!item.differs}
            onClick={() => actions.update([item])}
          >
            {t(item.differs ? "compsrc.update" : "compsrc.upToDate")}
          </button>
          {item.differs ? <p className="lh-inspector-hint">{t(waitReason(actions.document, item) as never)}</p> : null}
          <div className="lh-inspector-field lh-inspector-toggle">
            <label>
              <input
                type="checkbox"
                role="switch"
                data-testid="source-update-by-hand"
                checked={item.component.update_by_hand === true}
                onChange={(event) => actions.change(item.component, [{ kind: "UpdateComponent", id: item.component.id, patch: { update_by_hand: event.currentTarget.checked ? true : null } }], t(event.currentTarget.checked ? "compsrc.byHandOn" : "compsrc.byHandOff", { name: item.component.name }), event.currentTarget.checked ? "info" : "done")}
              />
              {t("compsrc.byHand")}
            </label>
          </div>
          {item.component.update_by_hand === true ? <p className="lh-inspector-hint">{t("compsrc.byHandNote")}</p> : null}
        </div>
      ))}
    </InspectorSection>
  );
};

/**
 * For a layer in the source of a variant: choose it in every variant at once, and give the variants what was changed
 * in their sources. With several layers chosen it stands for the set of the first.
 */
export const VariantLayersSection: React.FC<{ selection: readonly string[]; disabled: boolean }> = ({ selection, disabled }) => {
  const { t } = useI18n();
  const actions = React.useContext(ComponentSourceContext);
  const found = React.useMemo(() => (selection[0] === undefined ? null : (actions?.variants(selection[0]) ?? null)), [actions, selection]);
  const behind = React.useMemo(() => (found && actions ? actions.behind(found.sources) : []), [actions, found]);
  const [waiting, setWaiting] = React.useState<WaitingInVariant[] | null>(null);
  if (!actions || !found) return null;
  const update = () => {
    const others = waitingBesides(found.set, behind, new Set([...selection, ...found.ids]));
    if (others.length > 0) setWaiting(others);
    else actions.update(behind);
  };
  const close = () => setWaiting(null);
  const listed = ({ changed, added, removed }: WaitingInVariant) =>
    [...changed, ...added.map((name) => t("sets.waits.added", { name })), ...removed.map((name) => t("sets.waits.removed", { name }))].join(", ");
  const all = found.ids.length === selection.length && found.ids.every((id) => selection.includes(id));
  return (
    <InspectorSection id="variant-layers" title={t("sets.title", { name: found.set.name })} open data-testid="variant-layers">
      <p className="lh-inspector-hint" data-testid="variant-layers-count">
        {t("sets.matched", { found: found.found, total: found.total })}
      </p>
      {found.notes.map(({ why, names }) => (
        <p key={why} className="lh-inspector-hint" data-variant-note={why} dir="auto">
          {t(`sets.note.${why}`, { names: names.join(", ") })}
        </p>
      ))}
      {all || found.ids.length === 0 ? null : (
        <button
          type="button"
          className="lh-inspector-button"
          onClick={() => {
            actions.select(found.ids);
            actions.say(t("sets.matched", { found: found.found, total: found.total }));
          }}
        >
          {t("sets.selectAll")}
        </button>
      )}
      <button type="button" className="lh-inspector-button" data-testid="variants-update" disabled={disabled || behind.length === 0} onClick={update}>
        {t(behind.length > 0 ? "sets.updateAll" : "sets.allUpToDate")}
      </button>
      {behind.length > 0 ? <p className="lh-inspector-hint">{t("sets.waiting", { count: behind.length })}</p> : null}
      <ConfirmDialog
        open={waiting !== null}
        onClose={close}
        title={t("sets.waits.title")}
        actions={
          <>
            <Button variant="ghost" data-autofocus onClick={close}>
              {t("complib.removeAxisCancel")}
            </Button>
            <Button
              variant="primary"
              data-testid="variants-waiting-confirm"
              onClick={() => {
                close();
                actions.update(behind);
              }}
            >
              {t("sets.updateAll")}
            </Button>
          </>
        }
      >
        <p>{t("sets.waits.body")}</p>
        <ul className="lh-source-losses" data-testid="variants-waiting">
          {(waiting ?? []).map((item) => (
            <li key={item.variant} dir="auto">
              {item.variant}: {listed(item)}
            </li>
          ))}
        </ul>
      </ConfirmDialog>
    </InspectorSection>
  );
};

/** The properties of the components made from the layers, for the layer itself and, at the source, for all of it. */
export const ComponentPropertiesSection: React.FC<{ nodeId: string; disabled: boolean }> = ({ nodeId, disabled }) => {
  const { t } = useI18n();
  const actions = React.useContext(ComponentSourceContext);
  const list = React.useMemo(() => actions?.at(nodeId) ?? [], [actions, nodeId]);
  if (!actions || list.length === 0) return null;
  return (
    <InspectorSection id="component-properties" title={t("compprops.title")} open data-testid="component-properties">
      {list.map(({ component, whole }) => {
        const layer = templateLayerOf(actions.document, component, nodeId);
        const editing = { document: actions.document, component, disabled, change: (operations: Operation[], done: string) => actions.change(component, operations, done) };
        return (
          <div key={component.id.value} className="lh-source" data-properties-of={component.id.value}>
            {list.length > 1 ? <p className="lh-inspector-group-label">{component.name}</p> : null}
            {layer ? (
              // The root of a component offers a value of its own only when it is a text.
              !whole || layer.kind === "text" ? <LayerProperties {...editing} layer={layer} /> : null
            ) : (
              <p className="lh-inspector-hint">{t("compprops.layer.notYet")}</p>
            )}
            {whole ? <PropertyList {...editing} /> : null}
          </div>
        );
      })}
    </InspectorSection>
  );
};

/** The same list in the library, where the component is looked after without its source. */
export const ComponentPropertiesEditor: React.FC<{ componentId: string; children: (editor: React.ReactNode) => React.ReactNode }> = ({ componentId, children }) => {
  const actions = React.useContext(ComponentSourceContext);
  const component = actions?.document.components.find(({ id }) => id.value === componentId);
  if (!actions || !component) return null;
  return children(
    <PropertyList document={actions.document} component={component} disabled={false} change={(operations, done) => actions.change(component, operations, done)} />,
  );
};

/** Leads from an instance or from the library to the layers the component is made from. */
export const EditComponentButton: React.FC<{ componentId: string }> = ({ componentId }) => {
  const { t } = useI18n();
  const actions = React.useContext(ComponentSourceContext);
  if (!actions) return null;
  return (
    <button type="button" className="lh-inspector-button" data-testid="edit-component" onClick={() => actions.edit(componentId)}>
      {t("compsrc.edit")}
    </button>
  );
};
