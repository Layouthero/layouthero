// The first frame of a new, empty project: the size is chosen before the project is made.
import { DocumentStore, type Document } from "@layouthero/core";
import { createFrameCommand } from "../canvas/frameCommand.ts";
import { newFrameGrids } from "../canvas/viewPreferences.ts";
import { createBlankDocument } from "../storage/index.ts";

export type StartFrameId = "frame-phone" | "frame-tablet" | "frame-desktop";

export const START_FRAMES: readonly { id: StartFrameId; width: number; height: number }[] = [
  { id: "frame-phone", width: 390, height: 844 },
  { id: "frame-tablet", width: 768, height: 1024 },
  { id: "frame-desktop", width: 1440, height: 960 },
];

export const isStartFrame = (id: string): id is StartFrameId => START_FRAMES.some((entry) => entry.id === id);

/** An empty page with one frame of the chosen size, made with the same command as in the editor. */
export function documentWithStartFrame(title: string, id: StartFrameId, frameName: string): Document {
  const size = START_FRAMES.find((entry) => entry.id === id)!;
  const blank = createBlankDocument({ title });
  if (!blank.ok) throw blank.error;
  const store = new DocumentStore({ document: blank.value });
  const frame = createFrameCommand({
    document: blank.value,
    pageId: blank.value.manifest.pages[0]!.id.value,
    name: frameName,
    geometry: { x: 0, y: 0, width: size.width, height: size.height },
    grids: newFrameGrids(size.width, size.height),
  });
  if (!frame.ok) throw new Error(frame.message);
  const applied = store.applyBatch(frame.batch);
  if (!applied.ok) throw applied.error;
  return store.getDocument();
}
