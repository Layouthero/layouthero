import { describe, expect, it } from "vitest";
import type { Node } from "@layouthero/core";
import { movedBoxes } from "./movedBoxes.ts";
import type { SceneBox } from "./types.ts";

const nodes = new Map(
  [["page", null], ["row", "page"], ["card", "row"], ["other", null]].map(([id, parent]) => [id!, { id: { value: id }, parent_id: parent ? { value: parent } : null } as unknown as Node]),
);
const box = (id: string, x: number, width: number): SceneBox => ({ id, x, y: 0, width, height: 10, painted: true });

describe("movedBoxes", () => {
  const rest = [box("page", 0, 500), box("row", 10, 200), box("card", 20, 50), box("other", 600, 10)];

  it("tells the chosen layer and the frames around it, not the others", () => {
    const live = [box("page", 0, 520), box("row", 10, 220), box("card", 20, 50), box("other", 610, 10)];
    expect([...movedBoxes(nodes, ["row"], rest, live)!]).toEqual([
      ["page", { x: 0, y: 0, width: 520, height: 10 }],
      ["row", { x: 10, y: 0, width: 220, height: 10 }],
    ]);
  });

  it("is null when nothing of it moved, or nothing is chosen", () => {
    expect(movedBoxes(nodes, ["card"], rest, [...rest.slice(0, 3), box("other", 610, 10)])).toBeNull();
    expect(movedBoxes(nodes, [], rest, [])).toBeNull();
  });
});
