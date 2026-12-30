import { render, screen } from "@testing-library/react";
import { describe, expect, it } from "vitest";
import type { Document, Operation } from "@layouthero/core";
import { AiOperationText } from "../ai/AiOperationText.tsx";
import { useI18n, type MessageKey } from "../i18n/index.ts";
import { nameLookup, useFieldLabel } from "./ExploreMerge.tsx";
import { DirectionChanges } from "./DirectionChanges.tsx";
import { AiKeptTexts, keptTextsNote } from "../ai/AiKeptTexts.tsx";
import { names as listed } from "../ai/AiRequestContext.tsx";
import { LeftOutNote } from "../components/LeftOutNote.tsx";

const operationCases = [
  ["RenamePage", "Landing"],
  ["SetFallbackFonts", "Storefront"],
  ["RemoveProjectFont", "Literata"],
] as const;

const id = (value: string) => ({ value });

describe("names in change summaries", () => {
  it.each(operationCases)("labels %s in the change list and names its subject", (kind, name) => {
    const document = { manifest: { document_id: id("doc-private"), title: "Storefront" } } as Document;
    const names = new Map([["page-private", "Landing"], ["doc-private", "Storefront"], ["font-private", "Literata"]]);
    const operations: Record<typeof kind, Operation> = {
      RenamePage: { kind: "RenamePage", id: id("page-private"), name: "Welcome" },
      SetFallbackFonts: { kind: "SetFallbackFonts", emoji: true },
      RemoveProjectFont: { kind: "RemoveProjectFont", sha256: "font-private" },
    };
    function Row() {
      const field = useFieldLabel(document);
      const { t } = useI18n();
      const fieldKey = kind === "RemoveProjectFont" ? "font" : kind;
      return <>
        <span data-testid="field">{field(fieldKey, operations[kind])}</span>
        <span data-testid="expected">{t(`history.op.${kind}` satisfies MessageKey)}</span>
        <AiOperationText operation={operations[kind]} names={names} before={document} />
      </>;
    }
    const { container } = render(<Row />);
    expect(screen.getByTestId("field")).toHaveTextContent(screen.getByTestId("expected").textContent!);
    expect(container.querySelector(".lh-op strong")).toHaveTextContent(name);
    expect(container).not.toHaveTextContent(/-private/);
  });

  it("finds the document, collections, styles, fonts and variant sets", () => {
    const document = {
      manifest: { document_id: id("doc-private"), title: "Storefront", pages: [] },
      tokens: [],
      components: [],
      token_collections: [{ id: id("col-private"), name: "Brand" }],
      styles: [{ id: id("style-private"), name: "Hero title" }],
      fonts: [{ sha256: "font-private", family: "Literata" }],
      component_sets: [{ id: id("variants-private"), name: "Buttons" }],
    } as unknown as Document;
    const names = nameLookup([document]);
    expect([...names.values()]).toEqual(expect.arrayContaining(["Storefront", "Brand", "Hero title", "Literata", "Buttons"]));
  });

  it("does not call a layer that is there without a name a deleted one", () => {
    const layer = { id: id("node-private"), name: "  " };
    const document = { manifest: { document_id: id("doc-private"), title: "Storefront", pages: [{ id: id("page-private"), name: "Landing", nodes: [layer] }] }, tokens: [], components: [] } as unknown as Document;
    const { container } = render(<>
      <AiOperationText operation={{ kind: "DeleteNode", id: layer.id }} names={nameLookup([document])} />
      <AiOperationText operation={{ kind: "CreateNode", page_id: id("page-private"), node: { id: id("new-private"), name: "" } } as unknown as Operation} names={new Map()} />
    </>);
    expect(screen.getAllByText("warstwa bez nazwy")).toHaveLength(2);
    expect(container).not.toHaveTextContent(/usunięta|-private/);
    // A name of an older version still says which layer it was.
    const before = { ...document, manifest: { ...document.manifest, pages: [{ ...document.manifest.pages[0]!, nodes: [{ ...layer, name: "Hero" }] }] } } as unknown as Document;
    expect(nameLookup([document, before]).get("node-private")).toBe("Hero");
  });

  it("does not call a page or another thing that is there without a name a missing one", () => {
    const document = {
      manifest: { document_id: id("doc-private"), title: "Storefront", pages: [{ id: id("page-private"), name: "", nodes: [] }] },
      tokens: [],
      components: [{ id: id("comp-private"), name: " ", nodes: [] }],
      styles: [{ id: id("style-private"), name: "" }],
      component_sets: [{ id: id("set-private"), name: "" }],
      token_collections: [{ id: id("col-private"), name: "" }],
    } as unknown as Document;
    const operations = [
      { kind: "SetPageCanvas", page_id: id("page-private"), color: null },
      { kind: "SetPrototypeStartFrame", page_id: id("page-private"), frame_id: null },
      { kind: "DeletePage", id: id("page-private") },
      { kind: "DeleteComponent", id: id("comp-private") },
      { kind: "DeleteStyle", id: id("style-private") },
      { kind: "DeleteComponentSet", id: id("set-private") },
      { kind: "DeleteTokenCollection", id: id("col-private") },
      { kind: "CreateStyle", style: { id: id("new-private"), name: "", properties: {} } },
    ] as unknown as Operation[];
    const names = nameLookup([document]);
    const { container } = render(<>{operations.map((operation, index) => <AiOperationText key={index} operation={operation} names={names} before={document} />)}</>);
    expect([...container.querySelectorAll(".lh-op strong")].map((entry) => entry.textContent)).toEqual([...Array(3).fill("strona bez nazwy"), ...Array(5).fill("element bez nazwy")]);
    expect(container).not.toHaveTextContent(/brakują|-private/);
  });

  it("leaves no empty place in a sentence about a layer without a name", () => {
    const frame = (r: number) => ({ id: id("frame-private"), kind: "frame", name: "", geometry: { x: 0, y: 0, width: 9, height: 9, rotation: 0 }, paint: { kind: "solid", r, g: r, b: r, a: 255 } });
    const document = (r: number) => ({ manifest: { document_id: id("doc-private"), title: "Storefront", pages: [{ id: id("page-private"), name: "", nodes: [frame(r)] }] }, tokens: [], components: [] }) as unknown as Document;
    const changes = (change: "changed" | "added", fields: string[]) => (
      <DirectionChanges before={document(255)} after={document(0)} differences={[{ id: "frame-private", name: "", change, fields }]} counts="" complete testId={fields.join() || change} />
    );
    render(<>{changes("changed", ["paint"])}{changes("changed", ["paint", "layout"])}{changes("added", [])}</>);
    for (const testId of ["paint", "paint,layout", "added"]) expect(screen.getByTestId(testId)).toHaveTextContent("warstwa bez nazwy");

    render(<LeftOutNote names={["Hero", ""]} />);
    expect(screen.getByTestId("picture-left-out")).toHaveTextContent("Hero, warstwa bez nazwy");
    const kept = [{ name: " ", reason: "long" as const }];
    render(<AiKeptTexts texts={kept} />);
    expect(screen.getByTestId("ai-kept-text")).toHaveTextContent("element bez nazwy");
    expect(keptTextsNote(kept)).toContain("element bez nazwy");
    expect(listed(["Hero", { id: "a", name: "" }])).toBe("Hero, element bez nazwy");
  });

  it("describes a missing layer without printing the ID", () => {
    render(<AiOperationText operation={{ kind: "DeleteNode", id: id("node-private") }} names={new Map()} />);
    expect(screen.getByText("usunięta warstwa")).toBeInTheDocument();
    expect(screen.queryByText("node-private")).toBeNull();
  });
});
