import * as React from "react";
import { ChevronDown, ChevronRight, Eye, EyeOff, Lock, LockOpen, SlidersHorizontal, SquareDashed, Variable } from "lucide-react";
import type { MessageKey, MessageParams } from "../i18n/index.ts";
import { layerLabel } from "../i18n/shownName.ts";
import { layerFlagsText, layerRowText } from "../i18n/layerKind.ts";
import { NodeKindIcon } from "./NodeKindIcon.tsx";
import "./element.css";
import type { DropZone } from "./hierarchyCommand.ts";
import type { Row } from "./LayerTree.tsx";

/**
 * Row events of the layer tree. The object is created once per tree and always calls the latest
 * handler, so a row's props do not change when the document, the selection or a callback's closure
 * does (K07). What a handler does stays in LayerTree.
 */
export interface RowHandlers {
  pointerDown: (event: React.PointerEvent<HTMLDivElement>, row: Row) => void;
  contextMenu: (event: React.MouseEvent<HTMLDivElement>, row: Row) => void;
  doubleClick: (event: React.MouseEvent<HTMLDivElement>, row: Row) => void;
  click: (event: React.MouseEvent<HTMLDivElement>, row: Row) => void;
  setExpanded: (row: Row, open: boolean) => void;
  toggleFlag: (row: Row, field: "locked" | "visible") => void;
  renameChange: (value: string) => void;
  renameFinish: (row: Row, commit: boolean) => void;
}

export interface LayerRowViewProps {
  row: Row;
  domId: string;
  active: boolean;
  selected: boolean;
  expanded: boolean;
  dropZone: DropZone | undefined;
  dropInvalid: boolean;
  dragging: boolean;
  renaming: boolean;
  /** Only read while `renaming`; every other row gets the same empty string. */
  renameDraft: string;
  sectionName: string | undefined;
  showActions: boolean;
  renameInputRef: React.RefObject<HTMLInputElement | null>;
  handlers: RowHandlers;
  t: (key: MessageKey, params?: MessageParams) => string;
}

/** Every level begins as much further in. From the ninth on by less: the deepest names would have no room left. */
const layerIndent = (level: number): number => 8 + Math.min(level - 1, 8) * 12 + Math.max(0, level - 9) * 4;

/**
 * One row of the layer tree. Memoised: with stable `row` objects and a stable `handlers` object a
 * commit that changes only geometry leaves every row's props equal, so no row re-renders.
 */
export const LayerRowView = React.memo(function LayerRowView({
  row,
  domId,
  active,
  selected,
  expanded,
  dropZone,
  dropInvalid,
  dragging,
  renaming,
  renameDraft,
  sectionName,
  showActions,
  renameInputRef,
  handlers,
  t,
}: LayerRowViewProps) {
  const flags = layerFlagsText(t, row);
  return (
    <div
      id={domId}
      role="treeitem"
      data-node-id={row.id}
      data-filter-context={row.context ? "true" : undefined}
      aria-level={row.level}
      aria-posinset={row.siblingPos}
      aria-setsize={row.siblingCount}
      aria-selected={selected}
      aria-expanded={row.expandable ? expanded : undefined}
      aria-disabled={row.selectable ? undefined : true}
      aria-label={[layerRowText(t, row), row.stackOrder === null ? null : t("layers.stackOrder", { order: String(row.stackOrder) }), row.hiddenBy === null ? null : t("layers.hiddenByToken", { token: row.hiddenBy }), row.modes === null ? null : t("layers.modes", { modes: row.modes })].filter(Boolean).join(", ")}
      data-drop={dropZone}
      data-drop-invalid={dropInvalid ? "true" : undefined}
      data-dragging={dragging ? "true" : undefined}
      onPointerDown={(event) => handlers.pointerDown(event, row)}
      className={
        active
          ? `lh-layer-row lh-layer-row--active${row.selectable ? "" : " lh-layer-row--blocked"}${row.context ? " lh-layer-row--context" : ""}`
          : `lh-layer-row${row.selectable ? "" : " lh-layer-row--blocked"}${row.context ? " lh-layer-row--context" : ""}`
      }
      style={{ paddingInlineStart: layerIndent(row.level) }}
      onContextMenu={(event) => handlers.contextMenu(event, row)}
      onDoubleClick={(event) => handlers.doubleClick(event, row)}
      onClick={(event) => handlers.click(event, row)}
    >
      {row.expandable ? (
        <button
          type="button"
          className="lh-layer-toggle"
          data-testid={`layer-toggle-${row.id}`}
          tabIndex={-1}
          aria-label={
            expanded
              ? t("layers.collapseAria", { name: row.name })
              : t("layers.expandAria", { name: row.name })
          }
          onMouseDown={(event) => event.preventDefault()}
          onClick={(event) => {
            event.stopPropagation();
            handlers.setExpanded(row, !expanded);
          }}
        >
          {expanded ? <ChevronDown size={14} aria-hidden="true" /> : <ChevronRight size={14} aria-hidden="true" />}
        </button>
      ) : (
        <span className="lh-layer-toggle lh-layer-toggle--spacer" aria-hidden="true" />
      )}
      <NodeKindIcon kind={row.picture} />
      {renaming ? (
        <input
          ref={renameInputRef}
          className="lh-layer-rename-input"
          data-testid={`layer-rename-${row.id}`}
          aria-label={t("layers.renameLabel", { name: row.name })}
          value={renameDraft}
          onChange={(event) => handlers.renameChange(event.currentTarget.value)}
          onClick={(event) => event.stopPropagation()}
          onDoubleClick={(event) => event.stopPropagation()}
          onBlur={() => handlers.renameFinish(row, true)}
          onKeyDown={(event) => {
            if (event.nativeEvent.isComposing || event.keyCode === 229) return;
            event.stopPropagation();
            if (event.key === "Enter") {
              event.preventDefault();
              handlers.renameFinish(row, true);
            } else if (event.key === "Escape") {
              event.preventDefault();
              handlers.renameFinish(row, false);
            }
          }}
        />
      ) : (
        <span className="lh-layer-name" dir="auto" data-layer-name={row.name} title={layerLabel(row.name)}>{layerLabel(row.name)}</span>
      )}
      {row.stackOrder === null ? null : (
        <span className="lh-layer-stack-order" data-testid={`layer-stack-order-${row.id}`} title={t("layers.stackOrder", { order: String(row.stackOrder) })}>{row.stackOrder}</span>
      )}
      {row.slot === null ? null : (
        <span className="lh-layer-token" data-testid={`layer-slot-${row.id}`} title={t("layer.slotOf", { name: row.slot })}>
          <SquareDashed size={13} aria-hidden="true" />
        </span>
      )}
      {row.mark ? <span className="lh-element-mark" aria-hidden="true">{row.mark}</span> : null}
      {sectionName !== undefined ? <span className="lh-component-group-badge" title={sectionName} dir="auto">{sectionName}</span> : null}
      {flags ? <span className="lh-layer-flag">{flags}</span> : null}
      {row.hiddenBy === null ? null : (
        <span className="lh-layer-token" data-testid={`layer-token-${row.id}`} title={t("layers.hiddenByToken", { token: row.hiddenBy })}>
          <Variable size={13} aria-hidden="true" />
        </span>
      )}
      {row.modes === null ? null : (
        <span className="lh-layer-token" data-testid={`layer-modes-${row.id}`} title={t("layers.modes", { modes: row.modes })}>
          <SlidersHorizontal size={13} aria-hidden="true" />
        </span>
      )}
      {showActions ? (
        <span className="lh-layer-actions">
          <button
            type="button"
            className={row.locked ? "lh-layer-action lh-layer-action--on" : "lh-layer-action"}
            data-testid={`layer-lock-${row.id}`}
            tabIndex={active ? 0 : -1}
            aria-label={row.locked ? t("layers.unlockAria", { name: row.name }) : t("layers.lockAria", { name: row.name })}
            onMouseDown={(event) => event.preventDefault()}
            onClick={(event) => {
              event.stopPropagation();
              handlers.toggleFlag(row, "locked");
            }}
          >
            {row.locked ? <Lock size={14} aria-hidden="true" /> : <LockOpen size={14} aria-hidden="true" />}
          </button>
          <button
            type="button"
            className={row.hidden ? "lh-layer-action lh-layer-action--on" : "lh-layer-action"}
            data-testid={`layer-visibility-${row.id}`}
            tabIndex={active ? 0 : -1}
            aria-label={row.hidden ? t("layers.showAria", { name: row.name }) : t("layers.hideAria", { name: row.name })}
            onMouseDown={(event) => event.preventDefault()}
            onClick={(event) => {
              event.stopPropagation();
              handlers.toggleFlag(row, "visible");
            }}
          >
            {row.hidden ? <EyeOff size={14} aria-hidden="true" /> : <Eye size={14} aria-hidden="true" />}
          </button>
        </span>
      ) : null}
    </div>
  );
});
