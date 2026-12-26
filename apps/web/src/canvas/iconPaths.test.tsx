// V5-F09: Turn into paths lets go of the color token of a line icon, and the inspector says so.
import { fireEvent, render, screen } from "@testing-library/react";
import { readFileSync } from "node:fs";
import { resolve } from "node:path";
import { describe, expect, it, vi } from "vitest";
import * as React from "react";
import { DocumentStore, iconDrawingOf, iconLayer, lucideSet, parseId } from "@layouthero/core";
import { pl } from "../i18n/pl.ts";
import { InspectorPanel } from "./InspectorPanel.tsx";
import { applyCanvasCommand } from "./connectCanvas.ts";
import { makeSurfaceDocument } from "./surfaceFixture.ts";

const lucide = lucideSet(JSON.parse(readFileSync(resolve(process.cwd(), "../../packages/core/data/icons/lucide.json"), "utf8")));

function setup(selection: string[], bound: boolean) {
  const drawing = iconDrawingOf(lucide, "house");
  if (typeof drawing === "string") throw new Error(drawing);
  const nodes = selection.map((id, index) => iconLayer({ drawing, x: index * 30, y: 0, id: parseId(id) }));
  const store = new DocumentStore({ document: makeSurfaceDocument(nodes) });
  const token = parseId("t-red");
  const made = store.applyBatch({
    expected_revision: store.getRevision(),
    operations: [
      { kind: "CreateToken", token: { id: token, name: "Red", kind: { kind: "color" }, value: "#ff0000", alias: null } },
      ...(bound ? selection.map((id) => ({ kind: "BindToken" as const, node_id: parseId(id), property: "fill" as const, token_id: token })) : []),
    ],
  });
  if (!made.ok) throw new Error(made.error.message);
  const status = vi.fn();
  function Harness() {
    const [doc, setDoc] = React.useState(() => store.getDocument());
    return (
      <InspectorPanel
        document={doc}
        pageId={doc.manifest.pages[0]!.id.value}
        selection={selection}
        onCommand={(batch) => {
          const res = applyCanvasCommand(store, batch);
          if (res.ok) setDoc(store.getDocument());
          return res;
        }}
        onSelectionChange={() => {}}
        onStatus={status}
      />
    );
  }
  render(<Harness />);
  return { store, status };
}

describe("Turn into paths and a color token", () => {
  it.each([["one icon", ["a"]], ["two icons", ["a", "b"]]])("says that the token was let go: %s", async (_name, selection) => {
    const { store, status } = setup(selection, true);
    fireEvent.click(await screen.findByRole("button", { name: pl["icons.toPaths"] }));
    expect(store.getDocument().manifest.pages[0]!.nodes.every((node) => !node.token_bindings?.fill)).toBe(true);
    expect(status).toHaveBeenLastCalledWith(pl["inspector.detachedToken"]);
  });

  it("says nothing about a token when the icon had none", async () => {
    const { status } = setup(["a"], false);
    fireEvent.click(await screen.findByRole("button", { name: pl["icons.toPaths"] }));
    expect(status).not.toHaveBeenCalledWith(pl["inspector.detachedToken"]);
  });
});
