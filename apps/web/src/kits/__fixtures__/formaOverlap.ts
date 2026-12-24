import type { Document } from "@layouthero/core";
import { getStarterKit } from "../starterKits.ts";

/** The Forma screen as it was made for the audit: the description is fixed at 80 px, over a heading of two lines. */
export function formaOverlap(): Document {
  const document = structuredClone(getStarterKit("kit-go08-forma")!.document);
  const [root, header, description] = document.manifest.pages[0]!.nodes;
  root!.layout = { kind: "none" };
  header!.geometry = { x: 24, y: 24, width: 342, height: 0, rotation: 0 };
  description!.geometry = { x: 24, y: 80, width: 342, height: 0, rotation: 0 };
  for (const text of [header!, description!]) text.size_mode = ["fixed", "hug"];
  return document;
}
