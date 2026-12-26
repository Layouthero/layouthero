// V5-F09: dragging an icon from the panel to the canvas. The drawing stays in this window: nothing from outside
// is taken for an icon.
import type * as React from "react";
import type { IconDrawing } from "@layouthero/core";

const TYPE = "application/x-layouthero-icon";
let current: IconDrawing | null = null;

export const draggedIcon = (event: React.DragEvent): IconDrawing | null => (Array.from(event.dataTransfer.types).includes(TYPE) ? current : null);

export const iconDragSource = (drawing: () => IconDrawing | null) => ({
  draggable: true,
  onDragStart: (event: React.DragEvent) => {
    current = drawing();
    if (!current) return event.preventDefault();
    event.dataTransfer.setData(TYPE, current.icon.name);
    event.dataTransfer.effectAllowed = "copy";
  },
  onDragEnd: () => {
    current = null;
  },
});
