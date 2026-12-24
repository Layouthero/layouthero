import * as React from "react";
import { componentsBySource, componentSource, type ApplyResult, type CommandResult, type Component, type ComponentLoss, type Document } from "@layouthero/core";
import { Button } from "../components/Button.tsx";
import { ConfirmDialog } from "../components/ConfirmDialog.tsx";
import { commandErrorText } from "../i18n/commandErrors.ts";
import { useI18n } from "../i18n/index.ts";
import { overrideKeyLabel } from "./componentCommand.ts";
import { editableCopyCommand, sourcesAt, updateFromSourceCommand, type SourceOf, type SourceUpdate } from "./componentSourceCommand.ts";
import { InspectorSection } from "./InspectorSection.tsx";
import { boundsForIds } from "./selection.ts";
import type { CanvasBatch, SceneBox } from "./types.ts";
import "./componentSource.css";

/** Room between the content of a page and a source that is put next to it. */
const BESIDE = 80;

export interface ComponentSourceActions {
  /** The components made from a layer or from what it lies in. */
  at: (nodeId: string) => SourceOf[];
  /** The components made from each layer that is a source. */
  sources: ReadonlyMap<string, readonly Component[]>;
  update: (components: readonly SourceOf[]) => void;
  /** Leads to the source; when the document has none, an editable one is put on the page first. */
  edit: (componentId: string) => void;
}

/** Null where a document is only shown: then there is nothing to update or to go to. */
export const ComponentSourceContext = React.createContext<ComponentSourceActions | null>(null);

export interface ComponentSourceOptions {
  document: Document | undefined;
  pageId: string | undefined;
  sceneNodes: readonly SceneBox[] | null;
  onCommand: ((batch: CanvasBatch) => CommandResult<ApplyResult>) | undefined;
  notify: (message: string, level: "done" | "error") => void;
  /** Shows a layer of this page. */
  show: (nodeId: string) => void;
  /** Opens another page at a layer. */
  open: ((pageId: string, nodeId: string) => void) | undefined;
}

export function useComponentSource(options: ComponentSourceOptions): { actions: ComponentSourceActions | null; dialog: React.ReactNode } {
  const { t } = useI18n();
  const { document, pageId, onCommand } = options;
  const latest = React.useRef(options);
  latest.current = options;
  const [asked, setAsked] = React.useState<Extract<SourceUpdate, { ok: true }> | null>(null);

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

  const actions = React.useMemo<ComponentSourceActions | null>(() => {
    if (!document || !pageId || !onCommand) return null;
    const sources = componentsBySource(document);
    return {
      sources,
      at: (nodeId) => sourcesAt(document, pageId, nodeId, sources),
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
  }, [document, onCommand, pageId, run, t, updated]);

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
  return { actions, dialog };
}

/** What an update takes away, counted and by name. */
const Losses: React.FC<{ document: Document; losses: readonly ComponentLoss[]; components: readonly Component[] }> = ({ document, losses, components }) => {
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
    return t(loss.kind === "property" ? "compsrc.loss.property" : "compsrc.loss.slot", { name: loss.key, layer: loss.layer, count });
  };
  const overrides = losses.filter(({ kind }) => kind === "override").reduce((sum, { instances }) => sum + instances.length, 0);
  return (
    <>
      <p>{t("compsrc.confirm.body")}</p>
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
          {item.differs ? <p className="lh-inspector-hint">{t("compsrc.waits")}</p> : null}
        </div>
      ))}
    </InspectorSection>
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
