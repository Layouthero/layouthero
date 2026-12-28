// A long preview is hashed in slices. The hash must be the one of the whole canonical text, as before.
import { canonicalJson, sha256Hex } from "@layouthero/core";
import { describe, expect, it, vi } from "vitest";
import { computeContextPreviewHash, type ContextPreview } from "./context-preview";

describe("context preview hash", () => {
  it.each([0, 250, 251, 500, 1001])("is the hash of the whole canonical text for %i items", async (count) => {
    const items = Array.from({ length: count }, (_, index) => ({
      z: index,
      a: `zażółć "${index}"\n 漢字 👋 \u2028 \ud800`,
      missing: undefined,
      nested: { b: null, a: [undefined, -0, 1.5e21, { y: 1, x: undefined }] },
    }));
    const preview = { schema: "layouthero.context-preview.v1", document_id: "doc", revision: 7, layers: [{ name: "B", id: "a" }], items } as unknown as ContextPreview;
    const whole = canonicalJson({ schema: preview.schema, document_id: preview.document_id, revision: preview.revision, layers: preview.layers, items });
    expect(await computeContextPreviewHash(preview)).toBe(await sha256Hex(whole));
  });

  it("does not wait for timers, which a hidden tab holds back to one a second or a minute", async () => {
    const items = Array.from({ length: 600 }, (_, index) => ({ z: index }));
    const preview = { schema: "layouthero.context-preview.v1", document_id: "doc", revision: 7, layers: [], items } as unknown as ContextPreview;
    vi.stubGlobal("setTimeout", () => 0);
    try {
      expect(await computeContextPreviewHash(preview)).toMatch(/[0-9a-f]{64}/);
    } finally {
      vi.unstubAllGlobals();
    }
  });
});
