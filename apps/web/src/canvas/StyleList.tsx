// V5-F05 (0.3.2): the saved styles in the library: rename one, take the look of the chosen layer into it, delete it.

import * as React from "react";
import { STYLE_KINDS, stylePlaces, type Document, type Node, type SavedStyle } from "@layouthero/core";
import { ConfirmDialog } from "../components/ConfirmDialog.tsx";
import { Button } from "../components/Button.tsx";
import { Menu } from "../components/Menu.tsx";
import { useI18n } from "../i18n/index.ts";
import { styleFrom } from "./styleEdits.ts";
import type { TokenCommandResult } from "./tokenCommand.ts";

export interface StyleListProps {
  document: Document;
  pageId: string;
  /** The chosen layer as the editor shows it, when exactly one is chosen. */
  selectedNode: Node | null;
  run: (result: TokenCommandResult, message: string) => boolean;
  /** Selects layers of the open page; absent when the canvas cannot be reached. */
  onShowLayers: ((ids: string[]) => void) | null;
}

export function StyleList({ document, pageId, selectedNode, run, onShowLayers }: StyleListProps) {
  const { t } = useI18n();
  const [renaming, setRenaming] = React.useState<{ id: string; name: string } | null>(null);
  const [deleting, setDeleting] = React.useState<string | null>(null);
  const styles = document.styles ?? [];
  const batch = (operations: Extract<TokenCommandResult, { ok: true }>["batch"]["operations"]): TokenCommandResult => ({ ok: true, batch: { expected_revision: document.manifest.revision, operations } });

  const rename = (event: React.FormEvent) => {
    event.preventDefault();
    const style = styles.find((item) => item.id.value === renaming?.id);
    const name = renaming?.name.trim();
    if (!style || !name) return;
    if (run(batch([{ kind: "UpdateStyle", id: style.id, patch: { name } }]), t("styles.renamed", { name }))) setRenaming(null);
  };

  const update = (style: SavedStyle) => {
    const look = selectedNode && styleFrom(selectedNode, style.kind, style.name);
    if (!look) return;
    const patch = {
      ...(style.kind === "appearance" ? { fills: look.fills ?? null, strokes: look.strokes ?? null } : {}),
      shadows: look.shadows ?? null,
      blur: look.blur ?? null,
      more_blur: look.more_blur ?? null,
    };
    run(batch([{ kind: "UpdateStyle", id: style.id, patch }]), t("styles.updated", { name: style.name }));
  };

  const gone = styles.find((style) => style.id.value === deleting) ?? null;
  const used = gone ? stylePlaces(document, gone.id.value) : [];
  const here = used.filter((node) => document.manifest.pages.some((page) => page.id.value === pageId && page.nodes.some((item) => item.id.value === node.id.value))).map((node) => node.id.value);

  return (
    <>
      {styles.length === 0 ? <p className="lh-inspector-hint">{t("styles.empty")}</p> : null}
      {STYLE_KINDS.map((kind) => {
        const list = styles.filter((style) => style.kind === kind);
        if (list.length === 0) return null;
        return (
          <section key={kind}>
            <h4 className="lh-library-group">{t(`styles.kind.${kind}`)}</h4>
            <ul className="lh-library-list">
              {list.map((style) => (
                <li key={style.id.value} className="lh-style-row" data-style={style.name}>
                  {renaming?.id === style.id.value ? (
                    <form className="lh-mode-name" onSubmit={rename}>
                      <input
                        className="lh-inspector-input"
                        aria-label={t("styles.name")}
                        // eslint-disable-next-line jsx-a11y/no-autofocus -- the person asked for this field
                        autoFocus
                        value={renaming.name}
                        onChange={(event) => setRenaming({ id: style.id.value, name: event.currentTarget.value })}
                        onKeyDown={(event) => {
                          if (event.key !== "Escape") return;
                          event.preventDefault();
                          event.stopPropagation();
                          setRenaming(null);
                        }}
                      />
                      <button type="submit" className="lh-inspector-button">{t("tokens.modes.save")}</button>
                    </form>
                  ) : (
                    <>
                      <span className="lh-style-name" dir="auto">{style.name}</span>
                      <span className="lh-library-meta">{t("library.refs", { count: stylePlaces(document, style.id.value).length })}</span>
                      <Menu
                        label={t("styles.menu", { name: style.name })}
                        triggerClassName="lh-inspector-button lh-inspector-button--icon"
                        items={[
                          { id: "rename", label: t("tokens.modes.rename"), onSelect: () => setRenaming({ id: style.id.value, name: style.name }) },
                          { id: "update", label: t("styles.update"), disabled: !selectedNode || selectedNode[kind === "appearance" ? "style" : "effect_style"] === style.id.value || styleFrom(selectedNode, kind, style.name) === null, onSelect: () => update(style) },
                          { id: "delete", label: t("sections.delete"), danger: true, onSelect: () => setDeleting(style.id.value) },
                        ]}
                      />
                    </>
                  )}
                </li>
              ))}
            </ul>
          </section>
        );
      })}
      <ConfirmDialog
        open={gone !== null}
        onClose={() => setDeleting(null)}
        tone="danger"
        title={t("styles.deleteTitle", { name: gone?.name ?? "" })}
        actions={
          <>
            <Button variant="ghost" data-autofocus onClick={() => setDeleting(null)}>{t("tokens.modes.cancel")}</Button>
            <Button variant="danger" onClick={() => {
              if (gone && run(batch([{ kind: "DeleteStyle", id: gone.id, detach: true }]), t("styles.deleted", { name: gone.name }))) setDeleting(null);
            }}>
              {t("sections.delete")}
            </Button>
          </>
        }
      >
        {used.length > 0 ? (
          <p>{t("styles.deleteUsed", { layers: used.slice(0, 8).map((node) => node.name).join(", ") + (used.length > 8 ? "…" : "") })}</p>
        ) : (
          <p>{t("styles.deleteFree")}</p>
        )}
        {here.length > 0 && onShowLayers ? (
          <button type="button" className="lh-inspector-button" onClick={() => {
            setDeleting(null);
            onShowLayers(here);
          }}>
            {t("library.values.showLayers")}
          </button>
        ) : null}
      </ConfirmDialog>
    </>
  );
}
