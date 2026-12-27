// V5-F10 (0.3.5): what a slot with an id says, and which slot a layer is in, through saving, undo and a library.
import { readFileSync } from "node:fs";
import { describe, expect, it } from "vitest";
import {
  DocumentStore, createOwnerActor, packArchive, parseDocumentJson, parseId, resolveInstanceSlots, unpackArchiveBytes,
  type Document, type Node, type Operation,
} from "./index";

const cases = JSON.parse(readFileSync(new URL("./__fixtures__/slot-cases.json", import.meta.url), "utf8")) as { document: unknown };

function start() {
  const parsed = parseDocumentJson(JSON.stringify(cases.document));
  if (!parsed.ok) throw parsed.error;
  return new DocumentStore({ document: parsed.value, defaultActor: createOwnerActor("owner-1") });
}

const apply = (store: DocumentStore, ...operations: Operation[]) => {
  const applied = store.applyBatch({ expected_revision: store.getRevision(), operations });
  expect(applied.ok ? "" : applied.error.message).toBe("");
};
const layer = (document: Document, id: string) => document.manifest.pages[0]!.nodes.find((node) => node.id.value === id)!;
const slotsOf = (document: Document) => document.components.find((item) => item.id.value === "card")!.slots;
const held = (document: Document, id: string) =>
  resolveInstanceSlots(document, layer(document, id)).slots.map((slot) => [slot.name, slot.fill_node_ids.map((item) => item.value)]);

describe("slots travel with the file", () => {
  it("is written and read back as it is, in a project file too", async () => {
    const document = start().getDocument() as Document;
    const packed = await packArchive({ document, assets: {}, manifest: { assets: {} } });
    expect(packed.errors).toEqual([]);
    expect(packed.archive?.manifest.required_features).toContain("components.slots.2");
    const opened = await unpackArchiveBytes(packed.bytes!);
    expect(opened.errors).toEqual([]);
    const read = opened.archive!.document as Document;
    expect(slotsOf(read)).toEqual(slotsOf(document));
    expect(held(read, "mine")).toEqual([["Header", ["title"]], ["Actions", ["buy", "save"]]]);
  });

  it("comes back with undo, the slot of each layer and the content of a removed slot", () => {
    const store = start();
    const before = JSON.stringify(store.getDocument());
    const [header] = slotsOf(store.getDocument() as Document)!;
    apply(store, { kind: "UpdateComponent", id: parseId("card"), patch: { slots: [header!] }, confirm: true });
    expect(store.getDocument().manifest.pages[0]!.nodes.some((node) => node.id.value === "buy")).toBe(false);
    expect(store.undo().ok).toBe(true);
    const restored = JSON.parse(JSON.stringify(store.getDocument())) as Document;
    restored.manifest.revision = (JSON.parse(before) as Document).manifest.revision;
    restored.manifest.updated_at = (JSON.parse(before) as Document).manifest.updated_at;
    expect(restored).toEqual(JSON.parse(before));
  });

  it("leaves what a person put in alone while a pinned release is drawn", () => {
    const store = start();
    apply(store, { kind: "PublishLibraryRelease", version: "1.0.0" });
    apply(store, { kind: "PinLibraryRelease", version: "1.0.0" });
    const [header] = slotsOf(store.getDocument() as Document)!;
    apply(store, { kind: "UpdateComponent", id: parseId("card"), patch: { slots: [header!] } });
    const after = store.getDocument() as Document;
    expect(held(after, "mine")).toEqual([["Header", ["title"]], ["Actions", ["buy", "save"]]]);
    expect((layer(after, "buy") as Node).slot).toBe("actions");
  });

  it("keeps content hidden that a variable hid, or a hidden frame, when it is left beside the instance", () => {
    for (const hide of ["variable", "frame"] as const) {
      const store = start();
      if (hide === "variable") {
        apply(
          store,
          { kind: "CreateToken", token: { id: parseId("off"), name: "Off", kind: { kind: "boolean" }, value: false, alias: null } },
          { kind: "BindToken", node_id: parseId("mine"), property: "visible", token_id: parseId("off") },
        );
      } else {
        apply(store, { kind: "UpdateComponent", id: parseId("card"), patch: { node_patches: [{ id: parseId("card-actions"), patch: { visible: false } }] } });
      }
      const [header] = slotsOf(store.getDocument() as Document)!;
      apply(store, { kind: "UpdateComponent", id: parseId("card"), patch: { slots: [header!] }, confirm: true, keep_content: true });
      const buy = layer(store.getDocument() as Document, "buy");
      if (hide === "variable") expect(buy.token_bindings?.visible?.value).toBe("off");
      else expect(buy.visible).toBe(false);
    }
  });
});
