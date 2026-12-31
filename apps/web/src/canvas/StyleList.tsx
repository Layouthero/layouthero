// V5-F05 (0.3.2): the saved styles in the library: rename one, take the look of the chosen layer into it, delete it.
// 0.4.10: folders from a `/` in a name, open at first; a folder renames by its whole path, empty lifts its styles.

import * as React from "react";
import { ChevronDown, ChevronRight } from "lucide-react";
import { STYLE_KINDS, duplicateStyle, renameStyleFolder, styleFolders, stylePlaces, overrideProperty, type Document, type Node, type SavedStyle, type StyleFolderEntry, type StyleKind } from "@layouthero/core";
import { ConfirmDialog } from "../components/ConfirmDialog.tsx";
import { Button } from "../components/Button.tsx";
import { Menu } from "../components/Menu.tsx";
import { useI18n } from "../i18n/index.ts";
import { layerWord, shortList } from "../i18n/shownName.ts";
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

/** The last part of a name: what a style or a folder shows inside its folder. */
const lastPart = (name: string): string => name.split("/").at(-1)?.trim() ?? name;

/** The closed-set keys of every folder above a style, in its own kind. */
export function folderKeysFor(style: Pick<SavedStyle, "kind" | "name">): string[] {
  const parts = style.name.split("/").map((part) => part.trim()).filter((part) => part.length > 0);
  return parts.slice(0, -1).map((_, index) => `${style.kind}:${parts.slice(0, index + 1).join("/")}`);
}

/** The styles of the same kind in the same folder, in the order of the document. */
function siblingsOf(document: Document, style: SavedStyle): SavedStyle[] {
  const parent = style.name.split("/").map((part) => part.trim()).slice(0, -1).join("/");
  return (document.styles ?? []).filter((item) => item.kind === style.kind && item.name.split("/").map((part) => part.trim()).slice(0, -1).join("/") === parent);
}

/** Whether the style stands at the top or the bottom of its folder. */
function moveBounds(style: SavedStyle, document: Document): { up: boolean; down: boolean } {
  const siblings = siblingsOf(document, style);
  const index = siblings.findIndex((item) => item.id.value === style.id.value);
  return { up: index <= 0, down: index < 0 || index >= siblings.length - 1 };
}

interface EntryHandlers {
  document: Document;
  kind: StyleKind;
  closed: ReadonlySet<string>;
  toggleClosed: (key: string) => void;
  renamingStyle: { id: string; name: string } | null;
  startStyleRename: (style: SavedStyle) => void;
  renamingFolder: { kind: StyleKind; path: string; name: string } | null;
  startFolderRename: (kind: StyleKind, path: string) => void;
  submitFolderRename: (event: React.FormEvent, path: string, kind: StyleKind) => void;
  startDelete: (id: string) => void;
  startDeleteFolder: (kind: StyleKind, path: string) => void;
  move: (style: SavedStyle, direction: "up" | "down") => void;
  duplicate: (style: SavedStyle) => void;
  update: (style: SavedStyle) => void;
  selectedNode: Node | null;
  onRenameStyleChange: (id: string, name: string) => void;
  cancelStyleRename: () => void;
  onRenameStyleSubmit: (id: string, name: string) => void;
  onFolderRenameChange: (path: string, name: string) => void;
  cancelFolderRename: () => void;
}

function StyleRowEntry({ style, handlers }: { style: SavedStyle; handlers: EntryHandlers }) {
  const { t } = useI18n();
  const { kind, renamingStyle, startStyleRename, startDelete, update, selectedNode, move, duplicate } = handlers;
  return (
    <li className="lh-style-row" data-style={style.name}>
      {renamingStyle?.id === style.id.value ? (
        <form className="lh-mode-name" onSubmit={(event) => {
          event.preventDefault();
          const name = renamingStyle.name.trim();
          if (!name) return;
          handlers.onRenameStyleSubmit(style.id.value, name);
        }}>
          <input
            className="lh-inspector-input"
            aria-label={t("styles.name")}
            // eslint-disable-next-line jsx-a11y/no-autofocus -- the person asked for this field
            autoFocus
            value={renamingStyle.name}
            onChange={(event) => handlers.onRenameStyleChange(style.id.value, event.currentTarget.value)}
            onKeyDown={(event) => {
              if (event.key !== "Escape") return;
              event.preventDefault();
              event.stopPropagation();
              handlers.cancelStyleRename();
            }}
          />
          <button type="submit" className="lh-inspector-button">{t("tokens.modes.save")}</button>
        </form>
      ) : (
        <>
          <span className="lh-style-name" dir="auto" title={style.name}>{lastPart(style.name)}</span>
          <span className="lh-library-meta">{t("library.refs", { count: stylePlaces(handlers.document, style.id.value).length })}</span>
          <Menu
            label={t("styles.menu", { name: style.name })}
            triggerTestId={`style-menu-${style.id.value}`}
            triggerClassName="lh-inspector-button lh-inspector-button--icon"
            items={[
              { id: "rename", label: t("tokens.modes.rename"), onSelect: () => startStyleRename(style) },
              { id: "update", label: t("styles.update"), disabled: !selectedNode || selectedNode[kind === "appearance" ? "style" : "effect_style"] === style.id.value || styleFrom(selectedNode, kind, style.name) === null, onSelect: () => update(style) },
              { id: "move-up", label: t("styles.moveUp"), disabled: moveBounds(style, handlers.document).up, onSelect: () => move(style, "up") },
              { id: "move-down", label: t("styles.moveDown"), disabled: moveBounds(style, handlers.document).down, onSelect: () => move(style, "down") },
              { id: "duplicate", label: t("styles.duplicate"), onSelect: () => duplicate(style) },
              { id: "delete", label: t("sections.delete"), danger: true, onSelect: () => startDelete(style.id.value) },
            ]}
          />
        </>
      )}
    </li>
  );
}

function StyleFolderEntry({ entry, prefix, handlers }: { entry: Extract<StyleFolderEntry, { kind: "folder" }>; prefix: readonly string[]; handlers: EntryHandlers }) {
  const { t } = useI18n();
  const fullPath = [...prefix, entry.name].join("/");
  const key = `${handlers.kind}:${fullPath}`;
  const expanded = !handlers.closed.has(key);
  const renaming = handlers.renamingFolder?.kind === handlers.kind && handlers.renamingFolder.path === fullPath;
  return (
    <li className="lh-style-folder">
      {renaming && handlers.renamingFolder ? (
        <form className="lh-mode-name" onSubmit={(event) => handlers.submitFolderRename(event, fullPath, handlers.kind)}>
          <input
            className="lh-inspector-input"
            aria-label={t("styles.folderName")}
            // eslint-disable-next-line jsx-a11y/no-autofocus -- the person asked for this field
            autoFocus
            value={handlers.renamingFolder.name}
            onChange={(event) => handlers.onFolderRenameChange(fullPath, event.currentTarget.value)}
            onKeyDown={(event) => {
              if (event.key !== "Escape") return;
              event.preventDefault();
              event.stopPropagation();
              handlers.cancelFolderRename();
            }}
          />
          <button type="submit" className="lh-inspector-button">{t("tokens.modes.save")}</button>
          <p className="lh-inspector-hint">{t("styles.folderEmptyHint")}</p>
        </form>
      ) : (
        <>
          <button
            type="button"
            className="lh-style-folder-toggle"
            aria-expanded={expanded}
            aria-label={entry.name}
            title={fullPath}
            onClick={() => handlers.toggleClosed(key)}
          >
            {expanded ? <ChevronDown size={14} aria-hidden="true" /> : <ChevronRight size={14} aria-hidden="true" />}
            <span className="lh-style-folder-name">{entry.name}</span>
          </button>
          <Menu
            label={t("styles.folderMenu", { name: fullPath })}
            triggerTestId={`style-folder-menu-${fullPath}`}
            triggerClassName="lh-inspector-button lh-inspector-button--icon lh-style-folder-menu"
            items={[
              { id: "rename", label: t("styles.renameFolder"), onSelect: () => handlers.startFolderRename(handlers.kind, fullPath) },
              { id: "delete", label: t("styles.deleteFolder"), danger: true, onSelect: () => handlers.startDeleteFolder(handlers.kind, fullPath) },
            ]}
          />
        </>
      )}
      {expanded && !renaming ? (
        <ul className="lh-library-list lh-style-folder-children">
          {entry.children.map((child, index) => (
            <StyleEntry key={child.kind === "style" ? child.style.id.value : `${fullPath}/${child.name}-${index}`} entry={child} prefix={[...prefix, entry.name]} handlers={handlers} />
          ))}
        </ul>
      ) : null}
    </li>
  );
}

function StyleEntry({ entry, prefix, handlers }: { entry: StyleFolderEntry; prefix: readonly string[]; handlers: EntryHandlers }) {
  return entry.kind === "folder"
    ? <StyleFolderEntry entry={entry} prefix={prefix} handlers={handlers} />
    : <StyleRowEntry style={entry.style} handlers={handlers} />;
}

/**
 * The copies of components that show one of `styles` and will not keep its corners: a copy holds one radius for a
 * layer, so corners that differ from each other, or are smoothed, cannot go along, and no radius takes away the
 * smoothing of the layer's own corners. A style without corners changes none.
 */
export function cornersLost(document: Document, styles: readonly SavedStyle[]): Node[] {
  const given = new Map(styles.flatMap((style) => (style.corners ? [[style.id.value, style.corners] as const] : [])));
  if (given.size === 0) return [];
  const layers = new Map(document.components.flatMap((component) => component.nodes).map((node) => [node.id.value, node]));
  const lost = (styleId: unknown, layerId: string | undefined): boolean => {
    const corners = given.get(styleId as string);
    const layer = layers.get(layerId ?? "");
    if (!corners || !layer || layer.kind === "text" || layer.kind === "ellipse") return false;
    return Boolean(corners.smooth || layer.surface?.corners?.smooth) || corners.radii.some((radius) => radius !== corners.radii[0]);
  };
  return [...document.manifest.pages, ...document.components].flatMap((holder) => holder.nodes.filter((node) => node.kind === "instance" && (
    lost(node.style, document.components.find((item) => item.id.value === node.component_ref?.value)?.root_node_id.value)
    || Object.entries(node.overrides).some(([key, value]) => overrideProperty(key) === "style" && lost(value, key.split("/").at(-1)!.split(".")[0]))
  )));
}

export function StyleList({ document, pageId, selectedNode, run, onShowLayers }: StyleListProps) {
  const { t, tCount } = useI18n();
  const [renaming, setRenaming] = React.useState<{ id: string; name: string } | null>(null);
  const [renamingFolder, setRenamingFolder] = React.useState<{ kind: StyleKind; path: string; name: string } | null>(null);
  const [deleting, setDeleting] = React.useState<string | null>(null);
  const [deletingFolder, setDeletingFolder] = React.useState<{ kind: StyleKind; path: string } | null>(null);
  const [focusStyleId, setFocusStyleId] = React.useState<string | null>(null);
  const [closed, setClosed] = React.useState<ReadonlySet<string>>(new Set());
  const styles = document.styles ?? [];
  const batch = (operations: Extract<TokenCommandResult, { ok: true }>["batch"]["operations"]): TokenCommandResult => ({ ok: true, batch: { expected_revision: document.manifest.revision, operations } });

  const rename = (id: string, name: string) => {
    const style = styles.find((item) => item.id.value === id);
    if (!style || !name) return;
    if (run(batch([{ kind: "UpdateStyle", id: style.id, patch: { name } }]), t("styles.renamed", { name }))) setRenaming(null);
  };

  const submitFolderRename = (event: React.FormEvent, path: string, kindForRename: StyleKind) => {
    event.preventDefault();
    const value = renamingFolder?.name.trim() ?? "";
    if (renamingFolder?.kind !== kindForRename || renamingFolder.path !== path) return;
    if (value === path) { setRenamingFolder(null); return; }
    const built = renameStyleFolder(document, path, value, kindForRename);
    if (run({ ok: true, batch: built }, value ? t("styles.folderRenamed", { from: path, to: value }) : t("styles.folderLifted", { name: path }))) setRenamingFolder(null);
  };

  const openFolderOf = (style: SavedStyle) => {
    const keys = folderKeysFor(style);
    if (keys.length === 0) return;
    setClosed((current) => {
      const next = new Set(current);
      for (const key of keys) next.delete(key);
      return next;
    });
  };

  const move = (style: SavedStyle, direction: "up" | "down") => {
    const siblings = siblingsOf(document, style);
    const index = siblings.findIndex((item) => item.id.value === style.id.value);
    const neighbour = siblings[index + (direction === "up" ? -1 : 1)];
    if (!neighbour) return;
    const target = (document.styles ?? []).findIndex((item) => item.id.value === neighbour.id.value);
    if (target < 0) return;
    if (run(batch([{ kind: "MoveStyle", id: style.id, index: target }]), t("styles.moved", { name: style.name }))) openFolderOf(style);
  };

  const update = (style: SavedStyle) => {
    const look = selectedNode && styleFrom(selectedNode, style.kind, style.name);
    if (!look) return;
    const patch = {
      ...(style.kind === "appearance" ? { fills: look.fills ?? null, strokes: look.strokes ?? null } : {}),
      // Corners are taken only when the style already has them; a sharp layer then gives `null`.
      ...(style.kind === "appearance" && style.corners !== undefined ? { corners: look.corners ?? null } : {}),
      shadows: look.shadows ?? null,
      blur: look.blur ?? null,
      more_blur: look.more_blur ?? null,
    };
    run(batch([{ kind: "UpdateStyle", id: style.id, patch }]), t("styles.updated", { name: style.name }));
  };

  const gone = styles.find((style) => style.id.value === deleting) ?? null;
  const used = gone ? stylePlaces(document, gone.id.value) : [];
  const squared = cornersLost(document, gone ? [gone] : []);
  const here = used.filter((node) => document.manifest.pages.some((page) => page.id.value === pageId && page.nodes.some((item) => item.id.value === node.id.value))).map((node) => node.id.value);

  const folderStyles = deletingFolder
    ? styles.filter((style) => {
        if (style.kind !== deletingFolder.kind) return false;
        const parts = style.name.split("/").map((part) => part.trim());
        const pathParts = deletingFolder.path.split("/");
        return parts.length > pathParts.length && pathParts.every((part, index) => parts[index] === part);
      })
    : [];
  const folderUsed = [...new Map(folderStyles.flatMap((style) => stylePlaces(document, style.id.value)).map((node) => [node.id.value, node])).values()];
  const folderSquared = cornersLost(document, folderStyles);
  const folderHere = folderUsed.filter((node) => document.manifest.pages.some((page) => page.id.value === pageId && page.nodes.some((item) => item.id.value === node.id.value))).map((node) => node.id.value);

  const handlersFor = (kind: StyleKind): EntryHandlers => ({
    kind,
    closed,
    toggleClosed: (key) => setClosed((current) => {
      const next = new Set(current);
      if (next.has(key)) next.delete(key); else next.add(key);
      return next;
    }),
    renamingStyle: renaming,
    startStyleRename: (style) => setRenaming({ id: style.id.value, name: style.name }),
    renamingFolder,
    startFolderRename: (kind, path) => setRenamingFolder({ kind, path, name: path }),
    submitFolderRename,
    startDelete: (id) => setDeleting(id),
    startDeleteFolder: (kind, path) => setDeletingFolder({ kind, path }),
    move,
    duplicate,
    update,
    selectedNode,
    document,
    onRenameStyleChange: (id, name) => setRenaming({ id, name }),
    cancelStyleRename: () => setRenaming(null),
    onRenameStyleSubmit: rename,
    onFolderRenameChange: (_path, name) => setRenamingFolder((current) => (current ? { ...current, name } : current)),
    cancelFolderRename: () => setRenamingFolder(null),
  });

  // A duplicated row is new: give it the focus once the list has shown it.
  React.useEffect(() => {
    if (!focusStyleId) return;
    const trigger = globalThis.document.querySelector<HTMLElement>(`[data-testid="style-menu-${focusStyleId}"]`);
    if (!trigger) return;
    trigger.focus();
    setFocusStyleId(null);
  }, [focusStyleId, document]);

  const duplicate = (style: SavedStyle) => {
    const parts = style.name.split("/").map((part) => part.trim());
    const name = [...parts.slice(0, -1), `${parts.at(-1) ?? style.name}${t("styles.copySuffix")}`].join("/");
    const built = duplicateStyle(document, style.id.value, name);
    if (!built) return;
    const copy = built.operations.find((op) => op.kind === "CreateStyle");
    if (run({ ok: true, batch: built }, t("styles.duplicated", { name }))) {
      openFolderOf(style);
      if (copy?.kind === "CreateStyle") setFocusStyleId(copy.style.id.value);
    }
  };

  return (
    <>
      {styles.length === 0 ? <p className="lh-inspector-hint">{t("styles.empty")}</p> : null}
      {STYLE_KINDS.map((kind) => {
        const entries = styleFolders(styles.filter((style) => style.kind === kind));
        if (entries.length === 0) return null;
        return (
          <section key={kind}>
            <h4 className="lh-library-group">{t(`styles.kind.${kind}`)}</h4>
            <ul className="lh-library-list">
              {entries.map((entry) => (
                <StyleEntry key={entry.kind === "style" ? entry.style.id.value : entry.name} entry={entry} prefix={[]} handlers={handlersFor(kind)} />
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
          <p>{t(squared.length > 0 ? "styles.deleteUsedSome" : "styles.deleteUsed", { layers: shortList(used.map((layer) => layerWord(layer.name))) })}</p>
        ) : (
          <p>{t("styles.deleteFree")}</p>
        )}
        {squared.length > 0 ? <p>{t("styles.deleteCorners", { layers: shortList(squared.map((layer) => layerWord(layer.name))) })}</p> : null}
        {here.length > 0 && onShowLayers ? (
          <button type="button" className="lh-inspector-button" onClick={() => {
            setDeleting(null);
            onShowLayers(here);
          }}>
            {t("library.values.showLayers")}
          </button>
        ) : null}
      </ConfirmDialog>
      <ConfirmDialog
        open={deletingFolder !== null && folderStyles.length > 0}
        onClose={() => setDeletingFolder(null)}
        tone="danger"
        title={t("styles.deleteFolderTitle", { name: deletingFolder?.path ?? "" })}
        actions={
          <>
            <Button variant="ghost" data-autofocus onClick={() => setDeletingFolder(null)}>{t("tokens.modes.cancel")}</Button>
            <Button variant="danger" onClick={() => {
              if (deletingFolder && folderStyles.length > 0 && run(batch(folderStyles.map((style) => ({ kind: "DeleteStyle", id: style.id, detach: true }))), tCount("styles.folderDeleted", folderStyles.length, { name: deletingFolder.path }))) setDeletingFolder(null);
            }}>
              {t("styles.deleteFolder")}
            </Button>
          </>
        }
      >
        <p>{tCount("styles.deleteFolderCount", folderStyles.length)}</p>
        {folderUsed.length > 0 ? (
          <p>{t(folderSquared.length > 0 ? "styles.deleteFolderUsedSome" : "styles.deleteFolderUsed", { layers: shortList(folderUsed.map((layer) => layerWord(layer.name))) })}</p>
        ) : (
          <p>{t("styles.deleteFolderFree")}</p>
        )}
        {folderSquared.length > 0 ? <p>{t("styles.deleteCorners", { layers: shortList(folderSquared.map((layer) => layerWord(layer.name))) })}</p> : null}
        {folderHere.length > 0 && onShowLayers ? (
          <button type="button" className="lh-inspector-button" onClick={() => {
            setDeletingFolder(null);
            onShowLayers(folderHere);
          }}>
            {t("library.values.showLayers")}
          </button>
        ) : null}
      </ConfirmDialog>
    </>
  );
}
