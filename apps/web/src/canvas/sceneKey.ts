/**
 * K07: the key under which a rendered scene is cached.
 *
 * The canvas used to serialize the whole document (`toJson`, 10 to 40 ms for 500 nodes) on every
 * edit just to compare two snapshots. Documents are immutable values: every command, undo, redo,
 * import and remote revision hands the canvas a document object, and an object never changes
 * after that. So the key is the document identity (document id, revision and an object token)
 * plus the page, which is O(1).
 *
 * The object token is what makes this safe where the revision alone is not: after undo and a new
 * edit the same revision number can name different content, and a remote document can carry the
 * revision of the local one. Two keys are equal only for the very same document object (or for
 * an equal-by-construction copy that is simply rendered again), so a scene is never shown for
 * content it was not rendered from.
 */
import type { Document } from "@layouthero/core";

const tokens = new WeakMap<object, number>();
let nextToken = 1;

/** Process-unique number of an object. Stable for the object's lifetime. */
function objectToken(value: object): number {
  let token = tokens.get(value);
  if (token === undefined) {
    token = nextToken;
    nextToken += 1;
    tokens.set(value, token);
  }
  return token;
}

/** Process-unique number of this document object. */
export const documentToken = (document: Document): number => objectToken(document);

/** Cache key of `document` shown on page `pageId`; `view` when only a part of the page is drawn. */
export function sceneKeyOf(document: Document, pageId: string, view?: object | null): string {
  const key = `${document.manifest.document_id.value}\u0000${document.manifest.revision}\u0000${documentToken(document)}\u0000${pageId}`;
  return view ? `${key}\u0000${objectToken(view)}` : key;
}
