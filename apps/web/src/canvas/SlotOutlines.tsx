import * as React from "react";
import type { Document, Page } from "@layouthero/core";
import { Plus } from "lucide-react";
import { useI18n } from "../i18n/index.ts";
import { byId } from "./byId.ts";
import { worldToScreen } from "./camera.ts";
import { requestSlotAdd } from "./slotAddRequest.ts";
import type { Camera, Rect, SceneBox } from "./types.ts";
import "./slots.css";

/** The smallest outline on the screen, however far out the view is. */
const SMALLEST = 24;

export interface SlotOutline {
  instanceId: string;
  slotId: string;
  name: string;
  left: number;
  top: number;
  width: number;
  height: number;
  rotation: number;
}

/** The slots that show nothing and are in view, in screen px. */
export function slotOutlines(
  document: Document,
  page: Page,
  sceneNodes: readonly SceneBox[],
  camera: Camera,
  boxForNode: (id: string) => Rect | null,
  view: { width: number; height: number },
): SlotOutline[] {
  return sceneNodes.flatMap((node) => {
    if (!node.slots?.some((slot) => !slot.shows && !slot.hidden)) return [];
    const layer = byId(page.nodes).get(node.id);
    const component = document.components.find(({ id }) => id.value === layer?.component_ref?.value);
    // While the instance is dragged, the picture is the one from before: the outline goes along with the layer.
    const now = boxForNode(node.id);
    const dx = now ? now.x - node.x : 0;
    const dy = now ? now.y - node.y : 0;
    return node.slots.flatMap((slot): SlotOutline[] => {
      const name = component?.slots?.find((item) => item.id === slot.id)?.name;
      if (slot.shows || slot.hidden || name === undefined) return [];
      const at = worldToScreen(camera, slot.x + dx, slot.y + dy);
      const width = Math.max(SMALLEST, slot.width * camera.zoom);
      const height = Math.max(SMALLEST, slot.height * camera.zoom);
      // A frame smaller than the smallest outline keeps its middle.
      const left = at.x - (width - slot.width * camera.zoom) / 2;
      const top = at.y - (height - slot.height * camera.zoom) / 2;
      if (left > view.width || left + width < 0 || top > view.height || top + height < 0) return [];
      return [{ instanceId: node.id, slotId: slot.id, name, left, top, width, height, rotation: slot.rotation ?? 0 }];
    });
  });
}

/**
 * C066: a dashed outline with its name for each slot that shows nothing, drawn over the picture: it takes no room
 * in the layout and is in no export. Only the name takes clicks, so the instance is selected and dragged as before.
 */
export const SlotOutlines: React.FC<{
  outlines: readonly SlotOutline[];
  selection: readonly string[];
  onAdd: (instanceId: string) => void;
}> = ({ outlines, selection, onAdd }) => {
  const { t } = useI18n();
  return (
    <>
      {outlines.map((outline) => (
        <div
          key={`${outline.instanceId} ${outline.slotId}`}
          className="lh-slot-outline"
          data-slot-outline={outline.slotId}
          data-instance={outline.instanceId}
          style={{
            left: outline.left,
            top: outline.top,
            width: outline.width,
            height: outline.height,
            ...(outline.rotation ? { transform: `rotate(${outline.rotation}deg)` } : {}),
          }}
        >
          <button
            type="button"
            className="lh-slot-outline-name"
            // One stop of the keyboard for each empty slot of what is selected; the inspector has the rest.
            tabIndex={selection.includes(outline.instanceId) ? 0 : -1}
            aria-label={t("slots.add", { name: outline.name })}
            title={t("slots.add", { name: outline.name })}
            onPointerDown={(event) => event.stopPropagation()}
            onDoubleClick={(event) => event.stopPropagation()}
            onClick={(event) => {
              event.stopPropagation();
              requestSlotAdd(outline.instanceId, outline.slotId);
              onAdd(outline.instanceId);
            }}
          >
            <Plus size={12} aria-hidden="true" />
            <span>{outline.name}</span>
          </button>
        </div>
      ))}
    </>
  );
};
