import { describe, expect, it } from "vitest";
import { autoFitReason, fitBounds, readableFrame, type AutoFitView } from "./camera.ts";

const shown: AutoFitView = { pageId: "p-1", hasContent: true, measured: true, width: 890, height: 409 };

describe("canvas auto-fit (owner decision 2026-12-21)", () => {
  it("fits when a page is opened and when an empty page gets its first content", () => {
    expect(autoFitReason(null, shown, true)).toBe("open");
    expect(autoFitReason(shown, { ...shown, pageId: "p-2" }, true)).toBe("open");
    expect(autoFitReason({ ...shown, hasContent: false }, shown, true)).toBe("first-content");
    // What a person draws stands where they drew it.
    expect(autoFitReason({ ...shown, hasContent: false }, shown, true, true)).toBeNull();
    expect(autoFitReason({ ...shown, hasContent: false }, shown, false, true)).toBeNull();
  });

  it("does not fit after an edit, nor when the last layer is deleted", () => {
    expect(autoFitReason(shown, { ...shown }, false)).toBeNull();
    expect(autoFitReason(shown, { ...shown, hasContent: false }, true)).toBeNull();
  });

  it("lets the view settle until the user acts; then a panel resize keeps the camera", () => {
    const resized = { ...shown, height: 500 };
    expect(autoFitReason(shown, resized, false)).toBe("settling");
    expect(autoFitReason({ ...shown, measured: false }, shown, false)).toBe("settling");
    expect(autoFitReason(shown, resized, true)).toBeNull();
  });

  it("caps the zoom for a small first layer and keeps it centred", () => {
    const view = { width: 890, height: 409 };
    const layer = { x: 20, y: 20, width: 40, height: 40 };
    const camera = fitBounds(view, layer, 24, 1);
    expect(camera).toEqual({ zoom: 1, x: 40 - 445, y: 40 - 204.5 });
    expect(fitBounds(view, layer, 24).zoom).toBeGreaterThan(1);
  });

  it("fits between what lies over the top and the bottom of the canvas", () => {
    const [size, bounds] = [{ width: 800, height: 600 }, { x: 0, y: 0, width: 400, height: 2000 }];
    const camera = fitBounds(size, bounds, 24, undefined, { top: 50, bottom: 70 });
    const at = (y: number) => (y - camera.y) * camera.zoom;
    expect([at(0), at(2000)].map((value) => Math.round(value))).toEqual([74, 506]);
  });

  it("a phone opens a page of several frames on the narrowest one, from its top; elsewhere the page is shown whole", () => {
    const [desktop, phone] = [{ x: 0, y: 0, width: 1440, height: 960 }, { x: 1520, y: 40, width: 390, height: 1080 }];
    const view = { width: 390, height: 600 };
    expect(readableFrame([desktop, phone], view, 390)).toEqual({ x: 1520, y: 40, width: 390, height: 420 });
    expect(readableFrame([desktop], view, 390)).toBeNull();
    // Beside docked panels the canvas is narrow too, but the window is not a phone.
    expect(readableFrame([desktop, phone], { width: 540, height: 600 }, 1024)).toBeNull();
  });
});
