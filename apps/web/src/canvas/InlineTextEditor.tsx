import * as React from "react";
import { useI18n } from "../i18n/index.ts";
import {
  baseFace,
  charLength,
  charToUtf16,
  decorationThickness,
  drawnFace,
  moveVisualCaret,
  runFace,
  scriptBox,
  underlineOffset,
  utf16ToChar,
  type BidiResolver,
  type StyledRange,
  type TextFormat,
  type TextRunStyle,
} from "@layouthero/core";
import { graphemeDeletionForKey } from "../editor/grapheme.ts";
import { hasRtlCharacters, loadEngineBidi } from "./textBidi.ts";
import { worldToScreen } from "./camera.ts";
import { engineFontFamily } from "./engineFaces.ts";
import { RichTextSurface, writeSelection, type EditKind, type PartStyle } from "./RichTextSurface.tsx";
import { TextStyleBar } from "./TextStyleBar.tsx";
import { readStyled, writeStyled } from "./textClipboard.ts";
import {
  CLEAR_FORMAT,
  DraftHistory,
  caretStyle,
  changedCharacters,
  formatDraft,
  formatRefusal,
  replaceRange,
  toggleFormat,
  type DraftFaces,
  type DraftState,
  type FormatRefusal,
  type TextDraft,
  type TextSelection,
} from "./textDraft.ts";
import type { Camera, Rect } from "./types.ts";

const cssColour = ({ r, g, b, a }: NonNullable<TextRunStyle["color"]>): string => `rgb(${r} ${g} ${b} / ${a / 255})`;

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
  /** The ranges of the text (`text.runs.1`). */
  runs?: readonly StyledRange[] | undefined;
  /** What parts of the text can be set in. Absent: no part can be styled here. */
  faces?: DraftFaces | undefined;
  fallbackFontId?: string | null | undefined;
  /** `lineHeight` is one the text or its text style states, for every part of it. */
  lineChosen?: boolean;
  /**
   * The user said "done": the button or Control/Cmd+Enter. A refusal leaves the editor open. `runs` is there
   * when the text has or had styles of its parts; the same for the other two.
   */
  onCommit: (characters: string, runs?: StyledRange[]) => void;
  /** The user went on to something else. The text is written and the editor goes away. */
  onLeave: (characters: string, runs?: StyledRange[]) => void;
  /** The window lost the focus or is closing. The text is written and the editor stays. */
  onPause: (characters: string, runs?: StyledRange[]) => void;
  /** Escape or the button: the only way to drop the text. */
  onCancel: () => void;
  /** What is typed so far and how big it is, in document px, for whoever shows the layer beside the canvas. */
  onType?: ((characters: string, size: { width: number; height: number }, runs?: StyledRange[]) => void) | undefined;
  /** A text the document refused before, offered again. */
  draftText?: string;
  draftRuns?: readonly StyledRange[] | undefined;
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
  runs,
  faces,
  fallbackFontId,
  lineChosen = false,
  draftRuns,
  onCommit,
  onLeave,
  onPause,
  onCancel,
  onType,
  draftText,
  bidi,
}) => {
  const { t } = useI18n();
  const [opening] = React.useState<TextDraft>(() => ({ characters: draftText ?? initialText, runs: [...(draftRuns ?? runs ?? [])] }));
  const [draft, setDraftState] = React.useState(opening);
  // What the user typed, also after the field is gone from the page.
  const typedRef = React.useRef(draft);
  const setDraft = (value: TextDraft) => {
    typedRef.current = value;
    setDraftState(value);
  };
  // A text with styles is written in a field that shows them; once there, it stays there until the editing ends.
  const [rich, setRich] = React.useState(opening.runs.length > 0);
  const richRef = React.useRef(rich);
  const [selection, setSelectionState] = React.useState<TextSelection>(() => {
    const end = charLength(opening.characters);
    return { start: end, end };
  });
  const selectionRef = React.useRef(selection);
  const setSelection = (next: TextSelection) => {
    selectionRef.current = next;
    setSelectionState(next);
  };
  const history = React.useRef(new DraftHistory()).current;
  const surfaceRef = React.useRef<HTMLDivElement>(null);
  const barRef = React.useRef<HTMLDivElement>(null);
  /** The style chosen at a bare caret: the next letters typed take it, a move of the caret drops it. */
  const pendingFormatRef = React.useRef<TextFormat | null>(null);
  /** Shift was held with Paste: the letters come without the styles of where they were copied from. */
  const plainPasteRef = React.useRef(false);
  /** A field of the style bar has the focus: a plain field then no longer shows what is selected. */
  const [inBar, setInBar] = React.useState(false);
  /** The plain field is being replaced by the one with styles: its blur is not the user leaving. */
  const swappingRef = React.useRef(false);
  const takeFocusRef = React.useRef(false);
  const [refusal, setRefusal] = React.useState<FormatRefusal | null>(null);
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
  const needsEngine = bidi === undefined && hasRtlCharacters(draft.characters);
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

  React.useLayoutEffect(() => {
    swappingRef.current = false;
  }, [rich]);

  // The style bar stays inside the canvas: moved left at its right edge, and under the text when there is no room
  // over it (its buttons are under the text too).
  React.useLayoutEffect(() => {
    const bar = barRef.current;
    const host = rootRef.current?.offsetParent;
    if (!bar) return;
    const place = () => {
      const { x, y } = worldToScreen(camera, rect.x, rect.y);
      if (host && host.clientWidth > 0) {
        bar.style.left = `${Math.max(8 - x, Math.min(-4, host.clientWidth - 8 - bar.offsetWidth - x))}px`;
      }
      const above = y >= 56 && y >= bar.offsetHeight + 16;
      bar.style.bottom = above ? "calc(100% + 8px)" : "";
      bar.style.top = above ? "" : "calc(100% + 44px)";
    };
    place();
    if (typeof ResizeObserver === "undefined") return;
    const observer = new ResizeObserver(place);
    observer.observe(bar);
    return () => observer.disconnect();
  });

  const origin = worldToScreen(camera, rect.x, rect.y);
  const scaledWidth = Math.max(1, rect.width * camera.zoom);
  const scaledHeight = Math.max(1, rect.height * camera.zoom);
  const scaledFont = Math.max(1, fontSize * camera.zoom);
  const scaledLine = Math.max(1, lineHeight * camera.zoom);

  const currentDraft = (): TextDraft =>
    richRef.current ? typedRef.current : { characters: textareaRef.current?.value ?? typedRef.current.characters, runs: [] };
  /** Tells `to` what is written now; the ranges only when the text has or had any. */
  const give = (to: (characters: string, runs?: StyledRange[]) => void, written: TextDraft = currentDraft()) => {
    if (richRef.current) to(written.characters, written.runs);
    else to(written.characters);
  };

  const live = { onType, give, onLeaveNow: onLeave, leave: () => give(onLeave), pause: () => give(onPause), zoom: camera.zoom };
  const liveRef = React.useRef(live);
  React.useLayoutEffect(() => {
    liveRef.current = live;
  });

  React.useEffect(() => {
    const box = (surfaceRef.current ?? textareaRef.current)?.getBoundingClientRect();
    const { onType: tell, zoom } = liveRef.current;
    if (!box) return;
    const size = { width: box.width / zoom, height: box.height / zoom };
    if (richRef.current) tell?.(draft.characters, size, draft.runs);
    else tell?.(draft.characters, size);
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
      if (composingRef.current) (surfaceRef.current ?? textareaRef.current)?.blur();
      liveRef.current.leave();
    };
    const pause = () => liveRef.current.pause();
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
  React.useLayoutEffect(
    () => () => {
      const typed = typedRef.current;
      if (typed.characters !== opening.characters || JSON.stringify(typed.runs) !== JSON.stringify(opening.runs)) {
        liveRef.current.give(liveRef.current.onLeaveNow, typed);
      }
    },
    [opening],
  );

  // ── Changes of a text with styles ──────────────────────────────────────────

  const state = (): DraftState => ({ draft: typedRef.current, selection: selectionRef.current });
  const show = (next: DraftState) => {
    setDraft(next.draft);
    setSelection(next.selection);
  };

  const replace = (text: string, range: TextSelection, kind: EditKind) => {
    const current = typedRef.current;
    if (range.start === range.end && !text) return;
    history.record(state(), kind === "type" && range.start === range.end ? "type" : null);
    let next = replaceRange(current, range.start, range.end, text);
    const caret = range.start + charLength(text);
    if (text && pendingFormatRef.current) next = formatDraft(next, { start: range.start, end: caret }, pendingFormatRef.current);
    pendingFormatRef.current = null;
    setRefusal(null);
    show({ draft: next, selection: { start: caret, end: caret } });
  };

  const format = (change: TextFormat, merge?: string) => {
    const before = { draft: currentDraft(), selection: selectionRef.current };
    const next = formatDraft(before.draft, before.selection, change);
    if (JSON.stringify(next.runs) === JSON.stringify(before.draft.runs)) return;
    history.record(before, merge ?? null);
    showStyles();
    show({ draft: next, selection: before.selection });
  };

  /** From now on the text is written in the field that shows styles. */
  const showStyles = () => {
    if (richRef.current) return;
    typedRef.current = currentDraft();
    // The focus goes on to the new field only when it was in the old one.
    takeFocusRef.current = textareaRef.current?.ownerDocument.activeElement === textareaRef.current;
    swappingRef.current = true;
    richRef.current = true;
    setRich(true);
  };

  /** Where the field's selection is now; a plain field may not have told yet. */
  const fieldSelection = (): TextSelection => {
    const textarea = textareaRef.current;
    if (richRef.current || !textarea) return selectionRef.current;
    return { start: utf16ToChar(textarea.value, textarea.selectionStart), end: utf16ToChar(textarea.value, textarea.selectionEnd) };
  };

  /** Pasted letters with their own styles, which replace those of the place. No italic is made where there is none. */
  const insertStyled = (text: string, pasted: StyledRange[], range: TextSelection) => {
    if (!faces) return;
    const current = currentDraft();
    history.record({ draft: current, selection: range });
    let next = replaceRange(current, range.start, range.end, text);
    const caret = range.start + charLength(text);
    const inserted = { start: range.start, end: caret };
    next = formatDraft(next, inserted, CLEAR_FORMAT);
    const base = baseFace(faces.text, faces.typography, faces.fonts);
    for (const { start, end, ...style } of pasted) {
      // A typeface of another project is not taken along: the document would refuse the range.
      if (style.font_family !== undefined && runFace(style, base, faces.fonts).familyMissing) delete style.font_family;
      if (style.italic !== undefined && runFace(style, base, faces.fonts).italicMissing) delete style.italic;
      if (Object.keys(style).length > 0) next = formatDraft(next, { start: range.start + start, end: range.start + end }, style);
    }
    pendingFormatRef.current = null;
    setRefusal(null);
    showStyles();
    show({ draft: next, selection: { start: caret, end: caret } });
  };

  const handlePaste = (event: React.ClipboardEvent<HTMLElement>) => {
    // The canvas pastes what reaches the window. A repaint takes the event's target out of the editor before it gets
    // there, so the event must not get there at all.
    event.stopPropagation();
    const plain = plainPasteRef.current;
    plainPasteRef.current = false;
    if (composingRef.current) return;
    const pasted = readStyled(event.clipboardData, plain);
    // A plain field takes plain letters itself.
    if (!pasted || (!richRef.current && (pasted.runs.length === 0 || !faces))) return;
    event.preventDefault();
    if (pasted.runs.length > 0) insertStyled(pasted.text, pasted.runs, fieldSelection());
    else replace(pasted.text, fieldSelection(), "other");
  };

  const handleCopy = (event: React.ClipboardEvent<HTMLElement>, cut: boolean) => {
    const range = selectionRef.current;
    if (range.start === range.end) return;
    event.preventDefault();
    writeStyled(event.clipboardData, typedRef.current, range);
    if (cut) replace("", range, "other");
  };

  /** Control/Cmd+B, I and U on the selected letters, or for the letters typed next at the caret. */
  const formatCommand = (command: "bold" | "italic" | "underline") => {
    if (!faces) return;
    const range = fieldSelection();
    const current = currentDraft();
    const atCaret = range.start === range.end;
    // What the next letter would be: the letter before the caret with what was chosen there already.
    const probe: TextDraft = atCaret
      ? formatDraft({ characters: "x", runs: [{ start: 0, end: 1, ...caretStyle(current, range.start) }] }, { start: 0, end: 1 }, pendingFormatRef.current ?? {})
      : current;
    const at = atCaret ? { start: 0, end: 1 } : range;
    const change = toggleFormat(probe, at, command, faces);
    const why = formatRefusal(probe, at, change, faces);
    setRefusal(why);
    if (why) return;
    if (!atCaret) {
      format(change);
      return;
    }
    pendingFormatRef.current = { ...pendingFormatRef.current, ...change };
    setSelection(range);
    showStyles();
  };

  const step = (direction: "undo" | "redo") => {
    const next = history[direction](state());
    pendingFormatRef.current = null;
    setRefusal(null);
    if (next) show(next);
  };

  /** Keys the two fields share. True: the key was handled. */
  const commonKey = (event: React.KeyboardEvent<HTMLElement>): boolean => {
    if (event.key === "Escape") {
      event.preventDefault();
      onCancel();
      return true;
    }
    const mod = (event.ctrlKey || event.metaKey) && !event.altKey;
    const key = event.key.toLowerCase();
    // Also the chord with Alt that some systems use for it.
    plainPasteRef.current = event.shiftKey && (event.ctrlKey || event.metaKey) && (key === "v" || event.code === "KeyV");
    // Saving stores what is typed so far; the command itself runs in keyDispatch and the text stays open.
    if (mod && !event.shiftKey && key === "s") {
      give(onPause);
      return true;
    }
    if (event.key === "Enter" && (event.ctrlKey || event.metaKey)) {
      event.preventDefault();
      give(onCommit);
      return true;
    }
    if (mod && !event.shiftKey && (key === "b" || key === "i" || key === "u") && faces) {
      event.preventDefault();
      formatCommand(key === "b" ? "bold" : key === "i" ? "italic" : "underline");
      return true;
    }
    return false;
  };

  /** Left and Right through mixed directions, as the text is seen. */
  const visualArrow = (event: React.KeyboardEvent<HTMLElement>, text: string, at: number, moveTo: (index: number) => void): boolean => {
    if (event.key !== "ArrowLeft" && event.key !== "ArrowRight") return false;
    if (!resolveBidi || event.shiftKey || event.ctrlKey || event.metaKey || event.altKey || !hasRtlCharacters(text)) return false;
    const hint = caretStopRef.current?.index === at ? caretStopRef.current.stop : null;
    const moved = moveVisualCaret(text, at, event.key === "ArrowLeft" ? "left" : "right", resolveBidi, hint);
    event.preventDefault();
    caretStopRef.current = moved.stop === null ? null : { index: moved.index, stop: moved.stop };
    moveTo(moved.index);
    return true;
  };

  const handleRichKeyDown = (event: React.KeyboardEvent<HTMLDivElement>) => {
    event.stopPropagation();
    if (composingRef.current || event.nativeEvent.isComposing || event.keyCode === 229) return;
    const mod = (event.ctrlKey || event.metaKey) && !event.altKey;
    const key = event.key.toLowerCase();
    if (mod && (key === "z" || (key === "y" && !event.shiftKey))) {
      event.preventDefault();
      step(key === "y" || event.shiftKey ? "redo" : "undo");
      return;
    }
    if (commonKey(event)) return;
    if (event.key.startsWith("Arrow")) history.settle();
    const { start, end } = selectionRef.current;
    const text = typedRef.current.characters;
    if (start !== end) return;
    const root = event.currentTarget;
    visualArrow(event, text, charToUtf16(text, start), (index) => {
      const position = utf16ToChar(text, index);
      pendingFormatRef.current = null;
      setSelection({ start: position, end: position });
      writeSelection(root, text, { start: position, end: position });
    });
  };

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
        setDraft({ characters: next.value, runs: [] });
        pendingSelectionRef.current = { start: next.selectionStart, end: next.selectionEnd };
      }
      return;
    }
    const target = event.currentTarget;
    if (
      target.selectionStart === target.selectionEnd &&
      visualArrow(event, target.value, target.selectionStart, (index) => target.setSelectionRange(index, index))
    ) {
      return;
    }
    commonKey(event);
  };

  const handleBlur = (event: React.FocusEvent<HTMLDivElement>) => {
    if (swappingRef.current) return;
    const root = event.currentTarget;
    const next = event.relatedTarget as Node | null;
    if (next && root.contains(next)) return;
    const windowOnly = root.contains(root.ownerDocument.activeElement);
    if (composingRef.current) {
      leaveAfterCompositionRef.current = !windowOnly;
      return;
    }
    give(windowOnly ? onPause : onLeave);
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
  /** The CSS of a part of the text, after the rules of the engine. */
  const styleOf = (run: TextRunStyle): PartStyle => {
    const style: React.CSSProperties = {};
    if (!faces) return { style };
    const found = runFace(run, baseFace(faces.text, faces.typography, faces.fonts), faces.fonts);
    if (found.face && found.face.id !== drawnFace(faces.text, faces.typography, faces.fonts)?.id) {
      style.fontFamily = engineFontFamily(found.face.id, fallbackFontId);
      style.fontWeight = found.face.weight;
    }
    const script = run.position ? scriptBox(run.font_size ?? fontSize, run.position) : undefined;
    const size = script?.size ?? run.font_size ?? fontSize;
    if (script || run.font_size !== undefined) style.fontSize = `${size * camera.zoom}px`;
    if (script) style.verticalAlign = `${script.rise * camera.zoom}px`;
    if (run.case === "upper" || run.case === "lower") style.textTransform = `${run.case}case`;
    if (run.color) style.color = cssColour(run.color);
    if (!run.underline && !run.strikethrough) return { style };

    const usual = decorationThickness(size);
    const thickness = run.underline_thickness ?? usual;
    const lines = (line: string, width: number): React.CSSProperties => ({
      textDecorationLine: line,
      textDecorationThickness: `${width * camera.zoom}px`,
      textDecorationSkipInk: "none",
    });
    const own: React.CSSProperties = run.underline
      ? {
          textUnderlineOffset: `${(run.underline_offset ?? underlineOffset(size)) * camera.zoom}px`,
          ...(run.underline_color ? { textDecorationColor: cssColour(run.underline_color) } : {}),
        }
      : {};
    // An element styles all its lines alike: an underline with its own look beside a strikethrough goes inside.
    if (run.underline && run.strikethrough && (thickness !== usual || run.underline_color)) {
      return { style: { ...style, ...lines("line-through", usual) }, under: { ...lines("underline", thickness), ...own } };
    }
    const drawn = [run.underline ? "underline" : "", run.strikethrough ? "line-through" : ""].filter(Boolean).join(" ");
    return { style: { ...style, ...lines(drawn, run.underline ? thickness : usual), ...own } };
  };

  const field = rich ? (
    <RichTextSurface
      id={textareaId}
      label={t("inlineText.label", { name: nodeName })}
      elementRef={surfaceRef}
      takeFocus={takeFocusRef.current}
      scale={camera.zoom}
      draft={draft}
      selection={selection}
      styleOf={styleOf}
      style={{
        ...look,
        // Each part is as high as its own face says, unless the text states a height.
        ...(lineChosen ? {} : { lineHeight: "normal" }),
        fontSynthesis: "none",
      }}
      onSelect={(next) => {
        history.settle();
        pendingFormatRef.current = null;
        setRefusal(null);
        setSelection(next);
      }}
      onCopy={(event) => handleCopy(event, false)}
      onCut={(event) => handleCopy(event, true)}
      onPaste={handlePaste}
      onReplace={replace}
      onWritten={(characters, next) => {
        history.record(state());
        let written = changedCharacters(typedRef.current, characters);
        const from = selectionRef.current.start;
        if (pendingFormatRef.current && next.start > from) written = formatDraft(written, { start: from, end: next.start }, pendingFormatRef.current);
        pendingFormatRef.current = null;
        show({ draft: written, selection: next });
      }}
      onUndo={() => step("undo")}
      onRedo={() => step("redo")}
      onFormatCommand={formatCommand}
      onCompose={(active) => {
        composingRef.current = active;
        setComposing(active);
        if (!active && leaveAfterCompositionRef.current) {
          leaveAfterCompositionRef.current = false;
          give(onLeave);
        }
      }}
      onKeyDown={handleRichKeyDown}
    />
  ) : (
    <textarea
      ref={textareaRef}
      id={textareaId}
      className="lh-canvas-inline-textarea"
      aria-keyshortcuts="Control+Enter Escape"
      value={draft.characters}
      rows={Math.max(1, Math.round(scaledHeight / scaledLine))}
      style={SIZES_ITSELF ? look : { ...look, minWidth: 0, width: "100%" }}
      onChange={(event) => setDraft({ characters: event.currentTarget.value, runs: [] })}
      onPaste={handlePaste}
      onSelect={(event) => {
        const { value, selectionStart, selectionEnd } = event.currentTarget;
        const next = { start: utf16ToChar(value, selectionStart), end: utf16ToChar(value, selectionEnd) };
        const now = selectionRef.current;
        if (next.start === now.start && next.end === now.end) return;
        setRefusal(null);
        setSelection(next);
      }}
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
        setDraft({ characters: event.currentTarget.value, runs: [] });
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
        const target = event.target as HTMLElement;
        if (target === textareaRef.current || surfaceRef.current?.contains(target)) return;
        // The fields of the style bar take the focus: a list or a colour would not open otherwise.
        if (target.closest("input, select, option")) return;
        event.preventDefault();
      }}
      onFocus={(event) => {
        leaveAfterCompositionRef.current = false;
        setInBar(barRef.current?.contains(event.target) ?? false);
      }}
      onBlur={handleBlur}
      onDoubleClick={(event) => event.stopPropagation()}
      onKeyDown={(event) => event.stopPropagation()}
      onKeyUp={(event) => event.stopPropagation()}
    >
      <label className="lh-sr-only" htmlFor={textareaId}>
        {t("inlineText.label", { name: nodeName })}
      </label>
      {SIZES_ITSELF || rich ? field : (
        <div className="lh-canvas-inline-sized">
          <div aria-hidden="true" dir="auto" style={look}>{`${draft.characters}\u200b`}</div>
          {field}
        </div>
      )}
      {inBar && !rich && selection.end > selection.start ? (
        <div aria-hidden="true" dir="auto" className="lh-canvas-inline-marks" style={{ ...look, color: "transparent", background: "none", ...(grows ? {} : { width: "100%" }) }}>
          {draft.characters.slice(0, charToUtf16(draft.characters, selection.start))}
          <mark>{draft.characters.slice(charToUtf16(draft.characters, selection.start), charToUtf16(draft.characters, selection.end))}</mark>
          {draft.characters.slice(charToUtf16(draft.characters, selection.end))}
        </div>
      ) : null}
      {faces && selection.end > selection.start && !composing ? (
        <TextStyleBar
          key={`${selection.start}-${selection.end}`}
          barRef={barRef}
          draft={draft}
          selection={selection}
          faces={faces}
          fontSize={fontSize}
          colour={colours?.colour.startsWith("#") ? colours.colour.slice(0, 7) : "#000000"}
          refusal={refusal}
          onRefuse={setRefusal}
          onFormat={format}
          onDone={() => (surfaceRef.current ?? textareaRef.current)?.focus()}
        />
      ) : null}
      {/* A press beside the text saves it and Escape drops it, so the buttons only show on touch and by keyboard.
          With a tabindex of their own Safari's Tab stops at them too. */}
      <div className="lh-canvas-inline-actions">
        <button
          type="button"
          tabIndex={0}
          className="lh-button lh-button--primary lh-button--compact"
          onClick={() => give(onCommit)}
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
