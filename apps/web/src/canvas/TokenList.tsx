// V5-F05 (0.3.1): the list of all tokens: a search and a filter, collections that open and close, groups
// by name inside them, one line per token, and the changes of many at once.

import * as React from "react";
import { flushSync } from "react-dom";
import { ArrowDown, ArrowUp, Braces, CaseSensitive, Copy, Hash, ListFilter, Plus, Square, SquareRoundCorner, ToggleLeft, Trash2, Type } from "lucide-react";
import { createId, type Document, type Token, type TokenResolver, type TokenScope } from "@layouthero/core";
import { ConfirmDialog } from "../components/ConfirmDialog.tsx";
import { Button } from "../components/Button.tsx";
import { useI18n } from "../i18n/index.ts";
import { shortList } from "../i18n/shownName.ts";
import { TokenRow, TokenSwatches } from "./TokenRow.tsx";
import type { TokenCommandResult } from "./tokenCommand.ts";
import { layersUsing, useWords } from "./variableEdits.ts";
import { TokenDeletionNotes } from "./TokenDeletionNotes.tsx";
import { tokenDeletionNotes } from "./tokenCommand.ts";
import { ModeTable } from "./ModeTable.tsx";
import {
  NO_FILTER,
  deleteTokens,
  duplicateTokens,
  leafName,
  moveByOne,
  moveToCollection,
  setScopes,
  sharedScopes,
  tokenSections,
  tokenUses,
  type TokenFilter,
  type TokenGroup,
  type TokenKindName,
  type TokenSection,
} from "./allTokens.ts";

export const TOKEN_KINDS: readonly TokenKindName[] = ["color", "number", "spacing", "radius", "typography", "text", "boolean", "font_family", "font_weight", "text_case", "shadow"];

const MARKS: Partial<Record<TokenKindName, React.ComponentType<{ size?: number; "aria-hidden"?: boolean }>>> = {
  number: Hash,
  spacing: Braces,
  radius: SquareRoundCorner,
  typography: Type,
  text: Type,
  boolean: ToggleLeft,
  font_family: Type,
  font_weight: Type,
  text_case: CaseSensitive,
  shadow: Square,
};

/** Rows drawn when the list opens or is searched, and how many more one press adds. */
const ROWS_AT_ONCE = 100;
const ROWS_MORE = 200;

export interface TokenListProps {
  document: Document;
  /** The token whose form is open. */
  openId: string | null;
  onOpen: (token: Token) => void;
  valueOf: (token: Token) => string;
  /** Built once for the whole list: every row asks for its values. */
  resolver: TokenResolver;
  run: (result: TokenCommandResult, message: string) => boolean;
  /** Selects layers of the open page; absent when the canvas cannot be reached. */
  onShowLayers: ((ids: string[]) => void) | null;
  pageId: string;
}

export function TokenList({ document, openId, onOpen, valueOf, resolver, run, onShowLayers, pageId }: TokenListProps) {
  const { t } = useI18n();
  const idPrefix = React.useId();
  const [filter, setFilter] = React.useState<TokenFilter>(NO_FILTER);
  const [filtering, setFiltering] = React.useState(false);
  const [selecting, setSelecting] = React.useState(false);
  const [picked, setPicked] = React.useState<ReadonlySet<string>>(new Set());
  const [closed, setClosed] = React.useState<ReadonlySet<string>>(new Set());
  const [deleting, setDeleting] = React.useState(false);
  /** The collection whose table of modes is open. */
  const [table, setTable] = React.useState<string | null>(null);
  const [newCollection, setNewCollection] = React.useState<string | null>(null);
  const selectButton = React.useRef<HTMLButtonElement>(null);
  const collectionButton = React.useRef<HTMLButtonElement>(null);
  /** The form of a new collection goes away with its focus: the button that opened it is there again. */
  const closeCollection = () => {
    flushSync(() => setNewCollection(null));
    collectionButton.current?.focus();
  };
  // Rows asked for beyond the first ones, per section, of the search and filter they were asked under.
  const [asked, setAsked] = React.useState<{ under: string; rows: Record<string, number> }>({ under: "", rows: {} });

  const uses = React.useMemo(() => tokenUses(document), [document]);
  const sections = tokenSections(document, filter, uses, valueOf);
  const shown = sections.reduce((sum, section) => sum + section.count, 0);
  const collections = document.token_collections ?? [];
  // A token that was removed or undone leaves no tick behind.
  const chosen = new Set(document.tokens.filter((token) => picked.has(token.id.value)).map((token) => token.id.value));
  const narrowed = filter.query.trim() !== "" || filter.kind !== "" || filter.only !== "" || collections.some((collection) => filter.collection === `in:${collection.id.value}`) || filter.collection === "none";
  /** With nothing but loose tokens there is no collection to name. */
  const headed = collections.length > 0;

  const toggle = (set: ReadonlySet<string>, id: string): Set<string> => {
    const next = new Set(set);
    if (!next.delete(id)) next.add(id);
    return next;
  };
  const many = (result: TokenCommandResult, message: string): boolean => run(result, message);

  const row = (token: Token) => {
    const use = uses.get(token.id.value);
    const layers = use?.layers.size ?? 0;
    const outside = use?.outside.size ?? 0;
    const Mark = MARKS[token.kind.kind];
    return (
      <TokenRow
        key={token.id.value}
        name={leafName(token.name)}
        title={token.name}
        value={valueOf(token)}
        about={token.description}
        uses={t("library.refs", { count: layers }) + (outside > 0 ? ` · ${t("tokens.list.outside", { count: outside })}` : "")}
        warn={outside > 0}
        active={openId === token.id.value}
        onOpen={() => onOpen(token)}
        check={selecting ? { label: t("tokens.list.choose", { name: token.name }), checked: chosen.has(token.id.value), onChange: () => setPicked(toggle(chosen, token.id.value)) } : null}
      >
        {token.kind.kind === "color" ? <TokenSwatches tokens={document.tokens} token={token} resolver={resolver} /> : Mark ? <span className="lh-token-mark"><Mark size={13} aria-hidden /></span> : null}
      </TokenRow>
    );
  };

  /** The rows of a group and of the groups inside it, until `room` is used up. */
  const group = (node: TokenGroup, level: number, room: { left: number }): React.ReactNode => {
    if (room.left <= 0) return null;
    const own = node.tokens.slice(0, room.left);
    room.left -= own.length;
    return (
    <React.Fragment key={node.path}>
      {node.label ? (
        <h5 className="lh-library-group lh-token-group" style={{ paddingInlineStart: `${7 + (level - 1) * 10}px` }} title={node.label}>
          {node.label}
        </h5>
      ) : null}
      {own.length > 0 ? (
        <ul className="lh-library-list" style={{ paddingInlineStart: `${Math.max(0, level) * 10}px` }}>
          {own.map(row)}
        </ul>
      ) : null}
      {node.groups.map((child) => group(child, level + 1, room))}
    </React.Fragment>
    );
  };

  const isOpen = (id: string): boolean => !headed || narrowed || !closed.has(id);
  // About a hundred rows at once, shared by the open sections: more of them make every change of the list slow.
  const openSections = sections.filter((section) => section.count > 0 && isOpen(section.collection?.id.value ?? "")).length;
  const share = Math.max(10, Math.floor(ROWS_AT_ONCE / Math.max(1, openSections)));
  const under = JSON.stringify(filter);
  const extra = asked.under === under ? asked.rows : {};
  const rowsOf = (id: string, count: number, root: TokenGroup): React.ReactNode => {
    const limit = share + (extra[id] ?? 0);
    return (
      <>
        {group(root, 0, { left: limit })}
        {count > limit ? (
          <button type="button" className="lh-inspector-button" onClick={() => setAsked({ under, rows: { ...extra, [id]: (extra[id] ?? 0) + ROWS_MORE } })}>
            {t("tokens.list.showMore", { count: count - limit })}
          </button>
        ) : null}
      </>
    );
  };

  const section = ({ collection, count, root }: TokenSection) => {
    const id = collection?.id.value ?? "";
    if (!headed) return <div key={id} className="lh-token-section">{rowsOf(id, count, root)}</div>;
    const name = collection?.name ?? t("tokens.list.noCollection");
    // What is searched for is shown, closed or not.
    const open = isOpen(id);
    return (
      <section key={id} className="lh-token-section" data-collection={name}>
        <div className="lh-token-section-bar">
          <h4>
            <button type="button" className="lh-token-section-head" aria-expanded={open} onClick={() => setClosed(toggle(closed, id))}>
              <span dir="auto">{name}</span>
              <span className="lh-library-meta">{count}</span>
            </button>
          </h4>
          {collection ? (
            <button type="button" className="lh-inspector-button" aria-label={t("tokens.modes.tableOf", { name })} onClick={() => setTable(id)}>
              {t("tokens.modes.table")}
            </button>
          ) : null}
        </div>
        {open ? rowsOf(id, count, root) : null}
        {open && collection && count === 0 ? <p className="lh-inspector-hint">{t("tokens.list.emptyCollection")}</p> : null}
      </section>
    );
  };

  const addCollection = (event: React.FormEvent) => {
    event.preventDefault();
    const name = newCollection?.trim();
    if (!name) return;
    const built: TokenCommandResult = { ok: true, batch: { expected_revision: document.manifest.revision, operations: [{ kind: "CreateTokenCollection", collection: { id: createId(), name } }] } };
    if (run(built, t("tokens.list.collectionAdded", { name }))) closeCollection();
  };

  const scopes = sharedScopes(document, chosen);
  const usedBy = deleting ? [...new Map([...chosen].flatMap((id) => layersUsing(document, id)).map((use) => [use.nodeId, use])).values()] : [];
  const usedHere = usedBy.filter((use) => use.pageId === pageId).map((use) => use.nodeId);
  const notes = tokenDeletionNotes(document, deleting ? [...chosen] : []);
  const inUse = [...chosen].some((id) => (uses.get(id)?.aliases ?? 0) > 0) || usedBy.length > 0;

  return (
    <>
      <div className="lh-token-tools">
        <input
          type="search"
          className="lh-inspector-input"
          aria-label={t("tokens.list.search")}
          placeholder={t("tokens.list.searchShort")}
          value={filter.query}
          onChange={(event) => setFilter({ ...filter, query: event.currentTarget.value })}
        />
        <button type="button" className="lh-inspector-button lh-inspector-button--icon" aria-pressed={filtering} aria-expanded={filtering} title={t("tokens.list.filter")} onClick={() => {
          setFiltering(!filtering);
          if (filtering) setFilter({ ...NO_FILTER, query: filter.query });
        }}>
          <ListFilter size={15} aria-hidden="true" />
          <span className="lh-sr-only">{t("tokens.list.filter")}</span>
        </button>
        <button ref={selectButton} type="button" className="lh-inspector-button" aria-pressed={selecting} onClick={() => {
          setSelecting(!selecting);
          setPicked(new Set());
        }}>
          {t(selecting ? "tokens.list.done" : "tokens.list.select")}
        </button>
      </div>
      {filtering ? (
        <div className="lh-inspector-grid">
          <label className="lh-inspector-field">
            {t("library.metric.kind")}
            <select className="lh-inspector-input" value={filter.kind} onChange={(event) => setFilter({ ...filter, kind: event.currentTarget.value as TokenFilter["kind"] })}>
              <option value="">{t("tokens.list.allKinds")}</option>
              {TOKEN_KINDS.map((kind) => (
                <option key={kind} value={kind}>{t(`tokens.kind.${kind}`)}</option>
              ))}
            </select>
          </label>
          {collections.length > 0 ? (
            <label className="lh-inspector-field">
              {t("tokens.list.collection")}
              <select className="lh-inspector-input" value={filter.collection} onChange={(event) => setFilter({ ...filter, collection: event.currentTarget.value as TokenFilter["collection"] })}>
                <option value="">{t("tokens.list.allCollections")}</option>
                {collections.map((collection) => (
                  <option key={collection.id.value} value={`in:${collection.id.value}`}>{collection.name}</option>
                ))}
                <option value="none">{t("tokens.list.noCollection")}</option>
              </select>
            </label>
          ) : null}
          <label className="lh-inspector-field">
            {t("tokens.list.show")}
            <select className="lh-inspector-input" value={filter.only} onChange={(event) => setFilter({ ...filter, only: event.currentTarget.value as TokenFilter["only"] })}>
              <option value="">{t("tokens.list.showAll")}</option>
              <option value="unused">{t("tokens.list.showUnused")}</option>
              <option value="outside">{t("tokens.list.showOutside")}</option>
            </select>
          </label>
        </div>
      ) : null}
      {selecting ? (
        <div className="lh-token-bar" role="group" aria-label={t("tokens.list.many")}>
          <p className="lh-inspector-hint" role="status">{t("tokens.list.chosen", { count: chosen.size })}</p>
          <div className="lh-inspector-actions">
            <button type="button" className="lh-inspector-button" onClick={() => setPicked(new Set(sections.flatMap(tokensOf)))}>{t("tokens.list.all", { count: shown })}</button>
            {/* Together, so that a narrow panel moves all four to the next line. */}
            <div className="lh-inspector-actions lh-token-bar-icons">
              <button type="button" className="lh-inspector-button lh-inspector-button--icon" disabled={chosen.size === 0} title={t("tokens.list.up")} onClick={() => many(moveByOne(document, chosen, -1), t("tokens.list.moved", { count: chosen.size }))}>
                <ArrowUp size={15} aria-hidden="true" />
                <span className="lh-sr-only">{t("tokens.list.up")}</span>
              </button>
              <button type="button" className="lh-inspector-button lh-inspector-button--icon" disabled={chosen.size === 0} title={t("tokens.list.down")} onClick={() => many(moveByOne(document, chosen, 1), t("tokens.list.moved", { count: chosen.size }))}>
                <ArrowDown size={15} aria-hidden="true" />
                <span className="lh-sr-only">{t("tokens.list.down")}</span>
              </button>
              <button type="button" className="lh-inspector-button lh-inspector-button--icon" disabled={chosen.size === 0} title={t("tokens.list.duplicate")} onClick={() => many(duplicateTokens(document, chosen, t("tokens.list.copySuffix")), t("tokens.list.duplicated", { count: chosen.size }))}>
                <Copy size={15} aria-hidden="true" />
                <span className="lh-sr-only">{t("tokens.list.duplicate")}</span>
              </button>
              <button type="button" className="lh-inspector-button lh-inspector-button--icon lh-inspector-button--danger" disabled={chosen.size === 0} title={t("sections.delete")} onClick={() => setDeleting(true)}>
                <Trash2 size={15} aria-hidden="true" />
                <span className="lh-sr-only">{t("sections.delete")}</span>
              </button>
            </div>
          </div>
          {collections.length > 0 ? (
            <select className="lh-inspector-input" aria-label={t("tokens.list.moveTo")} value="?" disabled={chosen.size === 0} onChange={(event) => {
              const to = event.currentTarget.value;
              many(moveToCollection(document, chosen, to === "" ? null : to), t("tokens.list.moved", { count: chosen.size }));
            }}>
              <option value="?" disabled>{t("tokens.list.moveTo")}</option>
              {collections.map((collection) => (
                <option key={collection.id.value} value={collection.id.value}>{collection.name}</option>
              ))}
              <option value="">{t("tokens.list.noCollection")}</option>
            </select>
          ) : null}
          {scopes.length > 0 ? (
            <select className="lh-inspector-input" aria-label={t("tokens.list.useOnly")} value="?" onChange={(event) => {
              const to = event.currentTarget.value;
              many(setScopes(document, chosen, to === "" ? null : [to as TokenScope]), t("tokens.list.scoped", { count: chosen.size }));
            }}>
              <option value="?" disabled>{t("tokens.list.useOnly")}</option>
              <option value="">{t("tokens.list.anywhere")}</option>
              {scopes.map((scope) => (
                <option key={scope} value={scope}>{t(`tokens.scope.${scope}`)}</option>
              ))}
            </select>
          ) : null}
        </div>
      ) : null}
      {document.tokens.length === 0 ? <p className="lh-inspector-hint">{t("tokens.list.about")}</p> : null}
      {narrowed && shown === 0 ? <p className="lh-inspector-hint" role="status">{t("tokens.list.noMatch")}</p> : null}
      {sections.map(section)}
      {newCollection === null ? (
        <button ref={collectionButton} type="button" className="lh-library-add" onClick={() => setNewCollection("")}>
          <Plus size={15} aria-hidden="true" />
          {t("tokens.list.newCollection")}
        </button>
      ) : (
        <form className="lh-token-tools" onSubmit={addCollection}>
          <input
            id={`${idPrefix}-collection`}
            className="lh-inspector-input"
            aria-label={t("tokens.list.collectionName")}
            placeholder={t("tokens.list.collectionName")}
            // eslint-disable-next-line jsx-a11y/no-autofocus -- the person asked for this field
            autoFocus
            value={newCollection}
            onChange={(event) => setNewCollection(event.currentTarget.value)}
            onKeyDown={(event) => {
              if (event.key === "Escape") closeCollection();
            }}
          />
          <button type="submit" className="lh-inspector-button">{t("tokens.list.add")}</button>
        </form>
      )}
      {table ? <ModeTable document={document} collectionId={table} pageId={pageId} run={run} onClose={() => setTable(null)} onShowLayers={onShowLayers} /> : null}
      <ConfirmDialog
        open={deleting}
        onClose={() => setDeleting(false)}
        tone="danger"
        title={t("tokens.list.deleteTitle", { count: chosen.size })}
        actions={
          <>
            <Button variant="ghost" data-autofocus onClick={() => setDeleting(false)}>{t("complib.removeAxisCancel")}</Button>
            <Button variant="danger" onClick={() => {
              setDeleting(false);
              if (!run(deleteTokens(document, chosen, true), t("tokens.list.deleted", { count: chosen.size }))) return;
              setPicked(new Set());
              // The button of the bar that opened the question has nothing chosen now and is switched off.
              requestAnimationFrame(() => selectButton.current?.focus());
            }}>
              {t("sections.delete")}
            </Button>
          </>
        }
      >
        <p>{t(!inUse ? "tokens.list.deleteFree" : notes.changed.length > 0 ? "tokens.list.deleteUsedChanged" : "tokens.list.deleteUsed")}</p>
        <TokenDeletionNotes {...notes} />
        {usedBy.length > 0 ? <p>{t("library.deleteToken.layers", { layers: shortList(usedBy.map(useWords)) })}</p> : null}
        {usedHere.length > 0 && onShowLayers ? (
          <button type="button" className="lh-inspector-button" onClick={() => {
            setDeleting(false);
            onShowLayers(usedHere);
          }}>
            {t("library.values.showLayers")}
          </button>
        ) : null}
      </ConfirmDialog>
    </>
  );
}

function tokensOf(section: TokenSection): string[] {
  const walk = (group: TokenGroup): string[] => [...group.tokens.map((token) => token.id.value), ...group.groups.flatMap(walk)];
  return walk(section.root);
}
