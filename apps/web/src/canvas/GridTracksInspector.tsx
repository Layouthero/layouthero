// V5-W02, B086 to B088: each column and row of a grid with its size and unit, and add, remove and move. Everything
// the canvas does with a pointer is here for the keyboard and for a finger.
import * as React from "react";
import {
  MAX_COORDINATE,
  MAX_TRACK_FR,
  type Document,
  type GridTrack,
  type GridTrackKind,
  type LayoutGrid,
  type Node,
} from "@layouthero/core";
import { ArrowDown, ArrowLeft, ArrowRight, ArrowUp, Plus, Trash2 } from "lucide-react";
import { NumberField } from "../components/NumberField.tsx";
import { formatLocaleNumber } from "../i18n/format.ts";
import { useI18n, type I18n, type MessageKey } from "../i18n/index.ts";
import { addTrack, gridEditOperations, moveTrack, removeTrack, setTrack, trackList, trackMovedLayers, type TrackAxis, type TrackChange } from "./gridTrackEdits.ts";
import { GridFrameFromCellsInspector } from "./GridFrameFromCellsInspector.tsx";
import { newlyUnderLocked, underLockedMessage } from "./gridUnderLocked.ts";
import { InspectorSection } from "./InspectorSection.tsx";
import type { NodeCommandResult } from "./nodeCommand.ts";

export interface GridTracksInspectorProps {
  document: Document;
  node: Node;
  disabled: boolean;
  /** Runs preview + apply and reports errors itself. Returns true when applied. */
  apply: (built: NodeCommandResult) => boolean;
  onInfo?: (message: string) => void;
  onInvalid?: (message: string) => void;
}

/** A new `px` size before the person says another. */
const FIRST_PIXELS = 100;

const TEXTS = {
  column: {
    title: "gridTracks.columns", name: "gridTracks.column", unit: "gridTracks.unitOfColumn", size: "gridTracks.sizeOfColumn",
    back: "gridTracks.moveLeft", on: "gridTracks.moveRight", remove: "gridTracks.removeColumnAt", confirm: "gridTracks.removeColumn", add: "gridTracks.addColumn",
    hug: "gridTracks.hugColumn", auto: "gridTracks.autoColumn",
  },
  row: {
    title: "gridTracks.rows", name: "gridTracks.row", unit: "gridTracks.unitOfRow", size: "gridTracks.sizeOfRow",
    back: "gridTracks.moveUp", on: "gridTracks.moveDown", remove: "gridTracks.removeRowAt", confirm: "gridTracks.removeRow", add: "gridTracks.addRow",
    hug: "gridTracks.hugRow", auto: "gridTracks.autoRow",
  },
} as const satisfies Record<TrackAxis, Record<string, MessageKey>>;

/** "2fr", "120 px", "Auto": the size in the words of the list. */
export function trackText(t: I18n["t"], locale: I18n["locale"], track: GridTrack): string {
  if (track.kind === "fr") return `${formatLocaleNumber(track.value ?? 1, locale)}fr`;
  if (track.kind === "px") return `${formatLocaleNumber(track.value ?? 0, locale)} px`;
  return t(track.kind === "auto" ? "gridTracks.auto" : "gridTracks.hug");
}

interface Editing {
  grid: Node;
  layout: LayoutGrid;
  children: Node[];
  /** The document revision as it stands now, so a wanted focus can be spent by the next revision. */
  revision: number;
  disabled: boolean;
  /** Applies the next layout; false when there is none or it was refused. Says `said`, and the layers the step put
   * under a locked one. */
  commit: (next: LayoutGrid | null, change?: TrackChange, said?: string) => boolean;
  onInfo?: ((message: string) => void) | undefined;
  onInvalid?: ((message: string) => void) | undefined;
}

function TrackRow({ editing, axis, index, track, onRemove, onMoved }: { editing: Editing; axis: TrackAxis; index: number; track: GridTrack; onRemove: () => void; onMoved: (to: number, pressed: "back" | "on") => void }) {
  const { t } = useI18n();
  const id = React.useId();
  const { layout, children, disabled, commit } = editing;
  const texts = TEXTS[axis];
  const position = { index: index + 1 };
  const set = (next: GridTrack) => commit(setTrack(layout, axis, children, index, next));
  const moved = (to: number) => moveTrack(layout, axis, children, index, to);
  const move = (to: number, pressed: "back" | "on") => {
    if (!commit(moved(to), { kind: "move", axis, from: index, to }, t("gridTracks.moved"))) return;
    onMoved(to, pressed);
  };
  const share = track.kind === "fr";
  const Back = axis === "column" ? ArrowLeft : ArrowUp;
  const On = axis === "column" ? ArrowRight : ArrowDown;
  return (
    <li className="lh-track-row" data-track={`${axis}-${index}`}>
      <span className="lh-track-number" title={t(texts.name, position)} aria-hidden="true">{index + 1}</span>
      <select
        className="lh-inspector-input"
        aria-label={t(texts.unit, position)}
        value={track.kind}
        disabled={disabled}
        onChange={(event) => {
          const kind = event.currentTarget.value as GridTrackKind;
          set(kind === "px" ? { kind, value: FIRST_PIXELS } : { kind });
        }}
      >
        <option value="fr">fr</option>
        <option value="px">px</option>
        <option value="auto">{t("gridTracks.auto")}</option>
        <option value="hug">{t("gridTracks.hug")}</option>
      </select>
      {track.kind === "fr" || track.kind === "px" ? (
        <NumberField
          id={`${id}-size`}
          ariaLabel={t(texts.size, position)}
          value={track.value ?? (share ? 1 : 0)}
          min={share ? 0.01 : 0}
          max={share ? MAX_TRACK_FR : MAX_COORDINATE}
          disabled={disabled}
          onCommit={(value) => set({ kind: track.kind, value })}
          onInvalid={() => editing.onInvalid?.(t(share ? "gridTracks.invalidShare" : "gridTracks.invalidPixels", { max: share ? MAX_TRACK_FR : MAX_COORDINATE }))}
        />
      ) : (
        <span />
      )}
      <span className="lh-track-buttons">
        <button type="button" className="lh-inspector-button lh-inspector-button--icon" aria-label={t(texts.back, position)} title={t(texts.back, position)} disabled={disabled || moved(index - 1) === null} data-act="back" onClick={() => move(index - 1, "back")}>
          <Back size={14} aria-hidden="true" />
        </button>
        <button type="button" className="lh-inspector-button lh-inspector-button--icon" aria-label={t(texts.on, position)} title={t(texts.on, position)} disabled={disabled || moved(index + 1) === null} data-act="on" onClick={() => move(index + 1, "on")}>
          <On size={14} aria-hidden="true" />
        </button>
        <button type="button" className="lh-inspector-button lh-inspector-button--icon" aria-label={t(texts.remove, position)} title={t(texts.remove, position)} disabled={disabled || removeTrack(layout, axis, children, index) === null} data-act="remove" onClick={onRemove}>
          <Trash2 size={14} aria-hidden="true" />
        </button>
      </span>
    </li>
  );
}

function TrackSection({ editing: given, axis }: { editing: Editing; axis: TrackAxis }) {
  const { t, tCount, locale } = useI18n();
  // A list that was used stays open, also when nothing is left in it that opened it.
  const [kept, setKept] = React.useState(false);
  const editing: Editing = {
    ...given,
    commit: (next, change, said) => {
      const done = given.commit(next, change, said);
      if (done) setKept(true);
      return done;
    },
  };
  const { layout, children, disabled, commit } = editing;
  const texts = TEXTS[axis];
  const tracks = trackList(layout, axis, children);
  // A track whose removal moves layers waits for a second press, with the number said first.
  // It is a question about one grid as it is now: gone once anything changes, an undo too, as another change can
  // leave the list as it was and still take the layers elsewhere.
  const of = `${editing.grid.id.value} ${editing.revision}`;
  const [asked, setPending] = React.useState<{ index: number; of: string } | null>(null);
  if (asked && asked.of !== of) setPending(null);
  const pending = asked?.of === of ? asked.index : null;
  const pendingMoving = pending !== null ? trackMovedLayers(children, axis, pending, layout.columns) : 0;
  // After a move or a removal the pressed button stands for another size, or is gone: the focus goes after what was
  // done, once the changed list is drawn. The first of `at` that can take it gets it.
  const body = React.useRef<HTMLDivElement>(null);
  // The list a move or removal was done from: the revision, not the list, because a move of equal tracks leaves
  // the list identical but still bumps the revision. A wanted focus is spent by the first revision after it was
  // asked for, so a later change from outside cannot spend it again.
  const wanted = React.useRef<{ revision: number; at: string[] } | null>(null);
  React.useLayoutEffect(() => {
    const want = wanted.current;
    if (!want || want.revision === editing.revision) return;
    wanted.current = null;
    want.at.map((selector) => body.current?.querySelector<HTMLButtonElement>(selector)).find((element) => element && !element.disabled)?.focus();
  });
  const button = (index: number, act: "back" | "on" | "remove") => `[data-track="${axis}-${index}"] [data-act="${act}"]`;
  const remove = (index: number) => {
    setPending(null);
    if (commit(removeTrack(layout, axis, children, index), { kind: "remove", axis, index })) {
      wanted.current = { revision: editing.revision, at: [button(Math.max(0, Math.min(index, tracks.length - 2)), "remove"), '[data-act="add"]'] };
    }
  };
  const movedTo = (to: number, pressed: "back" | "on") => {
    wanted.current = { revision: editing.revision, at: [button(to, pressed), button(to, pressed === "on" ? "back" : "on")] };
  };
  const cancel = (index: number) => {
    setPending(null);
    body.current?.querySelector<HTMLButtonElement>(button(index, "remove"))?.focus();
  };
  const ask = (index: number) => (trackMovedLayers(children, axis, index, layout.columns) > 0 ? setPending({ index, of }) : remove(index));
  return (
    <InspectorSection
      id={`grid-${axis}s`}
      title={t(texts.title)}
      open={kept || (axis === "column" ? layout.column_tracks : layout.row_tracks) !== undefined}
      note={tracks.map((track) => trackText(t, locale, track)).join(" · ")}
      help={`${t(texts.hug)}. ${t(texts.auto)}.`}
    >
      <div
        ref={body}
        style={{ display: "contents" }}
        onKeyDown={(event) => {
          if (event.key !== "Escape" || pending === null) return;
          event.preventDefault();
          event.stopPropagation();
          cancel(pending);
        }}
      >
        {tracks.length > 0 ? (
          <ul className="lh-track-list" data-testid={`grid-${axis}-tracks`}>
            {tracks.map((track, index) => (
              <TrackRow key={`${index}-${tracks.length}`} editing={editing} axis={axis} index={index} track={track} onRemove={() => ask(index)} onMoved={movedTo} />
            ))}
          </ul>
        ) : null}
        {pending !== null && pendingMoving > 0 ? (
          <div className="lh-track-confirm" role="alert">
            <p>{tCount("gridTracks.willMove", pendingMoving)}</p>
            <button type="button" className="lh-inspector-button lh-inspector-button--danger" disabled={disabled} onClick={() => remove(pending)}>
              {t(texts.confirm)}
            </button>
            {/* The question stands under the list: the keyboard goes to it, on the answer that changes nothing. */}
            <button type="button" className="lh-inspector-button" autoFocus onClick={() => cancel(pending)}>
              {t("gridTracks.cancel")}
            </button>
          </div>
        ) : null}
        <button type="button" className="lh-inspector-button lh-track-add" data-act="add" disabled={disabled || addTrack(layout, axis, children) === null} onClick={() => commit(addTrack(layout, axis, children), { kind: "add", axis, index: tracks.length })}>
          <Plus size={14} aria-hidden="true" />
          {t(texts.add)}
        </button>
      </div>
    </InspectorSection>
  );
}

/** The layers directly inside `grid`, on its page or in its component. */
export function childrenOf(document: Document, grid: Node): Node[] {
  const lists = [...document.manifest.pages.map((page) => page.nodes), ...document.components.map((component) => component.nodes)];
  const nodes = lists.find((list) => list.some((node) => node.id.value === grid.id.value)) ?? [];
  const byId = new Map(nodes.map((node) => [node.id.value, node]));
  return grid.children.flatMap((id) => byId.get(id.value) ?? []);
}

export const GridTracksInspector: React.FC<GridTracksInspectorProps> = ({ document, node, disabled, apply, onInfo, onInvalid }) => {
  const { locale } = useI18n();
  if (node.layout.kind !== "grid") return null;
  const layout = node.layout;
  const children = childrenOf(document, node);
  const editing: Editing = {
    grid: node,
    layout,
    children,
    revision: document.manifest.revision,
    disabled,
    onInfo,
    onInvalid,
    commit: (next, change, said) => {
      if (next === null) return false;
      const operations = gridEditOperations(node, next, children, false, change);
      if (!apply({ ok: true, batch: { expected_revision: document.manifest.revision, operations } })) return false;
      const message = [said, underLockedMessage(locale, newlyUnderLocked({ id: node.id, layout }, children, operations))].filter(Boolean).join(" ");
      if (message) onInfo?.(message);
      return true;
    },
  };
  return (
    <div className="lh-grid-tracks" data-testid="grid-tracks" key={node.id.value}>
      <TrackSection editing={editing} axis="column" />
      <TrackSection editing={editing} axis="row" />
      <GridFrameFromCellsInspector key={node.id.value} document={document} node={node} disabled={disabled} apply={apply} onInfo={onInfo} onInvalid={onInvalid} />
    </div>
  );
};
