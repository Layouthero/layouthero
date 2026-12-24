import { describe, expect, it } from "vitest";
import { CORNERS, HANDLES, handleAt, handlesFor } from "./resizeHandles.ts";

describe("the handles of a selected box", () => {
  it("are all eight on a box with room for them, each within reach of its own place", () => {
    const rect = { x: 100, y: 50, width: 200, height: 80 };
    expect(handlesFor(200, 80)).toEqual({ handles: HANDLES, size: "full" });
    const places = { nw: [100, 50], n: [200, 50], ne: [300, 50], e: [300, 90], se: [300, 130], s: [200, 130], sw: [100, 130], w: [100, 90] };
    for (const [handle, [x, y]] of Object.entries(places)) {
      expect(handleAt(rect, 1, x! + 3, y! - 3)).toBe(handle);
    }
    expect(handleAt(rect, 1, 200, 90)).toBeNull();
  });

  it("leave the middle of a small box free, so that it can be dragged, and its corners in reach", () => {
    for (const [width, height, zoom] of [[160, 110, 0.06], [10, 200, 1], [200, 6, 1], [2, 2, 1], [40, 40, 0.5]] as const) {
      const rect = { x: 0, y: 0, width, height };
      expect(handleAt(rect, zoom, width / 2, height / 2), `${width} x ${height} at ${zoom}`).toBeNull();
      expect(handleAt(rect, zoom, width + 4 / zoom, height + 4 / zoom)).toBe("se");
      expect(handleAt(rect, zoom, -4 / zoom, -4 / zoom)).toBe("nw");
    }
    expect(handlesFor(20, 200)).toEqual({ handles: CORNERS, size: "small" });
    expect(handlesFor(200, 16)).toEqual({ handles: CORNERS, size: "small" });
  });

  it("leaves a thin layer in sight: its outline has no handle drawn on it", () => {
    expect(handlesFor(200, 6)).toEqual({ handles: CORNERS, size: "thin" });
    expect(handlesFor(7, 200)).toEqual({ handles: CORNERS, size: "thin" });
  });
});
