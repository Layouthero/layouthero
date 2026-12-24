import * as React from "react";
import type { Node } from "@layouthero/core";
import { Circle, Columns2, Component, Diamond, Frame, Group, Image, LayoutGrid, PenTool, Rows2, Square, Type, WrapText, type LucideIcon } from "lucide-react";

const ICONS: Readonly<Record<string, LucideIcon>> = {
  frame: Frame,
  group: Group,
  rect: Square,
  ellipse: Circle,
  text: Type,
  image: Image,
  instance: Diamond,
  path: PenTool,
  component: Component,
  "layout-row": Columns2,
  "layout-column": Rows2,
  "layout-wrap": WrapText,
  "layout-grid": LayoutGrid,
};

/** What a layer looks like to a user: its kind, "path" when it was drawn with the pen, or how a frame arranges what is in it. */
export const pictureKind = (node: Pick<Node, "kind" | "layout" | "surface">): string => {
  if ((node.surface?.curves?.length ?? 0) > 0 || node.surface?.network) return "path";
  return node.kind === "frame" && node.layout.kind !== "none" ? `layout-${node.layout.kind}` : node.kind;
};

/** The kind of a layer as a picture. The name of the kind is said next to it, so the picture itself is silent. */
export const NodeKindIcon: React.FC<{ kind: string; size?: number }> = ({ kind, size = 14 }) => {
  const Icon = ICONS[kind] ?? Square;
  return <Icon className="lh-kind-icon" data-kind={kind} size={size} aria-hidden="true" />;
};
