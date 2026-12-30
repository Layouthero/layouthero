import { canonicalJson, type Document } from "@layouthero/core";

/** The same design, whatever its version is. */
export function sameDesign(a: Document, b: Document): boolean {
  const content = (document: Document) => canonicalJson({ ...document, manifest: { ...document.manifest, revision: 0, updated_at: "" } });
  return content(a) === content(b);
}
