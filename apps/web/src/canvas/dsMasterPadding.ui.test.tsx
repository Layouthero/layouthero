// M2-04.01: after a padding change on the master every linked instance updates; a detached one
// does not. Edited through the Library form, measured in the real lh_adapter.wasm.
import { describe, expect, it } from "vitest";
import { fireEvent, render, screen } from "@testing-library/react";
import fs from "node:fs";
import path from "node:path";
import { parseId } from "@layouthero/core";
import { LibraryPanel } from "./LibraryPanel.tsx";
import { openCanvasRenderer } from "./wasmArtifact.ts";
import { StoreHarness, createApi, instanceOf, makeDsDoc, makeNode, plainComponent } from "./dsUi.fixture.tsx";

const wasmPath = path.resolve(__dirname, "../../../../target/wasm32-unknown-unknown/release/lh_adapter.wasm");
const itWithWasm = fs.existsSync(wasmPath) || process.env.CI ? it : it.skip; // CI has the artifacts: fail there, never skip

const box = (x: number, y: number, width: number, height: number) => ({ x, y, width, height, rotation: 0 });
const column = (px: number) => ({ kind: "column" as const, gap: 0, padding: { top: px, right: px, bottom: px, left: px }, align: "start" as const });

describe("M2-04.01 master padding", () => {
  itWithWasm("updates every linked instance and leaves the detached one unchanged", async () => {
    const component = plainComponent(
      "comp-pad",
      "Padded",
      [
        { ...makeNode("pad-root", "frame", null, { children: [parseId("pad-dot")], geometry: box(0, 0, 100, 100) }), layout: column(8) },
        makeNode("pad-dot", "rect", "pad-root", { geometry: box(0, 0, 10, 10), paint: { kind: "solid", r: 0, g: 0, b: 0, a: 255 } }),
      ],
      "pad-root",
    );
    const api = createApi(
      makeDsDoc({
        components: [component],
        nodes: [0, 1, 2].map((n) =>
          instanceOf(`inst-${n}`, "comp-pad", { geometry: box(n * 120, 0, 100, 100), layout: column(8) }),
        ),
      }),
    );
    expect(api.store.applyBatch({ expected_revision: 1, operations: [{ kind: "DetachInstance", instance_id: parseId("inst-2") }] }).ok).toBe(true);

    const renderer = await openCanvasRenderer(new Uint8Array(fs.readFileSync(wasmPath)));
    /** Where each copy's black child starts inside its box, read from the engine's pixels. */
    const insets = () => {
      const { rgba } = renderer.projectShapes(api.store.getDocument(), 360, 100);
      return [0, 120, 240].map((left) => {
        for (let y = 0; y < 100; y += 1) {
          for (let x = left; x < left + 100; x += 1) {
            const i = (y * 360 + x) * 4;
            if (rgba[i]! + rgba[i + 1]! + rgba[i + 2]! === 0 && rgba[i + 3] === 255) return [x - left, y];
          }
        }
        return null;
      });
    };
    try {
      expect(insets()).toEqual([[8, 8], [8, 8], [8, 8]]);
      render(
        <StoreHarness api={api}>
          {(p) => <LibraryPanel document={p.document} pageId="page-1" selection={[]} onCommand={p.onCommand} onPreview={p.onPreview} />}
        </StoreHarness>,
      );
      fireEvent.change(screen.getByTestId("library-section"), { target: { value: "components" } });
      fireEvent.click(screen.getByRole("button", { name: /^Padded/ }));
      const padding = screen.getByLabelText("Padding ze wszystkich stron (px)");
      expect(padding).toHaveValue("8");
      fireEvent.change(padding, { target: { value: "24" } });
      const acknowledge = screen.queryByRole("checkbox", { name: /Widziałem|zależno|wpływ/i });
      if (acknowledge) fireEvent.click(acknowledge);
      fireEvent.submit(padding.closest("form")!);
      expect(insets()).toEqual([[24, 24], [24, 24], [8, 8]]);
    } finally {
      renderer.dispose();
    }
  }, 120_000);
});
