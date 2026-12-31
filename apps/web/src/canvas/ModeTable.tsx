// V5-F05 (0.3.2): the tokens of one collection with a column for each of its modes. A value is changed in its
// cell, a mode in the menu of its column. On a phone one mode shows at a time.

import * as React from "react";
import { createId, defaultModeId, effectiveArtworkTheme, tokenInMode, tokenResolver, type ArtworkTheme, type Document, type ModeChoice, type Operation, type Token } from "@layouthero/core";
import { ConfirmDialog } from "../components/ConfirmDialog.tsx";
import { Button } from "../components/Button.tsx";
import { Menu } from "../components/Menu.tsx";
import { useI18n } from "../i18n/index.ts";
import { shortList } from "../i18n/shownName.ts";
import { hexCode } from "./TokenRow.tsx";
import { ModeCellEditor } from "./ModeCellEditor.tsx";
import { inheritsFrom, namingMode, writeCell, type CellInput } from "./modeCell.ts";
import { updateTokenCommand, type TokenCommandResult } from "./tokenCommand.ts";
import { tokenValueText } from "./tokenValueText.ts";
import { NO_FILTER, leafName, tokenSections, tokenUses, type TokenGroup } from "./allTokens.ts";

/** Rows drawn when the table opens, and how many more one press adds. */
const ROWS_AT_ONCE = 100;

export interface ModeTableProps {
  document: Document;
  collectionId: string;
  pageId: string;
  run: (result: TokenCommandResult, message: string) => boolean;
  onClose: () => void;
  /** Selects layers of the open page; absent when the canvas cannot be reached. */
  onShowLayers: ((ids: string[]) => void) | null;
}

type Row = { group: string; level: number } | { token: Token; level: number };

function rowsOf(group: TokenGroup, level: number, into: Row[]): Row[] {
  if (group.label) into.push({ group: group.label, level });
  for (const token of group.tokens) into.push({ token, level });
  for (const child of group.groups) rowsOf(child, level + 1, into);
  return into;
}

export function ModeTable({ document, collectionId, pageId, run, onClose, onShowLayers }: ModeTableProps) {
  const { t, locale } = useI18n();
  const idPrefix = React.useId();
  const [theme, setTheme] = React.useState<ArtworkTheme>(() => effectiveArtworkTheme(document));
  const [editing, setEditing] = React.useState<{ token: string; mode: string } | null>(null);
  // The cell whose form just closed; its button takes the focus again.
  const back = React.useRef<string | null>(null);
  const close = () => {
    back.current = editing ? `${editing.token} ${editing.mode}` : null;
    setEditing(null);
    setInvalid(null);
  };
  /** The name being typed: of a new mode (`mode: null`) or of one that is renamed. */
  const [naming, setNaming] = React.useState<{ mode: string | null; name: string } | null>(null);
  const [deleting, setDeleting] = React.useState<string | null>(null);
  // Where the focus returns when a mode is not deleted, and whether "Add mode" takes it after one was, or after one was added.
  const askedFrom = React.useRef<HTMLElement | null>(null);
  const focusAdd = React.useRef(false);
  /** The mode whose name was being written: the button of its menu takes the focus back. */
  const focusHead = React.useRef<string | null>(null);
  const stopNaming = () => {
    if (naming?.mode) focusHead.current = naming.mode;
    else focusAdd.current = true;
    setNaming(null);
  };
  const [picked, setPicked] = React.useState<string | null>(null);
  const [limit, setLimit] = React.useState(ROWS_AT_ONCE);
  const [invalid, setInvalid] = React.useState<string | null>(null);

  const resolver = React.useMemo(() => tokenResolver(document.tokens), [document.tokens]);
  const uses = React.useMemo(() => tokenUses(document), [document]);
  const collection = (document.token_collections ?? []).find((item) => item.id.value === collectionId);
  if (!collection) return null;

  const modes = collection.modes ?? [];
  const fallback = defaultModeId(collection);
  // Without modes there is one column, the value itself.
  const columns = modes.length > 0 ? modes : [{ id: "", name: t("tokens.modes.value") }];
  const shownMode = columns.some((mode) => mode.id === picked) ? picked! : (fallback ?? "");
  const section = tokenSections(document, { ...NO_FILTER, collection: `in:${collectionId}` }, uses, () => "").find((item) => item.collection?.id.value === collectionId);
  const rows = section ? rowsOf(section.root, 0, []) : [];

  const change = (patch: Extract<Operation, { kind: "UpdateTokenCollection" }>["patch"] & { detach?: boolean }, message: string): boolean => {
    const { detach, ...rest } = patch;
    return run(
      { ok: true, batch: { expected_revision: document.manifest.revision, operations: [{ kind: "UpdateTokenCollection", id: collection.id, patch: rest, ...(detach ? { detach: true } : {}) }] } },
      message,
    );
  };

  const addOrRename = (event: React.FormEvent) => {
    event.preventDefault();
    const name = naming?.name.trim();
    if (!naming || !name) return;
    if (naming.mode !== null) {
      if (change({ modes: modes.map((mode) => (mode.id === naming.mode ? { id: mode.id, name } : mode)) }, t("tokens.modes.changed"))) stopNaming();
      return;
    }
    // The first mode that is added makes two: what there is now, and the new one.
    const before = modes.length > 0 ? modes : [{ id: createId().value, name: t("tokens.modes.first") }];
    const added = createId().value;
    if (!change({ modes: [...before, { id: added, name }] }, t("tokens.modes.added", { name }))) return;
    setNaming(null);
    // On a phone one mode shows at a time: the new one, or nothing seems to have happened.
    setPicked(added);
    focusAdd.current = true;
  };

  const move = (at: number, by: -1 | 1) => {
    const next = [...modes];
    const [mode] = next.splice(at, 1);
    next.splice(at + by, 0, mode!);
    // The default stays the same mode, also when another one comes first.
    change({ modes: next, default_mode: fallback }, t("tokens.modes.changed"));
  };

  const remove = (modeId: string) => {
    const name = modes.find((mode) => mode.id === modeId)?.name ?? "";
    focusAdd.current = true;
    if (change({ modes: modes.filter((mode) => mode.id !== modeId), detach: true }, t("tokens.modes.deleted", { name }))) setDeleting(null);
    else focusAdd.current = false;
  };

  const nameForm = (label: string) => (
    <form className="lh-mode-name" onSubmit={addOrRename}>
      <input
        className="lh-inspector-input"
        aria-label={label}
        // eslint-disable-next-line jsx-a11y/no-autofocus -- the person asked for this field
        autoFocus
        value={naming!.name}
        onChange={(event) => setNaming({ mode: naming!.mode, name: event.currentTarget.value })}
        onKeyDown={(event) => {
          if (event.key !== "Escape") return;
          event.preventDefault();
          stopNaming();
        }}
      />
      <button type="submit" className="lh-inspector-button">{t("tokens.modes.save")}</button>
    </form>
  );

  const cell = (token: Token, mode: { id: string; name: string }) => {
    const choice: ModeChoice = mode.id && mode.id !== fallback ? { [collectionId]: mode.id } : {};
    const seen = tokenInMode(token, choice, theme);
    const resolved = resolver.resolve(token.id, theme, choice);
    const from = mode.id ? inheritsFrom(token, collection, mode.id, theme) : null;
    const open = editing?.token === token.id.value && editing.mode === mode.id;
    const value = tokenValueText(document, seen, theme, locale, t, { ...resolver, resolve: (id, at) => resolver.resolve(id, at, choice) });
    const isDefault = !mode.id || mode.id === fallback;
    const entry = isDefault ? null : token.mode_values?.[mode.id];
    const reference = theme === "dark" ? "" : isDefault ? (token.alias?.value ?? "") : (entry?.alias ?? "");
    const themedReference = (() => {
      const own = (isDefault ? token.modes : entry?.modes)?.[theme];
      return typeof own === "object" && own !== null && "alias" in own ? String((own as { alias: unknown }).alias) : null;
    })();
    const save = (input: CellInput) => {
      const patch = writeCell(token, collection, mode.id || (fallback ?? ""), theme, input);
      if (run(updateTokenCommand({ document, id: token.id.value, patch }), t("tokens.modes.saved", { token: token.name, mode: mode.name }))) {
        close();
      }
    };
    const inherit = isDefault
      ? theme === "dark" && (token.modes?.dark ?? null) !== null ? t("tokens.modes.sameLight") : null
      : from === null ? t("tokens.modes.same", { mode: modes.find((item) => item.id === fallback)?.name ?? "" }) : null;
    return (
      <td key={mode.id} data-token={token.name} data-mode={mode.id} data-picked={mode.id === shownMode ? "" : undefined}>
        {open ? (
          <ModeCellEditor
            token={token}
            shown={resolved.ok ? resolved.value.typed : null}
            reference={themedReference ?? reference}
            choices={document.tokens.filter((item) => item.kind.kind === token.kind.kind && item.id.value !== token.id.value)}
            label={t("tokens.modes.edit", { token: token.name, mode: mode.name })}
            inherit={inherit}
            onSave={save}
            onCancel={close}
            onInvalid={setInvalid}
          />
        ) : (
          <button
            type="button"
            ref={(element) => {
              if (!element || back.current !== `${token.id.value} ${mode.id}`) return;
              back.current = null;
              element.focus();
            }}
            className={from === null ? "lh-mode-value" : "lh-mode-value lh-mode-value--inherited"}
            aria-label={`${t("tokens.modes.edit", { token: token.name, mode: mode.name })}: ${value}${from === null ? "" : `, ${t("tokens.modes.from", { mode: modes.find((item) => item.id === from)?.name ?? "" })}`}`}
            onClick={() => {
              setEditing({ token: token.id.value, mode: mode.id });
              setInvalid(null);
            }}
          >
            {resolved.ok && resolved.value.typed.kind === "color" ? <span className="lh-library-swatch" style={{ backgroundColor: hexCode(resolved.value.typed.value) }} aria-hidden="true" /> : null}
            <span dir="auto">{value}</span>
            {from === null ? null : <span className="lh-mode-from">{t("tokens.modes.from", { mode: modes.find((item) => item.id === from)?.name ?? "" })}</span>}
          </button>
        )}
      </td>
    );
  };

  const used = deleting ? namingMode(document, collectionId, deleting, pageId) : null;
  const deletingName = modes.find((mode) => mode.id === deleting)?.name ?? "";

  return (
    <ConfirmDialog
      open
      size="wide"
      onClose={onClose}
      title={t("tokens.modes.title", { name: collection.name })}
      actions={<Button variant="ghost" onClick={onClose}>{t("tokens.modes.done")}</Button>}
    >
      <div className="lh-mode-tools">
        <label className="lh-inspector-field">
          {t("tokens.modes.theme")}
          <select data-table-theme className="lh-inspector-input" value={theme} onChange={(event) => {
            setTheme(event.currentTarget.value as ArtworkTheme);
            setEditing(null);
          }}>
            <option value="light">{t("tokens.mode.light")}</option>
            <option value="dark">{t("tokens.mode.dark")}</option>
          </select>
        </label>
        {modes.length > 1 ? (
          <label className="lh-inspector-field lh-mode-pick">
            {t("tokens.modes.mode")}
            <select className="lh-inspector-input" value={shownMode} onChange={(event) => {
              setPicked(event.currentTarget.value);
              setEditing(null);
            }}>
              {modes.map((mode) => (
                <option key={mode.id} value={mode.id}>{mode.name}</option>
              ))}
            </select>
          </label>
        ) : null}
        {naming && naming.mode === null ? (
          nameForm(t("tokens.modes.newName"))
        ) : (
          <button
            type="button"
            className="lh-inspector-button"
            ref={(element) => {
              if (!element || !focusAdd.current) return;
              focusAdd.current = false;
              element.focus();
            }}
            onClick={() => setNaming({ mode: null, name: "" })}
          >
            {t("tokens.modes.add")}
          </button>
        )}
      </div>
      {invalid ? <p className="lh-inspector-status lh-inspector-status--error" role="alert">{invalid}</p> : null}
      {used ? (
        <div className="lh-mode-ask" role="alert">
          <p>{t("tokens.modes.deleteAsk", { name: deletingName })}</p>
          {used.names.length > 0 ? <p>{t("tokens.modes.deleteUsed", { layers: shortList(used.names) })}</p> : null}
          <div className="lh-inspector-actions">
            {used.here.length > 0 && onShowLayers ? (
              <button type="button" className="lh-inspector-button" onClick={() => {
                onClose();
                onShowLayers(used.here);
              }}>
                {t("library.values.showLayers")}
              </button>
            ) : null}
            {/* The question stands above the table: the focus goes to the answer that deletes nothing. */}
            {/* eslint-disable-next-line jsx-a11y/no-autofocus */}
            <button type="button" className="lh-inspector-button" autoFocus key={deleting} onClick={() => {
              askedFrom.current?.focus();
              setDeleting(null);
            }}>{t("tokens.modes.cancel")}</button>
            <button type="button" className="lh-inspector-button lh-inspector-button--danger" onClick={() => remove(deleting!)}>{t("tokens.modes.delete")}</button>
          </div>
        </div>
      ) : null}
      <div className="lh-mode-scroll">
        <table className="lh-mode-table">
          <thead>
            <tr>
              <th scope="col">{t("tokens.modes.token")}</th>
              {columns.map((mode, at) => (
                <th key={mode.id} scope="col" data-mode={mode.id} data-picked={mode.id === shownMode ? "" : undefined}>
                  {naming && naming.mode === mode.id ? (
                    nameForm(t("tokens.modes.rename"))
                  ) : (
                    <span
                      className="lh-mode-head"
                      ref={(element) => {
                        if (!element || focusHead.current !== mode.id) return;
                        focusHead.current = null;
                        element.querySelector("button")?.focus();
                      }}
                    >
                      <span dir="auto">{mode.name}</span>
                      {mode.id && mode.id === fallback ? <span className="lh-mode-from">{t("tokens.modes.default")}</span> : null}
                      {mode.id ? (
                        <Menu
                          overWindow
                          label={t("tokens.modes.menu", { name: mode.name })}
                          triggerClassName="lh-inspector-button lh-inspector-button--icon"
                          items={[
                            { id: `${idPrefix}-rename`, label: t("tokens.modes.rename"), onSelect: () => setNaming({ mode: mode.id, name: mode.name }) },
                            { id: `${idPrefix}-left`, label: t("tokens.modes.left"), disabled: at === 0, onSelect: () => move(at, -1) },
                            { id: `${idPrefix}-right`, label: t("tokens.modes.right"), disabled: at === columns.length - 1, onSelect: () => move(at, 1) },
                            { id: `${idPrefix}-default`, label: t("tokens.modes.makeDefault"), disabled: mode.id === fallback, onSelect: () => void change({ default_mode: mode.id }, t("tokens.modes.changed")) },
                            { id: `${idPrefix}-delete`, label: t("tokens.modes.delete"), danger: true, onSelect: () => {
                              // The menu has just given the focus back to its button.
                              askedFrom.current = window.document.activeElement as HTMLElement | null;
                              setDeleting(mode.id);
                            } },
                          ]}
                        />
                      ) : null}
                    </span>
                  )}
                </th>
              ))}
            </tr>
          </thead>
          <tbody>
            {rows.slice(0, limit).map((row) =>
              "group" in row ? (
                <tr key={`group ${row.level} ${row.group}`}>
                  <th className="lh-mode-group" colSpan={columns.length + 1} style={{ paddingInlineStart: `${4 + row.level * 10}px` }}>{row.group}</th>
                </tr>
              ) : (
                <tr key={row.token.id.value}>
                  <th scope="row" dir="auto" title={row.token.name} style={{ paddingInlineStart: `${4 + row.level * 10}px` }}>{leafName(row.token.name)}</th>
                  {columns.map((mode) => cell(row.token, mode))}
                </tr>
              ),
            )}
          </tbody>
        </table>
      </div>
      {rows.length === 0 ? <p className="lh-inspector-hint">{t("tokens.list.emptyCollection")}</p> : null}
      {rows.length > limit ? (
        <button type="button" className="lh-inspector-button" onClick={() => setLimit(limit + 2 * ROWS_AT_ONCE)}>{t("tokens.list.showMore", { count: rows.length - limit })}</button>
      ) : null}
    </ConfirmDialog>
  );
}
