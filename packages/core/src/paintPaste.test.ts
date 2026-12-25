// V5-F04: layers that hold the new paint fields keep them through copy and paste.
import { describe, expect, it } from "vitest";
import { parseClipboardPayload, planClipboardPaste, serializeClipboard, serializeClipboardPayload } from "./clipboard";
import { createOwnerActor, DocumentStore, FORMAT_VERSION, parseId, type Document, type Node } from "./index";

const node = (id: string, kind: Node["kind"], over: Partial<Node> = {}): Node =>
  ({
    id: parseId(id), kind, name: id, parent_id: null, children: [], visible: true, locked: false, geometry: { x: 0, y: 0, width: 50, height: 50, rotation: 0 },
    layout: { kind: "none" }, size_mode: ["fixed", "fixed"], min: [0, 0], max: [1000, 1000], paint: { kind: "none" }, asset_ref: null, component_ref: null, overrides: {}, semantic_role: null,
    ...over,
  }) as Node;

describe("copy and paste of painted layers", () => {
  it("keeps a frame that does not clip, chosen sides and painted letters", () => {
    const stroke = { id: "s", visible: true, thickness: 2, align: "outer" as const, cap: "butt" as const, join: "miter" as const, dash: [], color: { r: 0, g: 0, b: 0, a: 255 }, sides: ["top" as const] };
    const fill = { id: "f", visible: true, opacity: 1, blend: "normal", paint: { kind: "solid" as const, color: { r: 9, g: 9, b: 9, a: 255 } } };
    const frame = node("frame", "frame", { clip_content: false, children: [parseId("words")], surface: { strokes: [stroke] } });
    const words = node("words", "text", { parent_id: parseId("frame"), text: { characters: "A", font_size: 16, font_id: "noto-sans-latin-400" }, surface: { on_content: true, fills: [fill] } });
    const document: Document = {
      manifest: {
        format_version: FORMAT_VERSION, document_id: parseId("d"), project_id: parseId("p"), title: "t", created_at: "2026-12-25T00:00:00Z", updated_at: "2026-12-25T00:00:00Z",
        pages: [{ id: parseId("page"), name: "Page", nodes: [frame, words], ordered_root_ids: [frame.id] }], active_branch: null, revision: 1,
      },
      tokens: [], components: [],
    };
    const text = serializeClipboardPayload(serializeClipboard(document, "page", ["frame"]));
    const parsed = parseClipboardPayload(text);
    if (!parsed.ok) throw new Error("the copy does not parse");
    let next = 0;
    const planned = planClipboardPaste({ document, pageId: "page", payload: parsed.payload, idFactory: () => parseId(`copy-${(next += 1)}`) });
    if (!planned.ok) throw new Error(planned.message);
    const store = new DocumentStore({ document, defaultActor: createOwnerActor("o") });
    expect(store.applyBatch({ expected_revision: 1, operations: planned.operations, actor: createOwnerActor("o") })).toMatchObject({ ok: true });
    const copies = store.getDocument().manifest.pages[0]!.nodes.filter((item) => item.id.value.startsWith("copy-"));
    expect(copies.find((item) => item.kind === "frame")).toMatchObject({ clip_content: false, surface: { strokes: [{ sides: ["top"] }] } });
    expect(copies.find((item) => item.kind === "text")?.surface).toEqual({ on_content: true, fills: [fill] });
  });

  it("keeps shadows, blurs and blend modes of a group and of what is in it", () => {
    const shadow = { id: "d", visible: true, kind: "outer" as const, blur: 4, spread: 0, offset_x: 0, offset_y: 2, color: { r: 0, g: 0, b: 0, a: 90 } };
    const boxSurface = { shadows: [{ ...shadow, behind: true as const }], blur: { kind: "layer" as const, radius: 2 }, more_blur: [{ kind: "background" as const, radius: 6 }] };
    const textSurface = { on_content: true as const, shadows: [shadow], blend: { mode: "difference", isolated: false } };
    const group = node("group", "group", { children: [parseId("box"), parseId("words")], surface: { blend: { mode: "hue", isolated: true } } });
    const box = node("box", "rect", { parent_id: parseId("group"), surface: boxSurface });
    const words = node("words", "text", { parent_id: parseId("group"), text: { characters: "A", font_size: 16, font_id: "noto-sans-latin-400" }, surface: textSurface });
    const document: Document = {
      manifest: {
        format_version: FORMAT_VERSION, document_id: parseId("d"), project_id: parseId("p"), title: "t", created_at: "2026-12-25T00:00:00Z", updated_at: "2026-12-25T00:00:00Z",
        pages: [{ id: parseId("page"), name: "Page", nodes: [group, box, words], ordered_root_ids: [group.id] }], active_branch: null, revision: 1,
      },
      tokens: [], components: [],
    };
    const parsed = parseClipboardPayload(serializeClipboardPayload(serializeClipboard(document, "page", ["group"])));
    if (!parsed.ok) throw new Error("the copy does not parse");
    let next = 0;
    const planned = planClipboardPaste({ document, pageId: "page", payload: parsed.payload, idFactory: () => parseId(`copy-${(next += 1)}`) });
    if (!planned.ok) throw new Error(planned.message);
    const store = new DocumentStore({ document, defaultActor: createOwnerActor("o") });
    expect(store.applyBatch({ expected_revision: 1, operations: planned.operations, actor: createOwnerActor("o") })).toMatchObject({ ok: true });
    const copies = store.getDocument().manifest.pages[0]!.nodes.filter((item) => item.id.value.startsWith("copy-"));
    expect(copies.map((item) => item.surface)).toEqual([group.surface, boxSurface, textSurface]);
  });
});
