import * as React from "react";
import type { Document } from "@layouthero/core";
import type { CodeText } from "./changes.ts";
import type { FrameCode } from "./generate.ts";
import type { Side } from "./review.ts";

/** Opens the code of a frame; null where nothing can be edited. */
export const CodeEditContext = React.createContext<((frameId: string) => void) | null>(null);

export interface Draft {
  /** The text the person started from: null until something is typed, and then the design is followed no more. */
  base: FrameCode | null;
  text: CodeText | null;
  choices: Record<string, Side>;
}

/**
 * What was typed and not applied, by document and frame. The editor goes away with its page (another page, Play,
 * Review); on the way back it opens again with the same text. Before a reload the browser asks, as for unsaved work.
 */
const kept = new Map<string, { documentId: string; frameId: string; draft: Draft }>();
const keyOf = (documentId: string, frameId: string): string => `${documentId} ${frameId}`;
const warn = (event: BeforeUnloadEvent): void => {
  event.preventDefault();
  event.returnValue = "";
};

export const keptDraft = (documentId: string, frameId: string): Draft | null => kept.get(keyOf(documentId, frameId))?.draft ?? null;

/** The frame of `document`, on the page `pageId`, whose code was left last with something typed. */
export function keptFrame(document: Document, pageId: string): string | null {
  const page = document.manifest.pages.find((item) => item.id.value === pageId);
  const found = [...kept.values()].reverse().find((item) => item.documentId === document.manifest.document_id.value && page?.nodes.some((node) => node.id.value === item.frameId));
  return found?.frameId ?? null;
}

export function keepDraft(documentId: string, frameId: string, draft: Draft | null): void {
  // Written anew, so that the last one typed in stands last.
  kept.delete(keyOf(documentId, frameId));
  if (draft) kept.set(keyOf(documentId, frameId), { documentId, frameId, draft });
  if (kept.size > 0) window.addEventListener("beforeunload", warn);
  else window.removeEventListener("beforeunload", warn);
}
