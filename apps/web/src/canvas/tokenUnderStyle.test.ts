import { expect, it } from "vitest";
import { DocumentStore, parseId, type Document, type Node, type Operation } from "@layouthero/core";
import { documentOf, layer } from "../test/realDoc.ts";
import { deleteTokens, tokenUses } from "./allTokens.ts";
import { shownDocument } from "./boundValues.ts";
import { withHandDetach } from "./handDetach.ts";
import { deleteTokenCommand, storedTokenUsage, tokenUseCount } from "./tokenCommand.ts";
import { layersUsing } from "./variableEdits.ts";

// A layer that takes a token and has a saved style over it: the panels get a document in which the style has
// taken the token off the layer, while the project still holds it there.

const RED = { r: 200, g: 0, b: 0, a: 255 };
const BLUE = { r: 1, g: 2, b: 3, a: 255 };
const shadow = (id: string, blur: number) => ({ id, visible: true, kind: "outer", offset_x: 0, offset_y: 2, blur, spread: 0, color: BLUE });

function apply(document: Document, operations: readonly unknown[]): Document {
  const store = new DocumentStore({ document });
  for (const operation of operations) {
    const done = store.applyBatch({ expected_revision: store.getRevision(), operations: [operation as Operation] });
    if (!done.ok) throw new Error(`${done.error.code}: ${done.error.message}`);
  }
  return store.getDocument() as Document;
}

const project = (): Document =>
  apply(documentOf("Covered", [[layer("rect", "A", [0, 0, 100, 100]), layer("rect", "B", [200, 0, 100, 100])]]), [
    { kind: "CreateToken", token: { id: parseId("brand"), name: "Brand", kind: { kind: "color" }, value: BLUE, alias: null } },
    { kind: "CreateToken", token: { id: parseId("round"), name: "Round", kind: { kind: "radius" }, value: 12, alias: null } },
    { kind: "CreateToken", token: { id: parseId("lift"), name: "Lift", kind: { kind: "shadow" }, value: [shadow("h1", 8)], alias: null } },
    { kind: "BindToken", node_id: parseId("A"), property: "fill", token_id: parseId("brand") },
    { kind: "BindToken", node_id: parseId("A"), property: "radius", token_id: parseId("round") },
    { kind: "BindToken", node_id: parseId("A"), property: "shadow", token_id: parseId("lift") },
    { kind: "CreateStyle", style: { id: parseId("s1"), name: "Card", kind: "appearance", fills: [{ id: "f1", visible: true, opacity: 1, blend: "normal", paint: { kind: "solid", color: RED } }], corners: { radii: [4, 4, 4, 4], smooth: 0, proportion_lock: false } } },
    { kind: "CreateStyle", style: { id: parseId("s2"), name: "Flat", kind: "effects", shadows: [shadow("h2", 2)] } },
    { kind: "UpdateNode", id: parseId("A"), patch: { style: "s1", effect_style: "s2" } },
  ]);

const nodeA = (document: Document): Node => document.manifest.pages[0]!.nodes.find((node) => node.id.value === "A")!;

it("counts the layer that a saved style covers, as the project does", () => {
  const stored = project();
  const shown = shownDocument(stored);
  for (const id of ["brand", "round", "lift"]) {
    expect(nodeA(stored).token_bindings, id).toMatchObject({ fill: { value: "brand" } });
    expect(tokenUseCount(shown, { value: id }), id).toBe(1);
    expect(storedTokenUsage(shown, { value: id }).node_bindings, id).toHaveLength(1);
    expect(layersUsing(shown, id).map((use) => use.nodeId), id).toEqual(["A"]);
    expect([...tokenUses(shown).get(id)!.layers], id).toEqual(["A"]);
    // Without a word to detach, the person is asked first.
    expect(deleteTokenCommand({ document: shown, id }).ok, id).toBe(false);
  }
});

it("deletes a token under a saved style: the style stays and the layer looks the same", () => {
  const stored = project();
  const shown = shownDocument(stored);
  const lists = [["brand"], ["round"], ["lift"], ["brand", "round", "lift"]];
  for (const ids of lists) {
    const built = [deleteTokens(shown, new Set(ids), true), ...(ids.length === 1 ? [deleteTokenCommand({ document: shown, id: ids[0]!, detach: true })] : [])];
    for (const command of built) {
      if (!command.ok) throw new Error(command.message);
      const edit = withHandDetach(stored, command.batch);
      expect(edit.styles, ids.join()).toEqual([]);
      const store = new DocumentStore({ document: stored });
      const done = store.applyBatch({ ...edit.batch, expected_revision: store.getRevision() });
      expect(done.ok ? "" : done.error.message, ids.join()).toBe("");
      const after = store.getDocument() as Document;
      expect(after.tokens.map((token) => token.id.value), ids.join()).toEqual(["brand", "round", "lift"].filter((id) => !ids.includes(id)));
      const { token_bindings: _a, ...looks } = nodeA(shownDocument(after));
      const { token_bindings: _b, ...looked } = nodeA(shown);
      expect(looks, ids.join()).toEqual(looked);
      // Under the style the layer keeps what the token gave it.
      if (ids.includes("brand")) expect(nodeA(after).paint).toMatchObject(BLUE);
    }
  }
});

it("deletes a token on an item that a saved style covers", () => {
  const fill = (id: string, token?: string) => ({ id, visible: true, opacity: 1, blend: "normal", paint: { kind: "solid", color: RED, ...(token ? { color_token: token } : {}) } });
  const stored = apply(documentOf("Items", [[layer("rect", "A", [0, 0, 100, 100])]]), [
    { kind: "CreateToken", token: { id: parseId("brand"), name: "Brand", kind: { kind: "color" }, value: BLUE, alias: null } },
    { kind: "UpdateNode", id: parseId("A"), patch: { surface: { fills: [fill("own", "brand")] } } },
    { kind: "CreateStyle", style: { id: parseId("s1"), name: "Card", kind: "appearance", fills: [fill("f1")] } },
    { kind: "UpdateNode", id: parseId("A"), patch: { style: "s1" } },
  ]);
  const shown = shownDocument(stored);
  expect(tokenUseCount(shown, { value: "brand" })).toBe(1);
  const command = deleteTokenCommand({ document: shown, id: "brand", detach: true });
  if (!command.ok) throw new Error(command.message);
  const edit = withHandDetach(stored, command.batch);
  const after = apply(stored, edit.batch.operations);
  expect(nodeA(after).style).toBe("s1");
  expect(nodeA(shownDocument(after)).surface).toEqual(nodeA(shown).surface);
});

it("keeps the tokens under a style when a change writes all the tokens of the layer", () => {
  const stored = project();
  const seen = nodeA(shownDocument(stored));
  // As the repair of a finding does: what is seen, and one token more.
  const patch = { token_bindings: { ...seen.token_bindings, opacity: parseId("half") } };
  const batch = { expected_revision: 0, operations: [{ kind: "UpdateNode" as const, id: parseId("A"), patch }] };
  const [written] = withHandDetach(stored, batch).batch.operations;
  expect(written).toMatchObject({ patch: { token_bindings: { ...nodeA(stored).token_bindings, opacity: { value: "half" } } } });
});
