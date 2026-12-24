// D54: the `no value` state of the colour token list (LibraryPanel) has a UI test.
// Kept outside canvas/ so it does not collide with concurrent work there.
import * as React from "react";
import { describe, expect, it } from "vitest";
import { fireEvent, render, screen, within } from "@testing-library/react";
import { parseId, type Document, type Token } from "@layouthero/core";
import { LibraryPanel } from "../canvas/LibraryPanel.tsx";
import { StoreHarness, createApi, makeDsDoc } from "../canvas/dsUi.fixture.tsx";

const color = (id: string, name: string, v: number, extra: Partial<Token> = {}): Token => ({
  id: parseId(id),
  name,
  kind: { kind: "color" },
  value: { r: v, g: v, b: v, a: 255 },
  alias: null,
  ...extra,
});

function mount(tokens: Token[]) {
  const doc: Document = { ...makeDsDoc({ components: [], nodes: [] }), tokens };
  const api = createApi(doc);
  return render(
    <StoreHarness api={api}>
      {(p) => (
        <LibraryPanel
          document={p.document}
          pageId="page-1"
          selection={[]}
          onCommand={p.onCommand}
          onPreview={p.onPreview}
          onStatus={p.onInfo}
        />
      )}
    </StoreHarness>,
  );
}

describe("LibraryPanel colour list: no value (DS02, D54)", () => {
  it("shows 'no value' ('brak wartości') and a resolution-error swatch title for a mode without a value", () => {
    mount([
      color("m2", "surface.dark_only", 0, { value: null, modes: { dark: { r: 10, g: 20, b: 30, a: 255 } } }),
      color("m3", "surface.plain", 200),
    ]);
    fireEvent.change(screen.getByTestId("library-section"), { target: { value: "colors" } });
    const list = screen.getByRole("region", { name: "Kolory" }).querySelector(".lh-library-list") as HTMLElement;
    // Default artwork theme is light, where the first token has no value.
    const row = within(list).getByRole("button", { name: /surface\.dark_only/ });
    expect(within(row).getByText(/brak wartości/)).toBeInTheDocument();
    expect(row.querySelector('[title="Jasny: brak wartości (błąd rozwiązania)"]')).not.toBeNull();
    // A token that has a value shows no such message.
    const okRow = within(list).getByRole("button", { name: /surface\.plain/ });
    expect(within(okRow).queryByText(/brak wartości/)).toBeNull();
    // The heading over the rows has the group: a row shows the rest of the name and reads out all of it.
    expect(within(okRow).getByText("plain")).toBeInTheDocument();
  });
});
