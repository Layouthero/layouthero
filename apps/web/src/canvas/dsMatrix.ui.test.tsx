// Stage 3: DS14 - the matrix previews are produced by the renderer; nothing is drawn as a stand-in.
import * as React from "react";
import { describe, expect, it } from "vitest";
import { act, render, screen, waitFor, within } from "@testing-library/react";
import type { Document } from "@layouthero/core";
import type { RustRenderer } from "@layouthero/renderer";
import { ComponentMatrixSection } from "./ComponentMatrixSection.tsx";
import { buildComponentMatrix } from "./componentMatrix.ts";
import { buttonComponent, makeDsDoc } from "./dsUi.fixture.tsx";

interface Call {
  theme: string | undefined;
  variant: Record<string, string> | undefined;
  overrides: Record<string, unknown>;
  width: number;
}

function fakeRenderer(calls: Call[]): RustRenderer {
  return {
    projectShapes(document: Document, width: number, height: number) {
      const instance = document.manifest.pages[0]!.nodes[0]!;
      calls.push({
        theme: document.manifest.artwork_theme,
        variant: instance.variant ?? undefined,
        overrides: instance.overrides,
        width: instance.geometry.width,
      });
      // A valid 1x1 PNG so <img> gets a real data URL; width/height echo the request.
      const png = Uint8Array.from(
        atob("iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mP8z8BQDwAEhQGAhKmMIQAAAABJRU5ErkJggg=="),
        (c) => c.charCodeAt(0),
      );
      return { png, rgba: new Uint8Array(width * height * 4), width, height, nodes: [] };
    },
    dispose() {},
  } as unknown as RustRenderer;
}

function mount(loader: (signal?: AbortSignal) => Promise<RustRenderer>) {
  const document = makeDsDoc();
  const component = document.components.find((c) => c.id.value === "comp-btn")!;
  return render(
    <ComponentMatrixSection
      document={document}
      component={component}
      onInsertExample={() => true}
      loadRenderer={loader}
    />,
  );
}

describe("DS14 UI: previews come from the renderer", () => {
  it("renders every supported cell in light, dark, long label and two widths through projectShapes", async () => {
    const calls: Call[] = [];
    mount(async () => fakeRenderer(calls));
    const document = makeDsDoc();
    const supported = buildComponentMatrix(document, buttonComponent()).filter((c) => c.supported);
    await waitFor(() => expect(screen.getAllByRole("img")).toHaveLength(supported.length * 7), { timeout: 5000 });

    // 5 distinct renders per cell; the light one is shown three times (in the list, among the themes and the widths).
    // Every request is a real instance of the component with the cell's own variant.
    expect(calls).toHaveLength(supported.length * 5);
    for (const cell of supported) {
      const mine = calls.filter((c) => JSON.stringify(c.variant) === JSON.stringify(cell.combination));
      expect(mine).toHaveLength(5);
      expect(mine.map((c) => c.theme).sort()).toEqual(["dark", "light", "light", "light", "light"]);
      expect(mine.filter((c) => Object.keys(c.overrides).length > 0)).toHaveLength(1); // the long-label render
      expect(new Set(mine.map((c) => c.width)).size).toBe(3); // 80% / 100% / 125%
    }
    // The list has one picture of each look, in the theme of the library, with the size of the component.
    const look = screen.getAllByTestId("component-matrix-cell").find((c) => c.getAttribute("data-supported") === "true")!;
    expect(within(look).getAllByRole("img")).toHaveLength(1);
    expect(look.querySelector("[data-render]")).toHaveAttribute("data-render", "light");
    const button = buttonComponent();
    const root = button.nodes.find((node) => node.id.value === button.root_node_id.value)!;
    expect(within(look).getByTestId("component-matrix-size")).toHaveTextContent(`${root.geometry.width} × ${root.geometry.height}`);
    const cell = screen.getAllByTestId("component-matrix-more-cell")[0]!;
    expect(within(cell).getByTestId("component-matrix-sizes").querySelectorAll("img")).toHaveLength(3);
    expect(within(cell).getByTestId("component-matrix-modes").querySelectorAll("img")).toHaveLength(2);
    expect(within(cell).getAllByRole("img")[0]).toHaveAttribute("src", expect.stringMatching(/^data:image\/png;base64,/));
    expect(screen.queryByTestId("component-matrix-render-status")).toBeNull();
  });

  it("an unavailable renderer is reported and no image is shown", async () => {
    mount(async () => {
      throw new Error("wasm missing");
    });
    const status = await screen.findByTestId("component-matrix-render-status");
    expect(status).toHaveTextContent("wasm missing");
    expect(status).toHaveTextContent("Nie można narysować podglądów");
    expect(screen.queryAllByRole("img")).toHaveLength(0);
    // inserting examples is still offered
    expect(screen.getAllByTestId("matrix-insert-standard").length).toBeGreaterThan(0);
  });

  it("a component without a text override gets no fabricated long-label render", async () => {
    const calls: Call[] = [];
    const document = makeDsDoc();
    const button = document.components.find((c) => c.id.value === "comp-btn")!;
    const component = { ...button, overrides_whitelist: [], properties: button.properties!.filter((property) => property.type !== "text") };
    render(
      <ComponentMatrixSection
        document={document}
        component={component}
        onInsertExample={() => true}
        loadRenderer={async () => fakeRenderer(calls)}
      />,
    );
    await act(async () => {
      await new Promise((r) => setTimeout(r, 600));
    });
    expect(calls.every((c) => Object.keys(c.overrides).length === 0)).toBe(true);
    const skipped = screen.getAllByText(/długiego tekstu nie da się pokazać/);
    expect(skipped.length).toBeGreaterThan(0);
  });
});
