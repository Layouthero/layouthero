import { render, screen } from "@testing-library/react";
import { describe, expect, it } from "vitest";
import type { Document, Operation } from "@layouthero/core";
import { AiOperationText } from "../ai/AiOperationText.tsx";
import { useI18n, type MessageKey } from "../i18n/index.ts";
import { nameLookup, useFieldLabel } from "./ExploreMerge.tsx";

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

  it("describes a missing layer without printing the ID", () => {
    render(<AiOperationText operation={{ kind: "DeleteNode", id: id("node-private") }} names={new Map()} />);
    expect(screen.getByText("usunięta warstwa")).toBeInTheDocument();
    expect(screen.queryByText("node-private")).toBeNull();
  });
});
