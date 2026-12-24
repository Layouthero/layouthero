/** Dragging a component from the library to the canvas, as a whole or in one of its looks. */
import type * as React from "react";

export interface DraggedComponent {
  componentId: string;
  /** The look that was dragged; without it a new instance starts with the values of the component. */
  variant?: Record<string, string>;
}

/** Nothing outside this window can read it, and nothing from outside is taken for a component. */
const TYPE = "application/x-layouthero-component";
let current: DraggedComponent | null = null;

export const draggedComponent = (event: React.DragEvent): DraggedComponent | null =>
  Array.from(event.dataTransfer.types).includes(TYPE) ? current : null;

/** What an item of the library needs to be dragged. */
export const dragSource = (item: DraggedComponent) => ({
  draggable: true,
  onDragStart: (event: React.DragEvent) => {
    current = item;
    event.dataTransfer.setData(TYPE, item.componentId);
    event.dataTransfer.effectAllowed = "copy";
    // The picture goes along, not the whole card with its name.
    const picture = event.currentTarget.querySelector("img");
    if (picture) event.dataTransfer.setDragImage(picture, picture.clientWidth / 2, picture.clientHeight / 2);
  },
  onDragEnd: () => {
    current = null;
  },
});
