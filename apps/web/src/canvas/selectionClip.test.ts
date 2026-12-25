// V5-F04: a frame that does not clip lets what is outside it be pointed at and picked with a marquee.
import { describe, expect, it } from "vitest";
import { parseId } from "@layouthero/core";
import type { SceneBox } from "./geometry.ts";
import { marqueeSelectable, topmostSelectable } from "./selection.ts";
import { makeSurfaceDocument, makeSurfaceNode } from "./surfaceFixture.ts";

function setup(clips: boolean) {
  const frame = makeSurfaceNode("card", { kind: "frame", children: [parseId("badge")], ...(clips ? {} : { clip_content: false }) });
  const badge = makeSurfaceNode("badge", { parent_id: parseId("card") });
  const page = makeSurfaceDocument([frame, badge]).manifest.pages[0]!;
  page.ordered_root_ids = [frame.id];
  // The badge stands to the right of its frame.
  const scene: SceneBox[] = [
    { id: "card", x: 0, y: 0, width: 100, height: 100, painted: true },
    { id: "badge", x: 120, y: 10, width: 40, height: 40, painted: true },
  ] as SceneBox[];
  return { page, scene };
}

describe("clip content and picking", () => {
  it("a clipping frame hides what is outside it from the pointer and the marquee", () => {
    const { page, scene } = setup(true);
    expect(topmostSelectable(page, scene, 130, 20).id).toBeNull();
    expect(marqueeSelectable(page, scene, { x: 110, y: 0, width: 80, height: 80 })).toEqual([]);
  });

  it("a frame that does not clip leaves it there", () => {
    const { page, scene } = setup(false);
    expect(topmostSelectable(page, scene, 130, 20).id).toBe("badge");
    expect(marqueeSelectable(page, scene, { x: 110, y: 0, width: 80, height: 80 })).toEqual(["badge"]);
  });
});
