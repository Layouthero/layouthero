import { describe, expect, it } from "vitest";
import { ANIMATED_PICTURES_FEATURE, animatedPicturesError, documentUsesAnimatedPictures, parseDocumentJson, pictureRefs, toJson } from "./index";

const A = "a".repeat(64);
const B = "b".repeat(64);

const plain = (): Record<string, unknown> => ({
  manifest: {
    format_version: 1,
    document_id: "doc-1",
    project_id: "proj-1",
    title: "T",
    created_at: "2026-12-25T00:00:00Z",
    updated_at: "2026-12-25T00:00:00Z",
    pages: [],
    active_branch: null,
    revision: 1,
  },
  tokens: [],
  components: [],
});

describe("animated_pictures", () => {
  it("is written only when present and gates its feature", () => {
    const without = parseDocumentJson(JSON.stringify(plain()));
    expect(without.ok).toBe(true);
    if (!without.ok) return;
    expect(toJson(without.value)).not.toContain("animated_pictures");
    expect(toJson(without.value)).not.toContain(ANIMATED_PICTURES_FEATURE);

    const withList = { ...plain(), animated_pictures: [A, B] };
    const parsed = parseDocumentJson(JSON.stringify(withList));
    expect(parsed.ok).toBe(true);
    if (!parsed.ok) return;
    const written = toJson(parsed.value);
    expect(written).toContain(`"animated_pictures":["${A}","${B}"]`);
    expect(JSON.parse(written).manifest.required_features).toContain(ANIMATED_PICTURES_FEATURE);
  });

  it("refuses unsorted, doubled, non-SHA-256 and over-long lists", () => {
    expect(animatedPicturesError([B, A])).toContain("sorted");
    expect(animatedPicturesError([A, A])).toContain("sorted");
    expect(animatedPicturesError(["not-a-hash"])).toContain("SHA-256");
    expect(animatedPicturesError(Array.from({ length: 1001 }, (_, i) => String(i).padStart(64, "0")))).toContain("1,000");
    expect(animatedPicturesError([])).not.toBeNull();
    expect(animatedPicturesError("x")).not.toBeNull();
    expect(animatedPicturesError(undefined)).toBeNull();
  });

  it("needs the feature for a library release that names a moving picture, also when the document does not", () => {
    expect(documentUsesAnimatedPictures({ library: { releases: [{ animated_pictures: [A] }] } })).toBe(true);
    expect(documentUsesAnimatedPictures({ library: { releases: [{}] } })).toBe(false);
  });

  it("finds a picture that only an instance's own value names", () => {
    expect([...pictureRefs({ overrides: { "inner/pic.asset_ref": A, "pic.asset_ref": B } })].sort()).toEqual([A, B]);
  });
});
