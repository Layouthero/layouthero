import { sha256HexSync } from "./hash";

/**
 * Text from a document (an id) as one part of a file name: only letters, digits, `-`, `_` and inner dots.
 * Ordinary ids stay as they are. When something had to change, a short digest keeps two ids apart.
 */
export function fileNamePart(text: string): string {
  const clean = text.replace(/[^A-Za-z0-9_.-]|^\.|\.(?=\.|$)/g, "_").slice(0, 100);
  return text !== "" && clean === text ? text : `${clean}-${sha256HexSync(text).slice(0, 8)}`;
}
