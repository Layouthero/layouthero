import * as React from "react";
import fs from "node:fs";
import { render } from "@testing-library/react";
import { describe, expect, it, vi } from "vitest";
import type { Document } from "@layouthero/core";
import { wasmPath } from "../export/layoutBoxes.test.util.ts";
import { documentOf, layer } from "../test/realDoc.ts";
import { openCanvasRenderer } from "./wasmArtifact.ts";
import { layoutAtWidth, usePaintedPictures } from "./widthPicture.ts";

const withWasm = fs.existsSync(wasmPath) || process.env.CI ? describe : describe.skip;

withWasm("painted width pictures", () => {
  it.each([1, 2])("paints a replacement from one projection with the same pixels at %sx", async (density) => {
    const renderer = await openCanvasRenderer(new Uint8Array(fs.readFileSync(wasmPath)));
    const project = vi.spyOn(renderer, "projectFrame");
    const putImageData = vi.fn<(image: ImageData) => void>();
    vi.spyOn(HTMLCanvasElement.prototype, "getContext").mockReturnValue({ putImageData } as unknown as CanvasRenderingContext2D);
    vi.stubGlobal("devicePixelRatio", density);
    vi.stubGlobal("ImageData", class {
      constructor(readonly data: Uint8ClampedArray, readonly width: number, readonly height: number) {}
    });
    try {
      const width = 60;
      const height = 48;
      const design = (tone: number): Document => documentOf("Preview", [[
        layer("frame", "Home", [0, 0, width, height], { rgb: [255, 255, 255] }),
        layer("rect", "Card", [5, 6, 32, 24], { inside: "Home", rgb: [tone, 40, 100], surface: { blur: { kind: "layer", radius: 3 } } }),
      ]]);
      const now = layoutAtWidth(renderer, design(30), "page-1", "Home", width);
      function Pictures({ after }: { after: Document }) {
        const view = React.useMemo(() => layoutAtWidth(renderer, after, "page-1", "Home", width, true), [after]);
        const views = React.useMemo(() => [{ key: "after", view }, { key: "now", view: now }], [view]);
        const row = React.useRef<HTMLDivElement>(null);
        usePaintedPictures(renderer, views, row, 0);
        return (
          <div ref={row}>
            <div data-picture="now"><canvas data-picture-canvas="now" /></div>
            <div data-picture="after"><canvas data-picture-canvas="after" /></div>
          </div>
        );
      }

      const { rerender, container } = render(<Pictures after={design(100)} />);
      const unchanged = container.querySelector("canvas[data-picture-canvas=now]")!;
      const updated = container.querySelector("canvas[data-picture-canvas=after]")!;
      expect(unchanged.getAttribute("data-painted")).toBe("1");
      expect(updated.getAttribute("data-painted")).toBe("1");
      project.mockClear();
      putImageData.mockClear();

      const after = design(200);
      rerender(<Pictures after={after} />);
      expect(project).toHaveBeenCalledTimes(1);
      expect(unchanged.getAttribute("data-painted")).toBe("1");
      expect(updated.getAttribute("data-painted")).toBe("2");
      expect(putImageData).toHaveBeenCalledTimes(1);

      const region = density === 1 ? undefined : { x: 0, y: 0, width: width * density, height: height * density, scale: density };
      const laidOut = layoutAtWidth(renderer, after, "page-1", "Home", width);
      const full = renderer.projectFrame!(laidOut.document!, width, height, { profile: "shapes", fullEffects: true, ...(region ? { region } : {}) });
      const image = putImageData.mock.calls[0]![0];
      expect(image.width).toBe(full.width);
      expect(image.height).toBe(full.height);
      expect(image.data).toEqual(new Uint8ClampedArray(full.rgba));
    } finally {
      vi.restoreAllMocks();
      vi.unstubAllGlobals();
      renderer.dispose();
    }
  });
});
