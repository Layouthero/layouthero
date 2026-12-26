/** @vitest-environment jsdom */
// V5-F09: when the inspector has an "Icon" part at all.
import { render } from "@testing-library/react";
import * as React from "react";
import { describe, expect, it } from "vitest";
import { iconLayer, parseId, type IconDrawing, type Node } from "@layouthero/core";
import { IconSection } from "./IconSection.tsx";
import { makeSurfaceDocument } from "./surfaceFixture.ts";

const drawing: IconDrawing = {
  icon: { set: "lucide", name: "minus", version: "1.96.0", license: "ISC" },
  drawing_box: { width: 24, height: 24, line_width: 2 },
  curves: [{ id: "c", p0: { x: 5, y: 12 }, c1: { x: 9, y: 12 }, c2: { x: 15, y: 12 }, p1: { x: 19, y: 12 } }],
};
const icon = (id: string): Node => iconLayer({ drawing, x: 0, y: 0, id: parseId(id) });
const turned = (id: string): Node => ({ ...icon(id), icon: { ...drawing.icon, detached: true } });

const shown = (nodes: Node[]) =>
  render(<IconSection document={makeSurfaceDocument(nodes)} nodes={nodes} disabled={false} apply={() => true} onError={() => {}} withColor={false} />).container.childElementCount > 0;

describe("the icon part of the inspector", () => {
  it("is there for icons, and for one that was turned into paths, which says where it is from", () => {
    expect(shown([icon("a"), icon("b")])).toBe(true);
    expect(shown([turned("a")])).toBe(true);
  });

  it("is not there for several layers when one of them was turned into paths: nothing could be said of all", () => {
    expect(shown([icon("a"), turned("b")])).toBe(false);
    expect(shown([turned("a"), turned("b")])).toBe(false);
  });
});
