import * as React from "react";
import { useI18n } from "../i18n/index.ts";
import {
  LINE_BREAK,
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
  type Document,
  type TextFormat,
  type TextListItem,
  type TextRunStyle,
  hasEmoji,
  CJK_FONTS,
  cjkLanguageOf,
  cjkLanguagesOf,
  cjkWeight,
  firstCjkLanguage,
  needsCjkFont,
  type TextLanguage,
} from "@layouthero/core";
import { CJK_STYLE } from "@layouthero/export";
import { graphemeDeletionForKey } from "../editor/grapheme.ts";
import { hasRtlCharacters, loadEngineBidi } from "./textBidi.ts";
import { worldToScreen } from "./camera.ts";
import { onFontKept } from "@layouthero/renderer";
import { ensureCjkFont, ensureEmojiFont } from "./emojiFont.ts";
import { emojiFamilyOnly, engineFontFamily, withCjkFamily, withEmojiFamily } from "./engineFaces.ts";
import { positionAt, RichTextSurface, writeSelection, type EditKind, type PartStyle } from "./RichTextSurface.tsx";
import { TextStyleBar } from "./TextStyleBar.tsx";
import { useTextLift } from "./textLift.ts";
import { readStyled, writeStyled } from "./textClipboard.ts";
import {
  CLEAR_FORMAT,
  DraftHistory,
  autoList,
  backspaceInList,
  enterInList,
  pasteItems,
  tabInList,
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

/** The list of pages and places of the link field stands in the body, yet belongs to the text being written. */
const inLinkList = (target: Node): boolean => target instanceof Element && target.closest("[data-link-picker]") !== null;

export interface InlineTextEditorProps {
  /** The project, for the link field's pages and places. */
  document?: Document;
  nodeId: string;
  nodeName: string;
  pageId: string;
  /** The chosen language of the page (`export.reading.1`), so that the field shapes letters as the canvas does. */
  lang?: string | undefined;
  initialText: string;
  /** The drawn size, line height and side of the text, in document px. */
  fontSize: number;
  lineHeight?: number;
  /** The line height is the one of the font itself; `lineHeight` then only counts the rows. */
  ownLine?: boolean;
  /** Of the text style, in px of the document. */
  letterSpacing?: number;
  align?: "left" | "center" | "right";
  justify?: boolean;
  /** Lines of a paragraph are of much the same length. The line limit and "pretty" are not applied while writing. */
  balance?: boolean;
  /** Where the lines stand in a box higher than they are. */
  verticalAlign?: "middle" | "bottom";
  /** Paragraphs are blocks: the space between them and the indent of their first lines, in document px. */
  blocks?: { spacing: number; indent: number };
  /** The list items of the text (`text.lists.1`), the space between them (document px) and whether bullets hang. */
  listItems?: readonly TextListItem[] | undefined;
  list?: { spacing?: number; hanging?: boolean } | undefined;
  /** What the box leaves out above the first line and below the last one, in document px. */
  trim?: { top: number; bottom: number };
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
  /** The document draws color emoji (`text.emoji.1`). */
  emoji?: boolean;
  /**
   * Whether the document will draw color emoji once this text brings the first one. Asked when an emoji is written
   * and `emoji` is off: the field then shows what the canvas will draw, before the text is confirmed.
   */
  firstEmoji?: (() => boolean) | undefined;
  /** The document draws Japanese or Korean (`text.cjk.1`): its language, and the one the layer states. */
  cjk?: { document: TextLanguage; layer?: TextLanguage | undefined } | undefined;
  /** The same for the first Japanese or Korean letters: asked when `cjk` is not there. */
  firstCjk?: (() => boolean) | undefined;
  /** `lineHeight` is one the text or its text style states, for every part of it. */
  lineChosen?: boolean;
  /**
   * The user said "done": the button or Control/Cmd+Enter. A refusal leaves the editor open. `runs` is there
   * when the text has or had styles of its parts, `items` when it has or had lists; the same for the other two.
   */
  onCommit: (characters: string, runs?: StyledRange[], items?: TextListItem[]) => void;
  /** The user went on to something else. The text is written and the editor goes away. */
  onLeave: (characters: string, runs?: StyledRange[], items?: TextListItem[]) => void;
  /** The window lost the focus or is closing. The text is written and the editor stays. */
  onPause: (characters: string, runs?: StyledRange[], items?: TextListItem[]) => void;
  /** Escape or the button: the only way to drop the text. */
  onCancel: () => void;
  /** What is typed so far and how big it is, in document px, for whoever shows the layer beside the canvas. */
  onType?: ((characters: string, size: { width: number; height: number }, runs?: StyledRange[]) => void) | undefined;
  /** A text the document refused before, offered again. */
  draftText?: string;
  draftRuns?: readonly StyledRange[] | undefined;
  draftItems?: readonly TextListItem[] | undefined;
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
  document,
  nodeId,
  nodeName,
  pageId,
  lang,
  initialText,
  fontSize,
  // The engine's height of a line without one of its own: `font_size * 1.2`.
  lineHeight = fontSize * 1.2,
  ownLine = false,
  letterSpacing = 0,
  align,
  justify = false,
  balance = false,
  verticalAlign,
  blocks: blockFields,
  listItems,
  list,
  draftItems,
  trim,
  fontFamily: textFamily,
  fontWeight,
  rect,
  grows = false,
  colours,
  camera,
  runs,
  faces,
  fallbackFontId,
  emoji: documentEmoji,
  firstEmoji,
  cjk: documentCjk,
  firstCjk,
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
  const [opening] = React.useState<TextDraft>(() => {
    const items = draftItems ?? listItems ?? [];
    return { characters: draftText ?? initialText, runs: [...(draftRuns ?? runs ?? [])], ...(items.length > 0 ? { items: [...items] } : {}) };
  });
  const [draft, setDraftState] = React.useState(opening);
  // The first emoji was written here and the document does not know it yet.
  const [writtenEmoji, setWrittenEmoji] = React.useState(false);
  const emoji = documentEmoji || writtenEmoji;
  // The same for the first Japanese or Korean letters. Their language is the one the document will take with them.
  const [writtenCjk, setWrittenCjk] = React.useState(false);
  const firstLanguage = writtenCjk && !documentCjk ? firstCjkLanguage(draft.characters, navigator.languages ?? []) : undefined;
  const cjk = documentCjk ?? (firstLanguage ? { document: firstLanguage } : undefined);
  const fontFamily = writtenEmoji && textFamily ? withEmojiFamily(textFamily) : textFamily;
  // What the user typed, also after the field is gone from the page.
  const typedRef = React.useRef(draft);
  const setDraft = (value: TextDraft) => {
    typedRef.current = value;
    setDraftState(value);
  };
  // A list makes blocks of the paragraphs, also one that was begun a moment ago.
  const blocks = blockFields ?? (draft.items ? { spacing: 0, indent: 0 } : undefined);
  // A text with styles or with paragraphs as blocks is written in a field that shows them; once there, it stays
  // there until the editing ends.
  // A text that draws color emoji is written in the field with styles: the variation selector that asks for the
  // color form stands in an element of its own there, which a plain field cannot do.
  const [rich, setRich] = React.useState(opening.runs.length > 0 || blocks !== undefined || emoji === true);
  /** Whether list items are part of what is written: the text has or had some. */
  const hadItems = React.useRef(opening.items !== undefined);
  /** Whether the ranges are part of what is written: the text has or had some. */
  const hadRuns = React.useRef(opening.runs.length > 0);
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
  // A text that opens with its styles takes the focus like the plain field: without it typing would press canvas shortcuts.
  const takeFocusRef = React.useRef(rich);
  /** Where a press went down in the plain field while the focus was in the style bar. */
  const pressRef = React.useRef<{ x: number; y: number } | null>(null);
  const [refusal, setRefusal] = React.useState<FormatRefusal | null>(null);
  const [composing, setComposing] = React.useState(false);
  const composingRef = React.useRef(false);
  /** The focus left in the middle of an IME composition; the text is complete when it ends. */
  const leaveAfterCompositionRef = React.useRef(false);
  /** The text as it was when the composition began: what is saved if the editor must give it up half way. */
  const beforeCompositionRef = React.useRef<TextDraft | null>(null);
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
  const lift = useTextLift({ fontFamily, fontWeight, fontSize: `${scaledFont}px` });

  const currentDraft = (): TextDraft =>
    richRef.current ? typedRef.current : { characters: textareaRef.current?.value ?? typedRef.current.characters, runs: [] };
  /** Tells `to` what is written now; the ranges and the list items only when the text has or had any. */
  const settledDraft = (): TextDraft => (composingRef.current ? beforeCompositionRef.current : null) ?? currentDraft();
  const give = (to: InlineTextEditorProps["onCommit"], written: TextDraft = settledDraft()) => {
    if (written.runs.length > 0) hadRuns.current = true;
    if (written.items) hadItems.current = true;
    if (hadItems.current) to(written.characters, hadRuns.current ? written.runs : undefined, written.items ?? []);
    else if (hadRuns.current) to(written.characters, written.runs);
    else to(written.characters);
  };

  const trimmed = trim ? trim.top + trim.bottom : 0;
  const live = { onType, give, onLeaveNow: onLeave, leave: () => give(onLeave), pause: () => give(onPause), zoom: camera.zoom, trimmed };
  const liveRef = React.useRef(live);
  React.useLayoutEffect(() => {
    liveRef.current = live;
  });

  // A file that arrives changes how large the same letters are.
  const [fontsRead, setFontsRead] = React.useState(0);
  React.useEffect(() => onFontKept(() => setFontsRead((value) => value + 1)), []);

  React.useEffect(() => {
    const box = (surfaceRef.current ?? textareaRef.current)?.getBoundingClientRect();
    const { onType: tell, zoom, trimmed: cut } = liveRef.current;
    // Nothing is told of letters an input method still composes.
    if (!box || composingRef.current) return;
    const size = { width: box.width / zoom, height: box.height / zoom - cut };
    if (draft.runs.length > 0 || hadRuns.current) tell?.(draft.characters, size, draft.runs);
    else tell?.(draft.characters, size);
  }, [draft, fontsRead]);

  // The press itself ends the edit, before the pressed thing hears of it. Waiting for the blur is too late:
  // it comes after `pointerdown`, so the press would still act on the old selection, and it does not come
  // at all from a control that keeps the focus where it is.
  React.useEffect(() => {
    const document = rootRef.current?.ownerDocument;
    const view = document?.defaultView;
    if (!document || !view) return;
    const press = (event: PointerEvent) => {
      if (event.target instanceof Node && (rootRef.current?.contains(event.target) || inLinkList(event.target))) return;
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
      const typed = (composingRef.current ? beforeCompositionRef.current : null) ?? typedRef.current;
      const changed = (of: (draft: TextDraft) => unknown) => JSON.stringify(of(typed)) !== JSON.stringify(of(opening));
      if (typed.characters !== opening.characters || changed((text) => text.runs) || changed((text) => text.items)) {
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
    if (text === " " && kind === "other") makeList();
  };

  /** A sign and a space at the start of a line start a list: a step of its own, so one undo gives the signs back. */
  const makeList = () => {
    const typed = state();
    const made = autoList(typed.draft, typed.selection);
    if (!made) return;
    history.record(typed);
    hadItems.current = true;
    show(made);
  };

  /** Enter or Backspace where a list has a rule of its own. */
  const listKey = (key: "enter" | "backspace", at: TextSelection): boolean => {
    const next = (key === "enter" ? enterInList : backspaceInList)(typedRef.current, at);
    if (!next) return false;
    history.record({ draft: typedRef.current, selection: at });
    pendingFormatRef.current = null;
    show({ draft: next, selection: at });
    return true;
  };

  const format = (change: TextFormat, merge?: string) => {
    const before = { draft: currentDraft(), selection: selectionRef.current };
    const next = formatDraft(before.draft, before.selection, change);
    if (JSON.stringify(next.runs) === JSON.stringify(before.draft.runs)) return;
    history.record(before, merge ?? null);
    showStyles();
    show({ draft: next, selection: before.selection });
  };

  /** A list button of the bar. */
  const listed = (next: TextDraft) => {
    history.record({ draft: currentDraft(), selection: selectionRef.current });
    hadItems.current = true;
    showRich();
    show({ draft: next, selection: selectionRef.current });
  };

  /** From now on the text is written in the field that shows styles. */
  const showStyles = () => {
    hadRuns.current = true;
    showRich();
  };

  /** From now on the text is written in the field that shows styles and lists. */
  const showRich = () => {
    if (richRef.current) return;
    typedRef.current = currentDraft();
    // The new field takes the caret where the old one has it now, which may be further than it told.
    const caret = fieldSelection();
    selectionRef.current = caret;
    setSelection(caret);
    // The focus goes on to the new field only when it was in the old one, or was on its way there.
    takeFocusRef.current = pressRef.current !== null || textareaRef.current?.ownerDocument.activeElement === textareaRef.current;
    swappingRef.current = true;
    richRef.current = true;
    setRich(true);
  };

  /**
   * A press in the plain field takes the focus from the style bar, and a value left there is set at that moment: the
   * first style brings the other field in the middle of the press. It then takes the caret, or what was dragged over.
   */
  const pressed = ({ clientX, clientY, currentTarget }: React.MouseEvent<HTMLElement>) => {
    const document = currentTarget.ownerDocument;
    pressRef.current = { x: clientX, y: clientY };
    document.addEventListener(
      "mouseup",
      (event) => {
        const from = pressRef.current;
        pressRef.current = null;
        const root = surfaceRef.current;
        if (!from || !root) return;
        const { characters } = currentDraft();
        const start = positionAt(root, characters, from.x, from.y);
        const end = positionAt(root, characters, event.clientX, event.clientY) ?? start;
        root.focus();
        if (start === null || end === null) return;
        const next = { start: Math.min(start, end), end: Math.max(start, end) };
        writeSelection(root, characters, next);
        setSelection(next);
      },
      { once: true },
    );
  };

  const asksEmoji = !emoji && !composing && draft.characters !== initialText && hasEmoji(draft.characters);
  const firstEmojiRef = React.useRef(firstEmoji);
  React.useEffect(() => {
    firstEmojiRef.current = firstEmoji;
  });
  React.useEffect(() => {
    if (!asksEmoji || !firstEmojiRef.current?.()) return;
    let open = true;
    void ensureEmojiFont().then((found) => {
      if (found && open) setWrittenEmoji(true);
    });
    return () => void (open = false);
  }, [asksEmoji]);

  const asksCjk = !documentCjk && !writtenCjk && !composing && draft.characters !== initialText && firstCjkLanguage(draft.characters, navigator.languages ?? []) !== undefined;
  const firstCjkRef = React.useRef(firstCjk);
  React.useEffect(() => {
    firstCjkRef.current = firstCjk;
  });
  React.useEffect(() => {
    if (asksCjk && firstCjkRef.current?.()) setWrittenCjk(true);
  }, [asksCjk]);
  // The files those letters are drawn from; `engineFaces` puts each on the page as it arrives.
  const firstFiles = firstLanguage
    ? CJK_FONTS.filter(
        (font) =>
          cjkLanguagesOf(draft.characters, cjkLanguageOf(draft.characters, undefined, firstLanguage)).includes(font.language) &&
          [fontWeight ?? 400, ...draft.runs.map((run) => run.font_weight)].some((weight) => weight !== undefined && cjkWeight(weight) === font.weight),
      )
    : [];
  const firstFileNames = firstFiles.map((font) => font.sha256).join(" ");
  React.useEffect(() => {
    for (const font of CJK_FONTS) if (firstFileNames.includes(font.sha256)) void ensureCjkFont(font);
  }, [firstFileNames]);

  // The first emoji typed switches color emoji on: from then on the text is written in the field with styles.
  React.useEffect(() => {
    if (emoji) showRich();
    // showRich is the same from one render to the next; only the switch itself decides.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [emoji]);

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
    const read = readStyled(event.clipboardData, plain);
    // Where paragraphs are not blocks, a forced break is a line feed.
    const pasted = read && !blocks && !read.items ? { ...read, text: read.text.replaceAll(LINE_BREAK, "\n") } : read;
    // A plain field takes plain letters itself, unless a tab among them comes as a space.
    const tabs = event.clipboardData.getData("text/plain").includes("\t");
    if (!pasted || (!richRef.current && !pasted.items && !tabs && (pasted.runs.length === 0 || !faces))) return;
    event.preventDefault();
    const range = fieldSelection();
    // A list is written in the field that shows lists; it takes what a plain field holds before anything is added.
    if (pasted.items) {
      hadItems.current = true;
      showRich();
    }
    if (pasted.runs.length > 0 && faces) insertStyled(pasted.text, pasted.runs, range);
    else replace(pasted.text, range, "other");
    // One step of undo with the letters.
    if (pasted.items) show({ draft: pasteItems(typedRef.current, range.start, pasted.text, pasted.items), selection: selectionRef.current });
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
    const plain = !mod && !event.shiftKey && !event.altKey;
    if (plain && (event.key === "Enter" || event.key === "Backspace") && listKey(event.key === "Enter" ? "enter" : "backspace", { start, end })) {
      event.preventDefault();
      return;
    }
    if (event.key === "Tab" && !mod && !event.altKey) {
      // Outside a list, and out of its outermost level, Tab goes on to the next control as ever.
      const next = tabInList(typedRef.current, { start, end }, event.shiftKey);
      if (!next) return;
      event.preventDefault();
      history.record(state());
      show({ draft: next, selection: { start, end } });
      return;
    }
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
    if (next && (root.contains(next) || inLinkList(next))) return;
    const windowOnly = root.contains(root.ownerDocument.activeElement);
    if (composingRef.current) {
      leaveAfterCompositionRef.current = !windowOnly;
      return;
    }
    give(windowOnly ? onPause : onLeave);
  };

  // The language the engine draws the letters of the field in; undefined: the browser is left to the computer.
  const language = cjk && needsCjkFont(draft.characters) ? cjkLanguageOf(draft.characters, cjk.layer, cjk.document) : undefined;
  const familyWithLetters = (family: string | undefined) => (language && family ? cjkLanguagesOf(draft.characters, language).reduce(withCjkFamily, family) : family);

  const look: React.CSSProperties = {
    fontFamily: familyWithLetters(fontFamily),
    // As the engine: lines end between these letters, none before closing marks, and nothing is added between them.
    ...(language ? (CJK_STYLE as React.CSSProperties) : {}),
    fontWeight,
    fontSize: `${scaledFont}px`,
    // Chrome on Linux rounds the width of every letter to whole pixels unless it is told not to.
    textRendering: "geometricPrecision",
    ...(lift ? { translate: `0 ${lift}px` } : {}),
    lineHeight: ownLine ? "normal" : `${scaledLine}px`,
    // As the engine draws a variable font: its default optical size, whatever the size of the text.
    fontOpticalSizing: "none",
    // Always said: the app around the canvas has a letter spacing of its own, which would move the line breaks.
    letterSpacing: letterSpacing ? `${letterSpacing * camera.zoom}px` : "normal",
    textAlign: justify ? "justify" : align,
    ...(justify ? { textAlignLast: align ?? "start" } : {}),
    ...(balance ? { textWrap: "balance" } : {}),
    // A field placed in its box, or trimmed, is as high as its lines.
    ...(verticalAlign || trim ? { flex: "0 0 auto" } : { minHeight: scaledHeight }),
    ...(trim ? { marginTop: -trim.top * camera.zoom, marginBottom: -trim.bottom * camera.zoom } : {}),
    ...(blocks?.indent ? { textIndent: `${blocks.indent * camera.zoom}px` } : {}),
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
      style.fontFamily = familyWithLetters(engineFontFamily(found.face.id, fallbackFontId, emoji));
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

  // The browser lets the taller letters of the emoji font make a line higher; the engine does not. Where every part
  // has the face and size of the text, the field states the height the canvas uses, as `look` does.
  const evenLines =
    emoji === true &&
    hasEmoji(draft.characters) &&
    draft.runs.every((run) => run.font_size === undefined && run.font_family === undefined && run.font_weight === undefined && run.position === undefined);

  const field = rich ? (
    <RichTextSurface
      id={textareaId}
      label={t("inlineText.label", { name: nodeName })}
      elementRef={surfaceRef}
      takeFocus={takeFocusRef.current}
      scale={camera.zoom}
      paragraphGap={blocks ? blocks.spacing * camera.zoom : undefined}
      lists={{ em: scaledFont, gap: (list?.spacing ?? blocks?.spacing ?? 0) * camera.zoom, hanging: list?.hanging ?? false }}
      onListKey={listKey}
      draft={draft}
      selection={selection}
      styleOf={styleOf}
      emojiFamily={emoji ? emojiFamilyOnly() : undefined}
      style={{
        ...look,
        // Hanging markers stand outside the field.
        ...(list?.hanging && draft.items ? { overflow: "visible" } : {}),
        // Each part is as high as its own face says, unless the text states a height.
        ...(lineChosen || evenLines ? {} : { lineHeight: "normal" }),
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
        if (active) beforeCompositionRef.current = typedRef.current;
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
      onChange={(event) => {
        const { value, selectionStart } = event.currentTarget;
        const typed = typedRef.current.characters;
        setDraft({ characters: value, runs: [] });
        // A space just typed may start a list; the field with the list then takes over.
        const spaced = value.length === typed.length + 1 && value[selectionStart - 1] === " " && !composingRef.current;
        if (!spaced) return;
        const caret = utf16ToChar(value, selectionStart);
        if (!autoList({ characters: value, runs: [] }, { start: caret, end: caret })) return;
        setSelection({ start: caret, end: caret });
        showRich();
        makeList();
      }}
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
        beforeCompositionRef.current = currentDraft();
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
      lang={language ?? lang}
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
        // Lines higher than the box start at its top.
        ...(verticalAlign ? { flexDirection: "column" as const, justifyContent: verticalAlign === "middle" ? "safe center" : "safe flex-end", height: scaledHeight } : {}),
      }}
      onPointerDown={(event) => event.stopPropagation()}
      // A press on a button or the label keeps the focus in the text. Safari does not give the focus to a
      // button, so without this Cancel would look like leaving the editor.
      onMouseDown={(event) => {
        const target = event.target as HTMLElement;
        if (target === textareaRef.current && barRef.current?.contains(target.ownerDocument.activeElement)) pressed(event);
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
          onList={listed}
          onDone={() => {
            // The first style changes the field: the focus goes on to the new one, the old one is about to go.
            if (swappingRef.current) takeFocusRef.current = true;
            else (surfaceRef.current ?? textareaRef.current)?.focus();
          }}
          document={document}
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
