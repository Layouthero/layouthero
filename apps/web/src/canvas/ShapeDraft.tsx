// V5-F07: the outline of a polygon or star while it is drawn, before there is a layer.
import * as React from "react";
import { shapeOutline, type LayerShape } from "@layouthero/core";

export const ShapeDraft: React.FC<{ shape: LayerShape; width: number; height: number }> = ({ shape, width, height }) => {
  const curves = shapeOutline(shape, width, height);
  if (curves.length === 0) return null;
  const at = ({ x, y }: { x: number; y: number }) => `${x} ${y}`;
  const d = `M${at(curves[0]!.p0)}${curves.map((c) => `C${at(c.c1)} ${at(c.c2)} ${at(c.p1)}`).join("")}Z`;
  return (
    <svg aria-hidden="true" viewBox={`0 0 ${width} ${height}`} preserveAspectRatio="none">
      <path d={d} />
    </svg>
  );
};
