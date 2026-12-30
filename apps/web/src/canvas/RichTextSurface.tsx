// The field of a text with styles: a `contenteditable` that the browser never changes on its own, except while an
// input method composes. Every other edit is read from `beforeinput` and made on the draft, and the field is
// written again from the draft with the selection put back.
import * as React from "react";
import { LINE_BREAK, charToUtf16, drawnRuns, emojiRanges, listPlaces, paragraphCount, textSegments, utf16ToChar, type TextRunStyle } from "@layouthero/core";
import type { TextDraft, TextSelection } from "./textDraft.ts";

/** The line break a forced break of a paragraph is (`Shift+Enter` where paragraphs are blocks). */
const forced = (node: Node): node is HTMLBRElement => node instanceof HTMLBRElement && node.dataset.break !== undefined;
const isParagraph = (node: Node): node is HTMLDivElement => node instanceof HTMLDivElement && node.dataset.paragraph !== undefined;

/** The characters written in `root`, or in a copy of a part of it. */
function writtenText(root: Node): string {
  let text = "";
  let paragraphs = 0;
  for (const child of root.childNodes) {
    if (child.nodeType === Node.TEXT_NODE) text += (child as Text).data;
    else if (child instanceof HTMLBRElement) text += child.dataset.end !== undefined ? "" : forced(child) ? LINE_BREAK : "\n";
    else if (isParagraph(child)) {
      // Every paragraph after the first begins with the line feed before it, also after an empty one.
      text += `${paragraphs > 0 ? "\n" : ""}${writtenText(child)}`;
      paragraphs += 1;
    } else {
      // Some browsers wrap a line they made themselves in a block of its own.
      if (text && child instanceof HTMLDivElement && !text.endsWith("\n")) text += "\n";
      text += writtenText(child);
    }
  }
  return text;
}


/** The character position of a point of the DOM inside `root`. */
function positionOf(root: HTMLElement, node: Node, offset: number, characters: string): number {
  const range = root.ownerDocument.createRange();
  range.selectNodeContents(root);
  range.setEnd(node, offset);
  return utf16ToChar(characters, writtenText(range.cloneContents()).length);
}

/** The character position under a point of the window; null: there are no letters of the field there. */
export function positionAt(root: HTMLElement, characters: string, x: number, y: number): number | null {
  const document = root.ownerDocument as Document & { caretRangeFromPoint?: (x: number, y: number) => Range | null };
  const place = document.caretPositionFromPoint?.(x, y);
  const range = place ? null : document.caretRangeFromPoint?.(x, y);
  const [node, offset] = place ? [place.offsetNode, place.offset] : [range?.startContainer, range?.startOffset ?? 0];
  return node && root.contains(node) ? positionOf(root, node, offset, characters) : null;
}

/** The point of the DOM at a UTF-16 offset of the written text. */
function pointAt(root: HTMLElement, offset: number): [Node, number] {
  let left = offset;
  const paragraphs = [...root.children].filter(isParagraph);
  let scope: HTMLElement = root;
  for (const paragraph of paragraphs) {
    scope = paragraph;
    const length = writtenText(paragraph).length;
    if (left <= length) break;
    left -= length + 1;
  }
  const walker = scope.ownerDocument.createTreeWalker(scope, NodeFilter.SHOW_TEXT | NodeFilter.SHOW_ELEMENT);
  let last: Text | null = null;
  for (let node = walker.nextNode(); node; node = walker.nextNode()) {
    if (node.nodeType === Node.TEXT_NODE) {
      const text = node as Text;
      if (left <= text.length) return [text, left];
      left -= text.length;
      last = text;
    } else if (forced(node)) {
      const parent = node.parentNode!;
      const index = [...parent.childNodes].indexOf(node);
      if (left === 0) return [parent, index];
      left -= 1;
      // Just after the break: before whatever follows it.
      if (left === 0) return [parent, index + 1];
      last = null;
    }
  }
  return last ? [last, last.length] : [scope, 0];
}

export function readSelection(root: HTMLElement, characters: string): TextSelection | null {
  const selection = root.ownerDocument.getSelection();
  if (!selection || !selection.anchorNode || !selection.focusNode) return null;
  if (!root.contains(selection.anchorNode) || !root.contains(selection.focusNode)) return null;
  const a = positionOf(root, selection.anchorNode, selection.anchorOffset, characters);
  const b = positionOf(root, selection.focusNode, selection.focusOffset, characters);
  return { start: Math.min(a, b), end: Math.max(a, b) };
}

export function writeSelection(root: HTMLElement, characters: string, { start, end }: TextSelection): void {
  const selection = root.ownerDocument.getSelection();
  if (!selection) return;
  const [from, fromOffset] = pointAt(root, charToUtf16(characters, start));
  const [to, toOffset] = pointAt(root, charToUtf16(characters, end));
  try {
    selection.setBaseAndExtent(from, fromOffset, to, toOffset);
  } catch {
    // Some test environments do not implement selections.
  }
}

/** The CSS of a part of the text; `under`: of an element inside it, for an underline with its own look. */
export interface PartStyle {
  style: React.CSSProperties;
  under?: React.CSSProperties;
}

/** How the items of lists stand in the field, in px of the screen but for `em`, the size of the text. */
export interface SurfaceLists {
  em: number;
  /** Between two items. */
  gap: number;
  hanging: boolean;
}

/** What one paragraph of the field looks like. */
interface Block {
  gap: number;
  marker?: string;
  /** Px its text starts further in, as an item. */
  indent?: number;
}

/** The blocks of the paragraphs of a draft: the space above each and what it is as a list item. */
function blocksOf(draft: TextDraft, paragraphGap: number, lists: SurfaceLists): Block[] {
  const count = paragraphCount(draft.characters);
  const places = listPlaces(draft.items ?? [], count, lists.hanging);
  return places.map((place, index) => {
    const gap = index === 0 ? 0 : place && places[index - 1] ? lists.gap : paragraphGap;
    return place ? { gap, marker: place.marker, indent: place.indent * lists.em } : { gap };
  });
}

/**
 * Writes the draft into the field, a `span` for each piece with a style. `marked` is shown as a selection while the
 * focus is elsewhere, for example in the field of a link address.
 */
function writeDraft(
  root: HTMLElement,
  draft: TextDraft,
  styleOf: (style: TextRunStyle) => PartStyle,
  marked: TextSelection | null,
  /** Px between two paragraphs; undefined: paragraphs are not blocks. */
  paragraphGap: number | undefined,
  lists: SurfaceLists,
  /** The family of the emoji font alone, when the document draws color emoji. */
  emojiFamily?: string,
): void {
  const document = root.ownerDocument;
  const children: Node[] = [];
  for (const segment of textSegments(draft.characters, drawnRuns(draft.characters, draft.runs))) {
    const letters = [...segment.text];
    const cuts = [0, letters.length];
    if (marked) cuts.push(...[marked.start, marked.end].map((at) => at - segment.start).filter((at) => at > 0 && at < letters.length));
    cuts.sort((a, b) => a - b);
    // The stretches that show as emoji, in points of `letters`: each stands in an element of its own, with the
    // emoji font alone, so no text face takes a sign that has one.
    const emojiAt = emojiFamily
      ? emojiRanges(segment.text).map(({ start, end }) => [[...segment.text.slice(0, start)].length, [...segment.text.slice(0, end)].length] as const)
      : [];
    const emit = (from: number, to: number, isEmoji: boolean) => {
      if (from === to) return;
      const text = letters.slice(from, to).join("");
      const isMarked = marked !== null && segment.start + from >= marked.start && segment.start + to <= marked.end;
      if (!segment.style && !isMarked && !isEmoji) {
        children.push(document.createTextNode(text));
        return;
      }
      const span = document.createElement("span");
      const part = segment.style ? styleOf(segment.style) : undefined;
      if (part) Object.assign(span.style, part.style);
      if (isEmoji && emojiFamily) {
        span.style.fontFamily = emojiFamily;
        span.style.fontSynthesis = "none";
      }
      if (isMarked) span.dataset.marked = "";
      if (part?.under) {
        const inner = document.createElement("span");
        Object.assign(inner.style, part.under);
        inner.append(document.createTextNode(text));
        span.append(inner);
      } else {
        span.append(document.createTextNode(text));
      }
      children.push(span);
    };
    for (let index = 0; index + 1 < cuts.length; index += 1) {
      const [from, to] = [cuts[index]!, cuts[index + 1]!];
      const edges = [from, ...emojiAt.flatMap(([start, end]) => [start, end].filter((at) => at > from && at < to)), to].sort((a, b) => a - b);
      for (let at = 0; at + 1 < edges.length; at += 1) {
        const [start, end] = [edges[at]!, edges[at + 1]!];
        emit(start, end, emojiAt.some(([rangeFrom, rangeTo]) => start >= rangeFrom && end <= rangeTo));
      }
    }
  }
  if (paragraphGap !== undefined) {
    root.replaceChildren(...paragraphsOf(document, children, blocksOf(draft, paragraphGap, lists)));
    return;
  }
  // The caret needs a line to stand on after a last line break, and in an empty field.
  if (draft.characters === "" || draft.characters.endsWith("\n")) children.push(endBreak(document));
  root.replaceChildren(...children);
}

function endBreak(document: Document): HTMLBRElement {
  const end = document.createElement("br");
  end.dataset.end = "";
  return end;
}

/** The written pieces as one block per paragraph, with its forced breaks. */
function paragraphsOf(document: Document, pieces: readonly Node[], blocks: readonly Block[]): HTMLDivElement[] {
  const paragraphs: HTMLDivElement[] = [];
  const open = () => {
    const paragraph = document.createElement("div");
    paragraph.dataset.paragraph = "";
    paragraph.dir = "auto";
    const block = blocks[paragraphs.length];
    if (block && block.gap > 0) paragraph.style.marginTop = `${block.gap}px`;
    if (block?.marker !== undefined) {
      // The marker is drawn by the style sheet: it is not a letter of the text.
      paragraph.dataset.marker = block.marker;
      paragraph.style.setProperty("--lh-item-indent", `${block.indent}px`);
    }
    paragraphs.push(paragraph);
    return paragraph;
  };
  let paragraph = open();
  for (const piece of pieces) {
    const element = piece instanceof HTMLElement ? piece : null;
    const text = piece.textContent ?? "";
    text.split("\n").forEach((line, index) => {
      if (index > 0) paragraph = open();
      line.split(LINE_BREAK).forEach((part, at) => {
        if (at > 0) {
          const broken = document.createElement("br");
          broken.dataset.break = "";
          paragraph.append(broken);
        }
        if (!part) return;
        if (!element) {
          paragraph.append(document.createTextNode(part));
          return;
        }
        // The same styles around this part of the piece.
        const copy = element.cloneNode(true) as HTMLElement;
        const onlyChild = copy.children.length === 1 && copy.childNodes.length === 1 ? copy.firstElementChild! : null;
        (onlyChild ?? copy).replaceChildren(document.createTextNode(part));
        paragraph.append(copy);
      });
    });
  }
  // An empty paragraph and a last forced break each need a line to stand on.
  for (const item of paragraphs) {
    if (!item.lastChild || forced(item.lastChild)) item.append(endBreak(document));
  }
  return paragraphs;
}

/** What an edit is, for undo: letters typed in a row are one step. */
export type EditKind = "type" | "other";

export interface RichTextSurfaceProps {
  id: string;
  label: string;
  draft: TextDraft;
  selection: TextSelection;
  styleOf: (style: TextRunStyle) => PartStyle;
  style: React.CSSProperties;
  elementRef: React.RefObject<HTMLDivElement | null>;
  /** Px between two paragraphs where paragraphs are blocks; Shift+Enter then breaks a line inside one. */
  paragraphGap?: number | undefined;
  lists: SurfaceLists;
  /** Enter or Backspace from a keyboard that sends no key; true: a list took it. */
  onListKey: (key: "enter" | "backspace", at: TextSelection) => boolean;
  /** Changes when `styleOf` gives other CSS for the same style, as when the zoom changes. */
  scale: number;
  /** The family of the emoji font alone, when the document draws color emoji. */
  emojiFamily?: string | undefined;
  /** Whether the field takes the focus when it appears; false: the focus is in the style bar and stays there. */
  takeFocus: boolean;
  /** The user selected something else. */
  onSelect: (selection: TextSelection) => void;
  /** Replaces the selection, or `range`, with `text`. */
  onReplace: (text: string, range: TextSelection, kind: EditKind) => void;
  /** The characters changed in the field itself (composition, dictation). */
  onWritten: (characters: string, selection: TextSelection) => void;
  onUndo: () => void;
  onRedo: () => void;
  onFormatCommand: (command: "bold" | "italic" | "underline") => void;
  onCompose: (composing: boolean) => void;
  onKeyDown: (event: React.KeyboardEvent<HTMLDivElement>) => void;
  onCopy: (event: React.ClipboardEvent<HTMLDivElement>) => void;
  onCut: (event: React.ClipboardEvent<HTMLDivElement>) => void;
  onPaste: (event: React.ClipboardEvent<HTMLDivElement>) => void;
}

/** The range a deletion takes: what the browser says, else the selection, else one character at the caret. */
function deletion(root: HTMLElement, event: InputEvent, characters: string, selection: TextSelection): TextSelection {
  const [target] = typeof event.getTargetRanges === "function" ? event.getTargetRanges() : [];
  if (target && root.contains(target.startContainer) && root.contains(target.endContainer)) {
    const start = positionOf(root, target.startContainer, target.startOffset, characters);
    const end = positionOf(root, target.endContainer, target.endOffset, characters);
    if (end > start) return { start, end };
  }
  if (selection.end > selection.start) return selection;
  const at = charToUtf16(characters, selection.start);
  const segmenter = new Intl.Segmenter(undefined, { granularity: "grapheme" });
  const clusters = [...segmenter.segment(characters)];
  const forward = event.inputType.endsWith("Forward");
  const cluster = forward ? clusters.find((item) => item.index >= at) : clusters.findLast((item) => item.index < at);
  if (!cluster) return selection;
  return {
    start: utf16ToChar(characters, cluster.index),
    end: utf16ToChar(characters, cluster.index + cluster.segment.length),
  };
}

export const RichTextSurface: React.FC<RichTextSurfaceProps> = (props) => {
  const { id, label, draft, selection, style, elementRef } = props;
  const composingRef = React.useRef(false);
  const [focused, setFocused] = React.useState(props.takeFocus);
  const [drawing, redraw] = React.useReducer((count: number) => count + 1, 0);
  const live = React.useRef(props);
  React.useLayoutEffect(() => {
    live.current = props;
  });
  /**
   * A press that brings the focus back is still down. The browser puts the caret into the letters under the pointer
   * only after the focus has moved, so they stay as they are until the release: letters written anew would lose it.
   */
  const pressedRef = React.useRef(false);
  /** The letters were to be written anew while the press was down. */
  const lateRef = React.useRef(false);

  // The field is written from the draft when the text or a style changed, never while an input method composes in it,
  // and never for a new selection alone: that would undo what the user has moved on to meanwhile.
  const marked = !focused && selection.end > selection.start ? selection : null;
  const markedKey = marked ? `${marked.start}-${marked.end}` : "";
  React.useLayoutEffect(() => {
    const root = elementRef.current;
    if (!root || composingRef.current) return;
    if (pressedRef.current) {
      for (const part of root.querySelectorAll<HTMLElement>("[data-marked]")) delete part.dataset.marked;
      lateRef.current = true;
      return;
    }
    const { selection: now, styleOf, paragraphGap, lists } = live.current;
    writeDraft(root, draft, styleOf, markedKey ? now : null, paragraphGap, lists, props.emojiFamily);
    if (root.ownerDocument.activeElement === root) writeSelection(root, draft.characters, now);
  }, [draft, markedKey, props.scale, props.paragraphGap, props.lists.gap, props.lists.hanging, drawing, elementRef]);

  // The first time the field has the focus, with the selection the editor had before.
  React.useLayoutEffect(() => {
    const root = elementRef.current;
    if (!root || !live.current.takeFocus) return;
    root.focus();
    writeSelection(root, live.current.draft.characters, live.current.selection);
  }, [elementRef]);

  /** Tells the owner what is selected now. */
  const selected = React.useCallback(() => {
    const root = elementRef.current;
    if (!root || composingRef.current || root.ownerDocument.activeElement !== root) return;
    const next = readSelection(root, live.current.draft.characters);
    const now = live.current.selection;
    if (next && (next.start !== now.start || next.end !== now.end)) live.current.onSelect(next);
  }, [elementRef]);

  React.useEffect(() => {
    const root = elementRef.current;
    if (!root) return;
    const document = root.ownerDocument;
    const released = () => {
      if (!pressedRef.current) return;
      selected();
      pressedRef.current = false;
      if (lateRef.current) redraw();
      lateRef.current = false;
    };
    const beforeInput = (event: InputEvent) => {
      // What an input method composes is read when it ends.
      if (event.isComposing || event.inputType === "insertCompositionText" || event.inputType === "insertFromComposition") return;
      event.preventDefault();
      released();
      const { draft: current, onReplace } = live.current;
      const at = readSelection(root, current.characters) ?? live.current.selection;
      const type = event.inputType;
      if (type === "historyUndo") live.current.onUndo();
      else if (type === "historyRedo") live.current.onRedo();
      else if (type === "formatBold") live.current.onFormatCommand("bold");
      else if (type === "formatItalic") live.current.onFormatCommand("italic");
      else if (type === "formatUnderline") live.current.onFormatCommand("underline");
      else if (type === "deleteContentBackward" && live.current.onListKey("backspace", at)) return;
      else if (type === "insertParagraph" && live.current.onListKey("enter", at)) return;
      else if (type.startsWith("delete")) onReplace("", deletion(root, event, current.characters, at), "other");
      else if (type === "insertLineBreak" && live.current.paragraphGap !== undefined) onReplace(LINE_BREAK, at, "other");
      else if (type === "insertParagraph" || type === "insertLineBreak") onReplace("\n", at, "other");
      else if (type.startsWith("insert")) {
        const text = (event.data ?? event.dataTransfer?.getData("text/plain") ?? "").replace(/\r\n?/g, "\n");
        if (text) onReplace(text, at, type === "insertText" && text.length === 1 && text !== " " ? "type" : "other");
      }
    };
    // Not every move of the caret brings `selectionchange` (Chromium keeps some back), so the release of a key or of
    // the pointer reads the selection as well.
    document.addEventListener("selectionchange", selected);
    // The release may be anywhere, also outside the window: the next move without a button tells of it then.
    const moved = (event: MouseEvent) => {
      if (event.buttons === 0) released();
    };
    document.addEventListener("mouseup", released);
    document.addEventListener("mousemove", moved);
    root.addEventListener("beforeinput", beforeInput);
    return () => {
      document.removeEventListener("selectionchange", selected);
      document.removeEventListener("mouseup", released);
      document.removeEventListener("mousemove", moved);
      root.removeEventListener("beforeinput", beforeInput);
    };
  }, [elementRef, selected]);

  /** Takes what was written in the field past the draft. */
  const read = () => {
    const root = elementRef.current;
    if (!root) return;
    const characters = writtenText(root);
    if (characters === live.current.draft.characters) redraw();
    else live.current.onWritten(characters, readSelection(root, characters) ?? live.current.selection);
  };

  return (
    <div
      ref={elementRef}
      id={id}
      className="lh-canvas-inline-textarea lh-canvas-inline-rich"
      role="textbox"
      aria-multiline="true"
      aria-label={label}
      aria-keyshortcuts="Control+Enter Escape"
      contentEditable
      suppressContentEditableWarning
      tabIndex={0}
      spellCheck={false}
      dir="auto"
      style={style}
      onMouseDown={() => {
        pressedRef.current = elementRef.current?.ownerDocument.activeElement !== elementRef.current;
      }}
      onFocus={() => {
        setFocused(true);
        const root = elementRef.current;
        // Back from the style bar by keyboard: the selection is where it was left. A press says where it is now.
        if (root && !focused && !pressedRef.current) writeSelection(root, draft.characters, selection);
      }}
      onBlur={() => setFocused(false)}
      onInput={(event) => {
        if (!composingRef.current && !(event.nativeEvent as InputEvent).isComposing) read();
      }}
      onCompositionStart={() => {
        composingRef.current = true;
        live.current.onCompose(true);
      }}
      onCompositionEnd={() => {
        composingRef.current = false;
        read();
        live.current.onCompose(false);
      }}
      onDragStart={(event) => event.preventDefault()}
      onCopy={props.onCopy}
      onCut={props.onCut}
      onPaste={props.onPaste}
      onKeyDown={(event) => {
        // Shift+Enter breaks a line inside a paragraph. WebKit calls that edit a new paragraph, so the key decides.
        const root = elementRef.current;
        const breaks = event.key === "Enter" && event.shiftKey && !event.ctrlKey && !event.metaKey && !event.altKey;
        if (!root || !breaks || props.paragraphGap === undefined || event.nativeEvent.isComposing || event.keyCode === 229) return props.onKeyDown(event);
        event.preventDefault();
        event.stopPropagation();
        props.onReplace(LINE_BREAK, readSelection(root, draft.characters) ?? selection, "other");
      }}
      onKeyUp={(event) => {
        event.stopPropagation();
        selected();
      }}
      onPointerUp={selected}
    />
  );
};
