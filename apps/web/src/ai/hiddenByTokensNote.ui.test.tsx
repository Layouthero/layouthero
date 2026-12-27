// V5-F05 (0.3.1): a proposal that hides many values names the first twenty and counts the rest.
import { afterEach, describe, expect, it } from "vitest";
import { cleanup, render, screen } from "@testing-library/react";
import { DocumentStore, parseId, type Document, type Operation, type Token } from "@layouthero/core";
import { makeSurfaceDocument, makeSurfaceNode } from "../canvas/surfaceFixture.ts";
import { HiddenByTokensNote } from "./HiddenByTokensNote.tsx";

afterEach(cleanup);

function changed(layers: number): { before: Document; after: Document } {
  const ids = Array.from({ length: layers }, (_, index) => `card-${index}`);
  const tokens = [{ id: parseId("wide"), name: "card.wide", kind: { kind: "number" }, value: 200, alias: null } as Token];
  const store = new DocumentStore({ document: { ...makeSurfaceDocument(ids.map((id) => makeSurfaceNode(id, {}))), tokens } });
  const apply = (operations: Operation[]) => {
    const result = store.applyBatch({ expected_revision: store.getRevision(), operations });
    if (!result.ok) throw new Error(result.error.message);
  };
  apply(ids.map((id) => ({ kind: "BindToken", node_id: parseId(id), property: "width", token_id: parseId("wide") })));
  const before = structuredClone(store.getDocument());
  apply(ids.map((id) => ({ kind: "UpdateNode", id: parseId(id), patch: { geometry: { x: 0, y: 0, width: 50, height: 80, rotation: 0 } } })));
  return { before, after: store.getDocument() };
}

describe("the note about values that will not show", () => {
  it("lists twenty and counts the rest", () => {
    render(<HiddenByTokensNote {...changed(23)} />);
    const lines = [...screen.getByTestId("hidden-by-tokens").querySelectorAll("li")];
    expect(lines).toHaveLength(21);
    expect(lines[20]).toHaveTextContent("3");
    expect(lines[20]!.textContent).toBe("Niewymienione pozostałe wartości, których nie będzie widać: 3.");
  });
});
