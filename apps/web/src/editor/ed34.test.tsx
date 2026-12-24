// ED34 — IME composition as one operation, grapheme-aware Backspace, cancellation safety.
import * as React from "react";
import { describe, expect, it, vi } from "vitest";
import { fireEvent, render, screen } from "@testing-library/react";
import {
  DocumentStore,
  FORMAT_VERSION,
  createOwnerActor,
  parseId,
  type Document,
  type Node,
} from "@layouthero/core";
import { InlineTextEditor } from "../canvas/InlineTextEditor.tsx";
import { InspectorPanel } from "../canvas/InspectorPanel.tsx";
import { deleteGraphemeAfter, deleteGraphemeBefore, segmentGraphemes } from "./grapheme.ts";

const JAPANESE = "こんにちは";
const POLISH = "Zażółć gęślą jaźń";
const FAMILY = "👨‍👩‍👧‍👦";

describe("ED34 grapheme-aware deletion helper", () => {
  it("segments Japanese, Polish diacritics, combining marks and emoji clusters (Segmenter and fallback)", () => {
    expect(segmentGraphemes("日本")).toEqual([
      { segment: "日", index: 0 },
      { segment: "本", index: 1 },
    ]);
    expect(segmentGraphemes("ąż").map((s) => s.segment)).toEqual(["ą", "ż"]);
    expect(segmentGraphemes("e\u0301").map((s) => s.segment)).toEqual(["e\u0301"]);
    expect(segmentGraphemes(FAMILY).map((s) => s.segment)).toEqual([FAMILY]);
    expect(segmentGraphemes(FAMILY, true).map((s) => s.segment)).toEqual([FAMILY]);
    expect(segmentGraphemes("🇵🇱🇯🇵", true).map((s) => s.segment)).toEqual(["🇵🇱", "🇯🇵"]);
    expect(segmentGraphemes("👍🏽", true).map((s) => s.segment)).toEqual(["👍🏽"]);
    expect(segmentGraphemes("1️⃣", true).map((s) => s.segment)).toEqual(["1️⃣"]);
  });

  it("Backspace deletes one whole grapheme and Delete removes the next whole grapheme", () => {
    const text = `${JAPANESE} ${POLISH} ${FAMILY}`;
    // Backspace at end removes the whole ZWJ family, not only its last code point.
    const afterFamily = deleteGraphemeBefore(text, text.length, text.length);
    expect(afterFamily.value).toBe(`${JAPANESE} ${POLISH} `);
    expect(afterFamily.selectionStart).toBe(`${JAPANESE} ${POLISH} `.length);
    expect(afterFamily.changed).toBe(true);
    // Backspace on Polish diacritic removes the single grapheme letter.
    const polish = `${POLISH}`;
    expect(deleteGraphemeBefore(polish, polish.length, polish.length).value).toBe("Zażółć gęślą jaź");
    // Backspace on Japanese removes one character.
    expect(deleteGraphemeBefore(JAPANESE, JAPANESE.length, JAPANESE.length).value).toBe("こんにち");
    // Delete at start removes the first Japanese character completely.
    const forward = deleteGraphemeAfter(`${JAPANESE}${FAMILY}`, 0, 0);
    expect(forward.value).toBe(`んにちは${FAMILY}`);
    // Delete before family removes the whole cluster.
    const familyStart = `${POLISH}${FAMILY}`.length - FAMILY.length;
    expect(deleteGraphemeAfter(`${POLISH}${FAMILY}`, familyStart, familyStart).value).toBe(POLISH);
    // Selection delete removes the range.
    expect(deleteGraphemeBefore(`ab${FAMILY}cd`, 2, 2 + FAMILY.length).value).toBe("abcd");
    // Caret at start/end with nothing to delete does not change the value.
    expect(deleteGraphemeBefore("abc", 0, 0)).toMatchObject({ value: "abc", changed: false });
    expect(deleteGraphemeAfter("abc", 3, 3)).toMatchObject({ value: "abc", changed: false });
    // Fallback gives the same family deletion result.
    expect(deleteGraphemeBefore(`${POLISH}${FAMILY}`, `${POLISH}${FAMILY}`.length, `${POLISH}${FAMILY}`.length, true).value).toBe(POLISH);
  });
});

describe("ED34 inline text editor IME and grapheme editing", () => {
  function renderInline(initialText = "") {
    const onCommit = vi.fn();
    const onCancel = vi.fn();
    const onLeave = vi.fn();
    render(
      <InlineTextEditor
        nodeId="text-1"
        nodeName="Tekst 1"
        pageId="page-1"
        initialText={initialText}
        fontSize={16}
        rect={{ x: 10, y: 10, width: 200, height: 60 }}
        camera={{ x: 0, y: 0, zoom: 1 }}
        onCommit={onCommit}
        onLeave={onLeave}
        onPause={() => undefined}
        onCancel={onCancel}
      />,
    );
    return { textarea: screen.getByLabelText("Edytuj tekst: Tekst 1") as HTMLTextAreaElement, onCommit, onCancel, onLeave };
  }

  it("P0-B-01: losing the focus in the middle of a composition waits for its last characters", () => {
    const { textarea, onCommit, onCancel, onLeave } = renderInline("Start");
    fireEvent.compositionStart(textarea);
    fireEvent.change(textarea, { target: { value: "Startにほ" } });
    textarea.blur();
    expect(onLeave).not.toHaveBeenCalled();
    fireEvent.compositionEnd(textarea, { target: { value: "Start日本" } });
    expect(onLeave.mock.calls).toEqual([["Start日本"]]);
    expect(onCommit).not.toHaveBeenCalled();
    expect(onCancel).not.toHaveBeenCalled();
  });

  it("treats Japanese, Polish and family emoji composition as local drafts until one explicit commit, with grapheme Backspace", () => {
    const { textarea, onCommit, onCancel } = renderInline();
    fireEvent.compositionStart(textarea);
    fireEvent.change(textarea, { target: { value: "にほ" } });
    fireEvent.compositionUpdate(textarea, { data: "にほん" });
    fireEvent.keyDown(textarea, { key: "Enter", ctrlKey: true, isComposing: true });
    expect(onCommit).not.toHaveBeenCalled();
    fireEvent.change(textarea, { target: { value: "にほん" } });
    fireEvent.compositionEnd(textarea, { target: { value: JAPANESE } });
    expect(textarea.value).toBe(JAPANESE);
    expect(onCommit).not.toHaveBeenCalled();

    fireEvent.change(textarea, { target: { value: `${JAPANESE} ${POLISH} ${FAMILY}` } });
    textarea.focus();
    textarea.setSelectionRange(textarea.value.length, textarea.value.length);
    fireEvent.keyDown(textarea, { key: "Backspace" });
    expect(textarea.value).toBe(`${JAPANESE} ${POLISH} `);
    expect(onCommit).not.toHaveBeenCalled();

    textarea.setSelectionRange(0, 0);
    fireEvent.keyDown(textarea, { key: "Delete" });
    expect(textarea.value).toBe(`んにちは ${POLISH} `);

    fireEvent.keyDown(textarea, { key: "Enter", ctrlKey: true });
    expect(onCommit).toHaveBeenCalledTimes(1);
    expect(onCommit).toHaveBeenCalledWith(`んにちは ${POLISH} `);
    expect(onCancel).not.toHaveBeenCalled();
  });

  it("negative: cancelling composition never commits or cancels, and Backspace during composition is left to the IME", () => {
    const { textarea, onCommit, onCancel } = renderInline("Start");
    fireEvent.compositionStart(textarea);
    fireEvent.change(textarea, { target: { value: "Startにほ" } });
    textarea.focus();
    textarea.setSelectionRange(textarea.value.length, textarea.value.length);
    const before = textarea.value;
    fireEvent.keyDown(textarea, { key: "Backspace", isComposing: true });
    expect(textarea.value).toBe(before);
    fireEvent.keyDown(textarea, { key: "Escape" });
    expect(onCancel).not.toHaveBeenCalled();
    expect(onCommit).not.toHaveBeenCalled();
    // IME cancels: composition ends back at the pre-composition value.
    fireEvent.compositionEnd(textarea, { target: { value: "Start" } });
    expect(textarea.value).toBe("Start");
    expect(onCommit).not.toHaveBeenCalled();
    expect(onCancel).not.toHaveBeenCalled();
    // Escape after composition has ended cancels the editor without committing.
    fireEvent.keyDown(textarea, { key: "Escape" });
    expect(onCancel).toHaveBeenCalledTimes(1);
    expect(onCommit).not.toHaveBeenCalled();
  });
});

describe("ED34 InspectorPanel IME and grapheme editing", () => {
  function makeDoc(): { document: Document; pageId: string; textId: string } {
    const iso = "2026-12-19T12:00:00.000Z";
    const text: Node = {
      id: parseId("text-1"),
      kind: "text",
      name: `Nazwa ${FAMILY}`,
      parent_id: null,
      children: [],
      visible: true,
      locked: false,
      geometry: { x: 10, y: 10, width: 240, height: 80, rotation: 0 },
      layout: { kind: "none" },
      size_mode: ["fixed", "fixed"],
      min: [0, 0],
      max: [10000, 10000],
      paint: { kind: "none" },
      text: { characters: `${JAPANESE} ${POLISH}`, font_size: 16, font_id: "inter-regular-4.0" },
      asset_ref: null,
      component_ref: null,
      overrides: {},
      semantic_role: null,
    };
    const document: Document = {
      manifest: {
        format_version: FORMAT_VERSION,
        document_id: parseId("doc-ed34"),
        project_id: parseId("proj-ed34"),
        title: "ED34",
        created_at: iso,
        updated_at: iso,
        pages: [{ id: parseId("page-1"), name: "Page 1", nodes: [text], ordered_root_ids: [text.id] }],
        active_branch: null,
        revision: 1,
      },
      tokens: [],
      components: [],
    };
    return { document, pageId: "page-1", textId: "text-1" };
  }

  function renderInspector() {
    const { document, pageId, textId } = makeDoc();
    const store = new DocumentStore({ document, defaultActor: createOwnerActor("owner-1") });
    const commands = vi.fn((batch: Parameters<DocumentStore["applyBatch"]>[0]) => store.applyBatch(batch));
    function Harness() {
      const [doc, setDoc] = React.useState(() => store.getDocument());
      return (
        <InspectorPanel
          document={doc}
          pageId={pageId}
          selection={[textId]}
          onCommand={(batch) => {
            const result = commands(batch);
            if (result.ok) setDoc(store.getDocument());
            return result;
          }}
          onSelectionChange={() => {}}
        />
      );
    }
    render(<Harness />);
    return {
      store,
      commands,
      nameInput: screen.getByLabelText("Nazwa") as HTMLInputElement,
      textarea: screen.getByLabelText("Treść tekstu") as HTMLTextAreaElement,
    };
  }

  it("uses grapheme Backspace in the name and text fields and commits a composed text as a single operation", () => {
    const { store, commands, nameInput, textarea } = renderInspector();
    // Name Backspace removes the whole family emoji and commits once.
    nameInput.focus();
    nameInput.setSelectionRange(nameInput.value.length, nameInput.value.length);
    fireEvent.keyDown(nameInput, { key: "Backspace" });
    expect(nameInput.value).toBe("Nazwa ");
    expect(commands).toHaveBeenCalledTimes(1);
    expect(store.getDocument().manifest.pages[0]!.nodes[0]!.name).toBe("Nazwa ");
    store.undo({ expected_revision: 2 });
    // The panel still reflects the pre-undo document prop until a new command; verify commit count only.
    commands.mockClear();

    // Compose Japanese + Polish + family emoji locally in the focused field, then Backspace whole family.
    textarea.focus();
    fireEvent.compositionStart(textarea);
    fireEvent.change(textarea, { target: { value: "にほ" } });
    fireEvent.keyDown(textarea, { key: "Enter", isComposing: true });
    expect(commands).not.toHaveBeenCalled();
    fireEvent.compositionEnd(textarea, { target: { value: `${JAPANESE} ${POLISH} ${FAMILY}` } });
    expect(textarea.value).toBe(`${JAPANESE} ${POLISH} ${FAMILY}`);
    expect(commands).not.toHaveBeenCalled();
    textarea.focus();
    textarea.setSelectionRange(textarea.value.length, textarea.value.length);
    fireEvent.keyDown(textarea, { key: "Backspace" });
    expect(textarea.value).toBe(`${JAPANESE} ${POLISH} `);
    expect(commands).not.toHaveBeenCalled();
    fireEvent.keyDown(textarea, { key: "Enter" });
    expect(commands).toHaveBeenCalledTimes(1);
    const op = commands.mock.calls[0]![0].operations[0] as { patch: { text: { characters: string } } };
    expect(op.patch.text.characters).toBe(`${JAPANESE} ${POLISH} `);
  });

  it("negative: cancelling composition leaves the document revision and saves untouched", () => {
    const { store, commands, textarea } = renderInspector();
    const before = JSON.stringify(store.getDocument());
    textarea.focus();
    fireEvent.compositionStart(textarea);
    fireEvent.change(textarea, { target: { value: "にほん" } });
    fireEvent.keyDown(textarea, { key: "Escape", isComposing: true });
    expect(commands).not.toHaveBeenCalled();
    fireEvent.compositionEnd(textarea, { target: { value: `${JAPANESE} ${POLISH}` } });
    expect(textarea.value).toBe(`${JAPANESE} ${POLISH}`);
    expect(commands).not.toHaveBeenCalled();
    // Blur after cancelled composition must not commit an unchanged value.
    fireEvent.blur(textarea);
    expect(commands).not.toHaveBeenCalled();
    expect(store.getRevision()).toBe(1);
    expect(JSON.stringify(store.getDocument())).toBe(before);
  });
});
