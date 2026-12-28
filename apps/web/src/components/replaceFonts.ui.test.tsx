// Replace missing fonts through the editor's own way of writing an edit: only names of fonts change, also where a
// token gives a layer its words.
import * as React from "react";
import { MemoryRouter } from "react-router-dom";
import { fireEvent, render, screen, waitFor, within } from "@testing-library/react";
import { describe, expect, it } from "vitest";
import { DocumentStore, FORMAT_VERSION, parseId, type Document, type Node, type TextBody } from "@layouthero/core";
import { Design } from "../routes/Design";

const layer = (id: string, extra: Partial<Node>): Node => ({
  id: parseId(id), kind: "text", name: id, parent_id: null, children: [], visible: true, locked: false,
  geometry: { x: 0, y: 0, width: 200, height: 40, rotation: 0 }, layout: { kind: "none" }, size_mode: ["fixed", "fixed"],
  min: [0, 0], max: [4000, 4000], paint: { kind: "solid", r: 0, g: 0, b: 0, a: 255 }, asset_ref: null, component_ref: null,
  overrides: {}, semantic_role: null, ...extra,
});
const words = (characters: string): TextBody => ({ characters, font_size: 16, font_id: "inter-regular-4.0", runs: [{ start: 0, end: 2, font_family: "Helvetica" }] });
const bound = { characters: parseId("greeting") };

/** A layer on the page that stores what its token says, and a layer of a component that stores something else. */
function design(): Document {
  const same = layer("Same", { text: words("Hello"), token_bindings: bound });
  const label = layer("Label", { text: words("old"), token_bindings: bound });
  const plain = layer("Plain", { text: { ...words("Plain"), font_id: "Helvetica", runs: undefined } });
  delete plain.text!.runs;
  const copy = layer("Copy", { kind: "instance", component_ref: parseId("card") });
  const nodes = [plain, same, copy];
  return {
    manifest: {
      format_version: FORMAT_VERSION, document_id: parseId("doc"), project_id: parseId("proj"), title: "Fonts", created_at: "0", updated_at: "0", active_branch: null, revision: 1,
      pages: [{ id: parseId("page-1"), name: "Page 1", nodes, ordered_root_ids: nodes.map((item) => item.id) }],
    },
    tokens: [{ id: parseId("greeting"), name: "copy/greeting", kind: { kind: "text" }, value: "Hello", alias: null }],
    components: [{ id: parseId("card"), name: "Card", root_node_id: parseId("Label"), overrides_whitelist: [], nodes: [label] }],
  } as Document;
}

const Editor: React.FC<{ store: DocumentStore }> = ({ store }) => {
  const [document, setDocument] = React.useState(() => store.getDocument() as Document);
  return (
    <MemoryRouter>
      <Design
        document={document}
        pageId="page-1"
        initialSelection={["Plain"]}
        onPreview={(batch) => store.previewBatch(batch)}
        onCommand={(batch) => {
          const result = store.applyBatch(batch);
          if (result.ok) setDocument(store.getDocument() as Document);
          return result;
        }}
      />
    </MemoryRouter>
  );
};

describe("replacing a missing font in the editor", () => {
  it("keeps tokens and words, on the page and in a component", async () => {
    const store = new DocumentStore({ document: design() });
    render(<Editor store={store} />);
    fireEvent.click(screen.getByRole("button", { name: "Zastąp brakujące kroje…" }));
    const dialog = screen.getByTestId("replace-fonts").closest<HTMLElement>("[role=dialog]")!;
    fireEvent.change(within(dialog).getByLabelText("Zastąp Helvetica krojem"), { target: { value: "Amiri" } });
    const apply = within(dialog).getByRole("button", { name: "Zastąp" });
    await waitFor(() => expect(apply).toBeEnabled());
    fireEvent.click(apply);
    await waitFor(() => expect(screen.queryByTestId("replace-fonts")).toBeNull());

    const after = store.getDocument() as Document;
    const page = after.manifest.pages[0]!.nodes;
    const same = page.find((node) => node.id.value === "Same")!;
    const label = after.components[0]!.nodes[0]!;
    for (const [node, characters] of [[same, "Hello"], [label, "old"]] as const) {
      expect(node.text!.characters).toBe(characters);
      expect(node.text!.runs).toEqual([{ start: 0, end: 2, font_family: "Amiri" }]);
      expect(node.token_bindings).toEqual(bound);
    }
    expect(JSON.stringify(after)).not.toContain("Helvetica");
  });
});
