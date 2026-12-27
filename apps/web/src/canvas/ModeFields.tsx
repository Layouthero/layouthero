// V5-F05 (0.3.2): the "Modes" part of the inspector. One choice for each collection that has modes, for the
// chosen layer, or for the page when no layer is chosen. Nothing chosen means the mode from around it.

import { defaultModeId, modeChoice, modeMapsAt, type Document, type Node, type Page } from "@layouthero/core";
import { InspectorSection } from "./InspectorSection.tsx";
import { useI18n } from "../i18n/index.ts";
import type { NodeCommandResult } from "./nodeCommand.ts";

export interface ModeFieldsProps {
  document: Document;
  page: Page;
  /** The chosen layer; without it the choice is the page's. */
  node?: Node | undefined;
  disabled: boolean;
  idPrefix: string;
  apply: (built: NodeCommandResult) => boolean;
}

export function ModeFields({ document, page, node, disabled, idPrefix, apply }: ModeFieldsProps) {
  const { t } = useI18n();
  const collections = document.token_collections ?? [];
  const offered = collections.filter((collection) => (collection.modes?.length ?? 0) > 1);
  if (offered.length === 0) return null;
  const own = (node ? node.modes : page.modes) ?? {};
  // What would hold if this layer named nothing: the maps around it, without its own.
  const around = node ? modeChoice(collections, ...modeMapsAt(document, node).slice(0, -1)) : {};

  const choose = (collectionId: string, mode: string) => {
    const next = { ...own };
    if (mode) next[collectionId] = mode;
    else delete next[collectionId];
    const modes = Object.keys(next).length > 0 ? next : null;
    apply({
      ok: true,
      batch: {
        expected_revision: document.manifest.revision,
        operations: [node ? { kind: "UpdateNode", id: node.id, patch: { modes } } : { kind: "SetPageModes", id: page.id, modes }],
      },
    });
  };

  const rows = offered.map((collection) => {
    const key = collection.id.value;
    const id = `${idPrefix}-mode-${key}`;
    const inherited = around[key] ?? defaultModeId(collection);
    const name = collection.modes!.find((mode) => mode.id === inherited)?.name ?? "";
    return (
      <div className="lh-inspector-row" key={key}>
        <label htmlFor={id}>{collection.name}</label>
        <select id={id} className="lh-inspector-input" data-mode-collection={key} value={own[key] ?? ""} disabled={disabled} onChange={(event) => choose(key, event.currentTarget.value)}>
          <option value="">{t(node ? "inspector.modes.inherit" : "inspector.modes.default", { name })}</option>
          {collection.modes!.map((mode) => (
            <option key={mode.id} value={mode.id}>
              {mode.name}
            </option>
          ))}
        </select>
      </div>
    );
  });

  const chosen = offered.filter((collection) => own[collection.id.value] !== undefined);
  return (
    <InspectorSection
      id={node ? "modes" : "page-modes"}
      title={t("inspector.modes.heading")}
      open={!node || node.kind === "frame" || chosen.length > 0}
      note={chosen.map((collection) => collection.modes!.find((mode) => mode.id === own[collection.id.value])?.name ?? "").join(", ")}
    >
      {rows}
    </InspectorSection>
  );
}
