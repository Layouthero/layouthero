// The switch "Visible" does what it says for a copy that its main layer hides: it is shown again, and hidden again.
import { describe, expect, it } from "vitest";
import { mainLayerHidden, parseId, withHiddenCopies, type Document, type Node } from "@layouthero/core";
import { emptyDocument, leaf, storeOf } from "./lookTruth.fixture.ts";
import { flagToggle } from "./changeable.ts";
import { setFlagCommand } from "./nodeCommand.ts";

const CAUSES: Array<[string, Partial<Node>, Partial<Node>, object]> = [
  ["hidden in the component", { visible: false }, {}, {}],
  ["hidden by a value of the copy", {}, { overrides: { visible: false } }, {}],
  ["hidden by a variant", {}, { variant: { state: "off" } }, {
    variant_axes: [{ name: "state", values: ["on", "off"] }],
    variants: [{ combination: { state: "on" }, properties: {} }, { combination: { state: "off" }, properties: { visible: false } }],
  }],
  ["hidden by a variable", { token_bindings: { visible: parseId("t-on") } }, {}, {}],
];

function build(root: Partial<Node>, copy: Partial<Node>, extra: object, whitelist = ["visible"]): Document {
  const document = emptyDocument();
  document.tokens = [{ id: parseId("t-on"), name: "on", kind: { kind: "boolean" }, value: false, alias: null }] as unknown as Document["tokens"];
  const main = leaf("tpl", "frame", null, [0, 0, 40, 20], root);
  document.components = [{ id: parseId("c"), name: "C", root_node_id: main.id, nodes: [main], overrides_whitelist: whitelist, ...extra }] as unknown as Document["components"];
  const node = leaf("copy", "instance", null, [0, 0, 40, 20], { component_ref: parseId("c"), ...copy });
  const page = document.manifest.pages[0]!;
  page.nodes = [node];
  page.ordered_root_ids = [node.id];
  return document;
}

const PAGE = "pg";
const nodeOf = (document: Document) => document.manifest.pages[0]!.nodes[0]!;
const isShown = (document: Document) => nodeOf(document).visible && !mainLayerHidden(document, nodeOf(document));

describe("the switch Visible on a copy its main layer hides", () => {
  it.each(CAUSES)("shows and hides it again when it is %s", (_, root, copy, extra) => {
    const store = storeOf(build(root, copy, extra));
    const document = () => store.getDocument();
    expect(isShown(document())).toBe(false);
    for (const value of [true, false, true]) {
      const page = withHiddenCopies(document()).manifest.pages[0]!;
      // The key H asks for the other state than the one that is seen.
      expect(flagToggle(page, ["copy"], "visible").value).toBe(value);
      const built = setFlagCommand({ document: document(), pageId: PAGE, ids: ["copy"], field: "visible", value });
      if (!built.ok) throw new Error(built.message);
      const applied = store.applyBatch(built.batch);
      expect(applied.ok ? null : applied.error.message).toBeNull();
      expect(isShown(document())).toBe(value);
    }
  });

  it("takes the value of the copy back where the main layer is shown without it", () => {
    const store = storeOf(build({}, { overrides: { visible: false } }, {}));
    const built = setFlagCommand({ document: store.getDocument(), pageId: PAGE, ids: ["copy"], field: "visible", value: true });
    expect(built.ok && built.batch.operations.map((operation) => operation.kind)).toEqual(["ResetOverride"]);
  });

  it("says so when the component keeps this to itself", () => {
    const built = setFlagCommand({ document: build({ visible: false }, {}, {}, []), pageId: PAGE, ids: ["copy"], field: "visible", value: true });
    expect(built.ok ? null : built.message).toContain("copy");
  });
});
