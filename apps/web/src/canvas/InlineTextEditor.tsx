import * as React from "react";
import { useI18n } from "../i18n/index.ts";
import { moveVisualCaret, type BidiResolver } from "@layouthero/core";
import { graphemeDeletionForKey } from "../editor/grapheme.ts";
import { hasRtlCharacters, loadEngineBidi } from "./textBidi.ts";
import { worldToScreen } from "./camera.ts";
import type { Camera, Rect } from "./types.ts";

export interface InlineTextEditorProps {
  nodeId: string;
  nodeName: string;
  pageId: string;
  initialText: string;
  /** The drawn size, line height and side of the text, in document px. */
  fontSize: number;
  lineHeight?: number;
  /** The line height is the one of the font itself; `lineHeight` then only counts the rows. */
  ownLine?: boolean;
  /** Of the text style, in px of the document. */
  letterSpacing?: number;
  align?: "left" | "center" | "right";
  /** The faces the engine draws the text with. */
  fontFamily?: string;
  fontWeight?: number;
  rect: Rect;
  /** The box is as wide as its text. */
  grows?: boolean;
  /** The colour of the text and of what lies under it. */
  colours?: { colour: string; ground: string };
  camera: Camera;
  /** The user said "done": the button or Control/Cmd+Enter. A refusal leaves the editor open. */
  onCommit: (characters: string) => void;
  /** The user went on to something else. The text is written and the editor goes away. */
  onLeave: (characters: string) => void;
  /** The window lost the focus or is closing. The text is written and the editor stays. */
  onPause: (characters: string) => void;
  /** Escape or the button: the only way to drop the text. */
  onCancel: () => void;
  /** What is typed so far and how big it is, in document px, for whoever shows the layer beside the canvas. */
  onType?: ((characters: string, size: { width: number; height: number }) => void) | undefined;
  /** A text the document refused before, offered again. */
  draftText?: string;
  /**
   * Bidi levels from the Rust text engine, used for visual ArrowLeft/ArrowRight in mixed LTR/RTL text.
   * Omitted: loaded from the renderer WASM when the text has right-to-left characters. `null`: off.
   */
  bidi?: BidiResolver | null;
}

/** Firefox and older Safari cannot make a field as large as its text; there a hidden copy of the text gives the size. */
const SIZES_ITSELF = typeof CSS === "undefined" || typeof CSS.supports !== "function" || CSS.supports("field-sizing", "content");

/**
 * Local draft editor for an existing text layer on the canvas.
 * Typing, paste and IME only change local state. The final characters go to the canvas owner once:
 * on Control/Cmd+Enter, and on every way of leaving the editor except Escape and Cancel (P0-B-01).
 */
export const InlineTextEditor: React.FC<InlineTextEditorProps> = ({
  nodeId,
  nodeName,
  pageId,
  initialText,
  fontSize,
  lineHeight = fontSize * 1.25,
  ownLine = false,
  letterSpacing = 0,
  align,
  fontFamily,
  fontWeight,
  rect,
  grows = false,
  colours,
  camera,
  onCommit,
  onLeave,
  onPause,
  onCancel,
  onType,
  draftText,
  bidi,
}) => {
  const { t } = useI18n();
  const [draft, setDraftState] = React.useState(draftText ?? initialText);
  // What the user typed, also after the textarea is gone from the page.
  const typedRef = React.useRef(draft);
  const setDraft = (value: string) => {
    typedRef.current = value;
    setDraftState(value);
  };
  const [composing, setComposing] = React.useState(false);
  const composingRef = React.useRef(false);
  /** The focus left in the middle of an IME composition; the text is complete when it ends. */
  const leaveAfterCompositionRef = React.useRef(false);
  const textareaRef = React.useRef<HTMLTextAreaElement>(null);
  const rootRef = React.useRef<HTMLDivElement>(null);
  const pendingSelectionRef = React.useRef<{ start: number; end: number } | null>(null);
  const textareaId = React.useId();
  const [engineBidi, setEngineBidi] = React.useState<BidiResolver | null>(null);
  const caretStopRef = React.useRef<{ index: number; stop: number } | null>(null);
  const needsEngine = bidi === undefined && hasRtlCharacters(draft);
  React.useEffect(() => {
    if (!needsEngine) return;
    let live = true;
    void loadEngineBidi().then((resolver) => {
      if (live) setEngineBidi(() => resolver);
    });
    return () => {
      live = false;
    };
  }, [needsEngine]);
  const resolveBidi = bidi === undefined ? engineBidi : bidi;

  React.useEffect(() => {
    const textarea = textareaRef.current;
    if (!textarea) return;
    textarea.focus();
    const end = textarea.value.length;
    try {
      textarea.setSelectionRange(end, end);
    } catch {
      // Some test environments do not implement selection ranges.
    }
  }, []);

  React.useEffect(() => {
    const pending = pendingSelectionRef.current;
    const textarea = textareaRef.current;
    if (!pending || !textarea) return;
    pendingSelectionRef.current = null;
    try {
      textarea.setSelectionRange(pending.start, pending.end);
    } catch {
      // Some test environments do not implement selection ranges.
    }
  }, [draft]);

  const origin = worldToScreen(camera, rect.x, rect.y);
  const scaledWidth = Math.max(1, rect.width * camera.zoom);
  const scaledHeight = Math.max(1, rect.height * camera.zoom);
  const scaledFont = Math.max(1, fontSize * camera.zoom);
  const scaledLine = Math.max(1, lineHeight * camera.zoom);

  const currentValue = () => textareaRef.current?.value ?? typedRef.current;

  const live = { onLeave, onPause, onType, currentValue, zoom: camera.zoom };
  const liveRef = React.useRef(live);
  React.useLayoutEffect(() => {
    liveRef.current = live;
  });

  React.useEffect(() => {
    const box = textareaRef.current?.getBoundingClientRect();
    const { onType: tell, zoom } = liveRef.current;
    if (box) tell?.(draft, { width: box.width / zoom, height: box.height / zoom });
  }, [draft]);

  // The press itself ends the edit, before the pressed thing hears of it. Waiting for the blur is too late:
  // it comes after `pointerdown`, so the press would still act on the old selection, and it does not come
  // at all from a control that keeps the focus where it is.
  React.useEffect(() => {
    const document = rootRef.current?.ownerDocument;
    const view = document?.defaultView;
    if (!document || !view) return;
    const press = (event: PointerEvent) => {
      if (event.target instanceof Node && rootRef.current?.contains(event.target)) return;
      // Taking the focus away makes the browser finish the composition with the characters shown.
      if (composingRef.current) textareaRef.current?.blur();
      liveRef.current.onLeave(liveRef.current.currentValue());
    };
    const pause = () => liveRef.current.onPause(liveRef.current.currentValue());
    const hidden = () => {
      if (document.visibilityState === "hidden") pause();
    };
    document.addEventListener("pointerdown", press, true);
    // Capture, on the window: before the listeners that save the project when the page goes away.
    view.addEventListener("visibilitychange", hidden, true);
    view.addEventListener("beforeunload", pause, true);
    view.addEventListener("pagehide", pause, true);
    return () => {
      document.removeEventListener("pointerdown", press, true);
      view.removeEventListener("visibilitychange", hidden, true);
      view.removeEventListener("beforeunload", pause, true);
      view.removeEventListener("pagehide", pause, true);
    };
  }, []);

  // Another page, another stage, a deleted layer: the editor is taken away while it holds a text.
  const openedWith = React.useRef(draftText ?? initialText).current;
  React.useLayoutEffect(
    () => () => {
      if (typedRef.current !== openedWith) liveRef.current.onLeave(typedRef.current);
    },
    [openedWith],
  );

  const handleKeyDown = (event: React.KeyboardEvent<HTMLTextAreaElement>) => {
    event.stopPropagation();
    if (composingRef.current || event.nativeEvent.isComposing || event.keyCode === 229) {
      return;
    }
    if (event.key === "Backspace" || event.key === "Delete") {
      const target = event.currentTarget;
      const next = graphemeDeletionForKey(
        event.key,
        target.value,
        target.selectionStart,
        target.selectionEnd,
      );
      if (next && next.changed) {
        event.preventDefault();
        setDraft(next.value);
        pendingSelectionRef.current = { start: next.selectionStart, end: next.selectionEnd };
      }
      return;
    }
    if (
      (event.key === "ArrowLeft" || event.key === "ArrowRight") &&
      resolveBidi &&
      !event.shiftKey &&
      !event.ctrlKey &&
      !event.metaKey &&
      !event.altKey
    ) {
      const target = event.currentTarget;
      if (target.selectionStart === target.selectionEnd && hasRtlCharacters(target.value)) {
        const at = target.selectionStart;
        const hint = caretStopRef.current?.index === at ? caretStopRef.current.stop : null;
        const moved = moveVisualCaret(
          target.value,
          at,
          event.key === "ArrowLeft" ? "left" : "right",
          resolveBidi,
          hint,
        );
        event.preventDefault();
        caretStopRef.current = moved.stop === null ? null : { index: moved.index, stop: moved.stop };
        target.setSelectionRange(moved.index, moved.index);
        return;
      }
    }
    if (event.key === "Escape") {
      event.preventDefault();
      onCancel();
      return;
    }
    // Saving stores what is typed so far; the command itself runs in keyDispatch and the text stays open.
    if ((event.ctrlKey || event.metaKey) && !event.altKey && !event.shiftKey && event.key.toLowerCase() === "s") {
      onPause(currentValue());
      return;
    }
    if (event.key === "Enter" && (event.ctrlKey || event.metaKey)) {
      event.preventDefault();
      onCommit(currentValue());
    }
  };

  const handleBlur = (event: React.FocusEvent<HTMLDivElement>) => {
    const root = event.currentTarget;
    const next = event.relatedTarget as Node | null;
    if (next && root.contains(next)) return;
    const windowOnly = root.contains(root.ownerDocument.activeElement);
    if (composingRef.current) {
      leaveAfterCompositionRef.current = !windowOnly;
      return;
    }
    if (windowOnly) onPause(currentValue());
    else onLeave(currentValue());
  };

  const look: React.CSSProperties = {
    fontFamily,
    fontWeight,
    fontSize: `${scaledFont}px`,
    lineHeight: ownLine ? "normal" : `${scaledLine}px`,
    // As the engine draws a variable font: its default optical size, whatever the size of the text.
    fontOpticalSizing: "none",
    ...(letterSpacing ? { letterSpacing: `${letterSpacing * camera.zoom}px` } : {}),
    textAlign: align,
    minHeight: scaledHeight,
    fieldSizing: "content",
    ...(colours ? { color: colours.colour, caretColor: colours.colour, background: colours.ground } : {}),
    ...(grows ? { width: "auto", minWidth: Math.max(scaledWidth, scaledFont), whiteSpace: "pre" } : {}),
  };
  const field = (
    <textarea
      ref={textareaRef}
      id={textareaId}
      className="lh-canvas-inline-textarea"
      aria-keyshortcuts="Control+Enter Escape"
      value={draft}
      rows={Math.max(1, Math.round(scaledHeight / scaledLine))}
      style={SIZES_ITSELF ? look : { ...look, minWidth: 0, width: "100%" }}
      onChange={(event) => setDraft(event.currentTarget.value)}
      onCompositionStart={() => {
        composingRef.current = true;
        setComposing(true);
      }}
      onCompositionUpdate={() => {
        composingRef.current = true;
      }}
      onCompositionEnd={(event) => {
        composingRef.current = false;
        setComposing(false);
        setDraft(event.currentTarget.value);
        if (leaveAfterCompositionRef.current) {
          leaveAfterCompositionRef.current = false;
          onLeave(event.currentTarget.value);
        }
      }}
      onKeyDown={handleKeyDown}
      onKeyUp={(event) => event.stopPropagation()}
      spellCheck={false}
      dir="auto"
    />
  );

  return (
    <div
      ref={rootRef}
      className="lh-canvas-inline-editor"
      data-inline-editor="true"
      data-inline-editor-id={nodeId}
      data-inline-editor-page={pageId}
      data-inline-editor-world={`${rect.x},${rect.y},${rect.width},${rect.height}`}
      data-inline-editor-camera={`${camera.x},${camera.y},${camera.zoom}`}
      style={{
        left: origin.x,
        top: origin.y,
        width: grows ? "max-content" : scaledWidth,
        minHeight: scaledHeight,
      }}
      onPointerDown={(event) => event.stopPropagation()}
      // A press on a button or the label keeps the focus in the text. Safari does not give the focus to a
      // button, so without this Cancel would look like leaving the editor.
      onMouseDown={(event) => {
        if (event.target !== textareaRef.current) event.preventDefault();
      }}
      onFocus={() => {
        leaveAfterCompositionRef.current = false;
      }}
      onBlur={handleBlur}
      onDoubleClick={(event) => event.stopPropagation()}
      onKeyDown={(event) => event.stopPropagation()}
      onKeyUp={(event) => event.stopPropagation()}
    >
      <label className="lh-sr-only" htmlFor={textareaId}>
        {t("inlineText.label", { name: nodeName })}
      </label>
      {SIZES_ITSELF ? field : (
        <div className="lh-canvas-inline-sized">
          <div aria-hidden="true" dir="auto" style={look}>{`${draft}\u200b`}</div>
          {field}
        </div>
      )}
      {/* A press beside the text saves it and Escape drops it, so the buttons only show on touch and by keyboard.
          With a tabindex of their own Safari's Tab stops at them too. */}
      <div className="lh-canvas-inline-actions">
        <button
          type="button"
          tabIndex={0}
          className="lh-button lh-button--primary lh-button--compact"
          onClick={() => onCommit(currentValue())}
          disabled={composing}
          aria-keyshortcuts="Control+Enter"
        >
          {t("inlineText.commit")}
        </button>
        <button
          type="button"
          tabIndex={0}
          className="lh-button lh-button--ghost lh-button--compact"
          onClick={onCancel}
        >
          {t("sections.cancel")}
        </button>
      </div>
    </div>
  );
};
