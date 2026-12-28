import { describe, expect, it } from "vitest";
import { documentHasEmojiText, DocumentStore, FORMAT_VERSION, operationsWithCjkSwitch, operationsWithEmojiSwitch, parseId, PINNED_FONT_ID, type Document, type Node, type Operation } from "./index";

const text = (id: string, characters: string): Node => ({
  id: parseId(id), kind: "text", name: id, parent_id: null, children: [], visible: true, locked: false,
  geometry: { x: 0, y: 0, width: 100, height: 20, rotation: 0 }, layout: { kind: "none" }, size_mode: ["fixed", "fixed"],
  min: [0, 0], max: [1000, 1000], paint: { kind: "none" }, asset_ref: null, component_ref: null, overrides: {}, semantic_role: null,
  text: { characters, font_size: 16, font_id: PINNED_FONT_ID },
});
const create = (node: Node): Operation => ({ kind: "CreateNode", node, page_id: parseId("page-1") });
function document(...nodes: Node[]): Document {
  const store = new DocumentStore({
    document: {
      manifest: {
        format_version: FORMAT_VERSION, document_id: parseId("doc-1"), project_id: parseId("proj-1"), title: "Test",
        created_at: "2026-12-26T00:00:00Z", updated_at: "2026-12-26T00:00:00Z",
        pages: [{ id: parseId("page-1"), name: "Home", nodes: [], ordered_root_ids: [] }], active_branch: null, revision: 1,
      },
      tokens: [], components: [],
    },
  });
  const applied = store.applyBatch({ expected_revision: 1, operations: nodes.map(create) });
  if (!applied.ok) throw new Error(applied.error.message);
  return store.getDocument();
}
const retype = (characters: string): Operation => ({ kind: "UpdateNode", id: parseId("a"), patch: { text: { characters, font_size: 16, font_id: PINNED_FONT_ID } } });
const added = (before: Document, operations: Operation[]) => operationsWithEmojiSwitch(before, operations).slice(operations.length);

describe("the emoji switch of the editor (V5-E03)", () => {
  const plain = () => document(text("a", "Hello"));
  const on = { kind: "SetFallbackFonts", emoji: true };

  it("comes with the first emoji typed or pasted", () => {
    expect(added(plain(), [retype("Hello 🎉")])).toEqual([on]);
    expect(added(plain(), [create(text("b", "👍🏽"))])).toEqual([on]);
  });

  it("does not come for plain text, a sign that is text, or an emoji outside the text", () => {
    expect(added(plain(), [retype("Hi © ❤")])).toEqual([]);
    expect(added(plain(), [{ kind: "UpdateNode", id: parseId("a"), patch: { name: "Party 🎉" } }])).toEqual([]);
  });

  it("leaves a document that already holds emoji without the switch", () => {
    const old = document(text("a", "Old 🎉"));
    expect(documentHasEmojiText(old)).toBe(true);
    expect(added(old, [retype("Old 🎉🎈")])).toEqual([]);
  });

  it("counts a text variable's value in the light and the dark mode", () => {
    for (const mode of ["light", "dark"]) {
      const old = { ...plain(), tokens: [{ id: parseId("t"), name: "status", kind: { kind: "text" }, value: "Ready", modes: { [mode]: "✅ Ready" } }] } as never as Document;
      expect(documentHasEmojiText(old), mode).toBe(true);
      expect(added(old, [retype("Hello 🎉")]), mode).toEqual([]);
    }
  });

  it("counts what a component shows through a variant or a property", () => {
    const label = { ...text("label", "Hello"), parent_id: parseId("root") };
    const root: Node = { ...text("root", ""), kind: "frame", text: undefined, children: [parseId("label")] };
    const component = (extra: object) => ({ id: parseId("c"), name: "Chip", root_node_id: parseId("root"), nodes: [root, label], overrides_whitelist: ["label.text.characters"], variant_axes: [{ name: "state", values: ["off", "done"] }], variants: [], ...extra });
    const variant = component({ variants: [{ combination: { state: "done" }, properties: { "label.text.characters": "✅ Done" } }] });
    const property = component({ properties: [{ name: "title", type: "text", default: "🎉 Party", target: "label.text.characters" }] });
    for (const made of [variant, property]) {
      const create: Operation = { kind: "CreateComponent", component: made as never };
      expect(added(plain(), [create])).toEqual([on]);
      expect(documentHasEmojiText({ ...plain(), components: [made] } as never)).toBe(true);
    }
    // The names of variants are not text on the canvas.
    expect(documentHasEmojiText({ ...plain(), components: [component({ variant_axes: [{ name: "✅", values: ["off"] }] })] } as never)).toBe(false);
  });

  it("gives back a refused edit as it is", () => {
    const missing: Operation = { kind: "UpdateNode", id: parseId("nothing"), patch: { text: { characters: "🎉", font_size: 16, font_id: PINNED_FONT_ID } } };
    expect(added(plain(), [missing])).toEqual([]);
  });
});

describe("the Japanese and Korean switch of the editor (V5-E03, 0.3.10)", () => {
  const plain = () => document(text("a", "Hello"));
  const cjk = (before: Document, operations: Operation[], languages: string[] = ["pl-PL", "en"]) => operationsWithCjkSwitch(before, operations, languages).slice(operations.length);

  it("comes with the first letters typed or pasted, in the language they are written in", () => {
    expect(cjk(plain(), [retype("こんにちは")])).toEqual([{ kind: "SetFallbackFonts", cjk: "ja" }]);
    expect(cjk(plain(), [create(text("b", "한글"))])).toEqual([{ kind: "SetFallbackFonts", cjk: "ko" }]);
  });

  it("takes the browser's language for Han letters alone, and leaves the question open without one", () => {
    expect(cjk(plain(), [retype("漢字")], ["en", "ko-KR", "ja"])).toEqual([{ kind: "SetFallbackFonts", cjk: "ko" }]);
    expect(cjk(plain(), [retype("中文")], ["zh-CN", "en"])).toEqual([{ kind: "SetFallbackFonts", cjk: "zh-Hans" }]);
    // Letters of the other Chinese say more than the browser.
    expect(cjk(plain(), [retype("漢字")], ["zh-CN", "en"])).toEqual([{ kind: "SetFallbackFonts", cjk: "zh-Hant" }]);
    expect(cjk(plain(), [retype("漢字")])).toEqual([]);
  });

  it("does not come for other letters, a sign, a document that shows such letters already, or one with the switch", () => {
    expect(cjk(plain(), [retype("Zażółć ① 🎉")], ["ja"])).toEqual([]);
    expect(cjk(document(text("a", "Hello"), text("b", "かな")), [retype("かな")])).toEqual([]);
    const on = { ...plain(), script_fonts: { cjk: "ko" as const } };
    expect(cjk(on, [retype("かな")])).toEqual([]);
  });
});
