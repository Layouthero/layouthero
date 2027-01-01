// V5-F01: the project files of the last build before V4.1 (see __fixtures__/v4-baseline/set.json) stay
// what they are, and a file that needs a planned V4.1 feature is refused by name. Each later set beside it
// (v41-layers) holds the files of the features added since.
import { readFileSync } from "node:fs";
import { describe, expect, it } from "vitest";
import {
  SUPPORTED_FORMAT_FEATURES,
  computeRequiredFeatures,
  packArchive,
  parseDocumentJson,
  toJson,
  unpackArchiveBytes,
  type Document,
  type ImportArchive,
} from "./index";
import { PLANNED_FORMAT_FEATURES } from "./plannedFeatures";
import { declaredInDocument, withRequiredFeatures } from "./migrations";
import { sha256HexSync } from "./hash";
import { decodeArchiveBytes, encodeArchiveBytes } from "./archive";

const ROOT = new URL("../../../", import.meta.url);
const SET = "packages/core/src/__fixtures__/v4-baseline/";
const read = (path: string): Uint8Array => new Uint8Array(readFileSync(new URL(path, ROOT)));
const text = (path: string): string => new TextDecoder().decode(read(path));

interface Entry {
  /** The folder of the set the entry is listed in. */
  dir: string;
  name: string;
  file: string;
  stored: string;
  pictures: string[];
  features: string[];
}
/** The set before V4.1 and one later set beside it for each feature added since. */
const SETS = [SET, "packages/core/src/__fixtures__/v41-layers/", "packages/core/src/__fixtures__/v41-fonts/", "packages/core/src/__fixtures__/v41-text-runs/", "packages/core/src/__fixtures__/v41-paragraphs/", "packages/core/src/__fixtures__/v41-lists/", "packages/core/src/__fixtures__/v41-icons/", "packages/core/src/__fixtures__/v41-variables/", "packages/core/src/__fixtures__/v41-library/", "packages/core/src/__fixtures__/v41-kinds/", "packages/core/src/__fixtures__/v41-modes/", "packages/core/src/__fixtures__/v41-components/", "packages/core/src/__fixtures__/v41-component-sets/", "packages/core/src/__fixtures__/v41-component-slots/", "packages/core/src/__fixtures__/v41-overrides/", "packages/core/src/__fixtures__/v41-follow/", "packages/core/src/__fixtures__/v41-own-size/", "packages/core/src/__fixtures__/v41-component-words/", "packages/core/src/__fixtures__/v41-emoji/", "packages/core/src/__fixtures__/v41-cjk/", "packages/core/src/__fixtures__/v41-chinese/", "packages/core/src/__fixtures__/v41-export/", "packages/core/src/__fixtures__/v41-guides/", "packages/core/src/__fixtures__/v41-styles-corners/", "packages/core/src/__fixtures__/v43-gif/", "packages/core/src/__fixtures__/v41-grid-tracks/", "packages/core/src/__fixtures__/v41-grid-place/", "packages/core/src/__fixtures__/v5-layout-item/", "packages/core/src/__fixtures__/v5-layout-space/", "packages/core/src/__fixtures__/v5-layout-order/", "packages/core/src/__fixtures__/v5-width-text/", "packages/core/src/__fixtures__/v5-width-variant/", "packages/core/src/__fixtures__/v41-structure/", "packages/core/src/__fixtures__/v41-reading/", "packages/core/src/__fixtures__/v54-links/", "packages/core/src/__fixtures__/v54-search/", "packages/core/src/__fixtures__/v54-files/", "packages/core/src/__fixtures__/v41-shapes/", "packages/core/src/__fixtures__/v41-path-box/"];
const set = {
  files: SETS.flatMap((dir) => (JSON.parse(text(`${dir}set.json`)) as { files: Entry[] }).files.map((entry) => ({ ...entry, dir }))),
};
const sums = SETS.flatMap((dir) => text(`${dir}SHA256SUMS`).trim().split("\n").map((line) => line.split("  ") as [string, string]));

async function open(entry: Entry): Promise<{ document: Document; archive?: ImportArchive }> {
  if (entry.file.endsWith(".json")) return { document: JSON.parse(text(entry.file)) as Document };
  const unpacked = await unpackArchiveBytes(read(entry.file));
  if (!unpacked.ok || !unpacked.archive) throw new Error(unpacked.errors.join("; "));
  return { document: unpacked.archive.document as Document, archive: unpacked.archive };
}

async function save(document: Document, archive: ImportArchive): Promise<Uint8Array> {
  const packed = await packArchive({
    document,
    assets: archive.assets,
    manifest: archive.manifest,
    ...(archive.brief !== undefined ? { brief: archive.brief } : {}),
  });
  if (!packed.ok || !packed.bytes) throw new Error(packed.errors.join("; "));
  return packed.bytes;
}

/** The entries of an archive, to compare one and to make the file a newer build would write. */
function entries(bytes: Uint8Array): Map<string, Uint8Array> {
  const decoded = decodeArchiveBytes(bytes);
  if (!decoded.ok) throw new Error(decoded.errors.join("; "));
  return new Map(decoded.entries.map((entry) => [entry.name, entry.data]));
}

describe("the sets of project files", () => {
  it("still has the listed bytes", () => {
    expect(sums.filter(([sum, path]) => sha256HexSync(read(path)) !== sum).map(([, path]) => path)).toEqual([]);
    const listed = new Set(sums.map(([, path]) => path));
    for (const entry of set.files) {
      for (const path of [entry.file, `${entry.dir}${entry.stored}`, ...entry.pictures.map((picture) => `${entry.dir}${picture}`)]) {
        expect(listed.has(path), path).toBe(true);
      }
    }
    // Every file of every set is read and hashed: on a busy computer that takes longer than the usual 5 s.
  }, 30_000);

  it("holds at least one file for every feature the format has", async () => {
    const found = new Set<string>();
    for (const entry of set.files) {
      const { document, archive } = await open(entry);
      for (const feature of [...computeRequiredFeatures(document), ...(archive?.manifest.required_features ?? [])]) found.add(feature);
    }
    expect([...found].sort()).toEqual([...SUPPORTED_FORMAT_FEATURES].sort());
  });

  it.each(set.files)("$name: the same features and the same stored bytes", async (entry) => {
    const { document } = await open(entry);
    expect(computeRequiredFeatures(document)).toEqual(entry.features);
    const stored = text(`${entry.dir}${entry.stored}`);
    const parsed = parseDocumentJson(stored);
    if (!parsed.ok) throw parsed.error;
    expect(toJson(parsed.value)).toBe(stored);
  });

  it.each(set.files.filter((entry) => entry.file.endsWith(".lhproj")))("$name: saving the archive without a change", async (entry) => {
    const before = read(entry.file);
    const { document, archive } = await open(entry);
    const after = await save(document, archive!);
    const manifest = JSON.parse(new TextDecoder().decode(entries(before).get("manifest.json"))) as { archive_version: number; required_features?: string[] };
    if (manifest.archive_version === 1 && manifest.required_features) {
      expect(Buffer.from(after).equals(Buffer.from(before))).toBe(true);
      return;
    }
    // Written before archives listed `required_features`, or as archive 0: the first save adds what
    // this format writes, and every later save keeps the bytes. Images are never touched.
    const again = entries(after);
    for (const [name, data] of entries(before)) {
      if (name.startsWith("assets/")) expect(again.get(name)).toEqual(data);
    }
    const reopened = await unpackArchiveBytes(after);
    const twice = await save(reopened.archive!.document as Document, reopened.archive!);
    expect(Buffer.from(twice).equals(Buffer.from(after))).toBe(true);
  });
});

/** The same archive, with `feature` declared the way a newer build would declare it. */
function needing(bytes: Uint8Array, feature: string, where: "manifest" | "document"): Uint8Array {
  const decoded = decodeArchiveBytes(bytes);
  return encodeArchiveBytes(
    decoded.entries.map((entry) => {
      if (entry.name !== `${where}.json`) return entry;
      const value = JSON.parse(new TextDecoder().decode(entry.data)) as { required_features?: string[]; manifest?: { required_features?: string[] } };
      const holder = where === "manifest" ? value : value.manifest!;
      holder.required_features = [...(holder.required_features ?? []), feature];
      return { name: entry.name, data: new TextEncoder().encode(JSON.stringify(value)) };
    }),
  );
}

describe("planned V4.1 features", () => {
  it("have one name each, in the present style, and are not supported yet", () => {
    const names = PLANNED_FORMAT_FEATURES.map((feature) => feature.name);
    expect(new Set(names).size).toBe(names.length);
    for (const feature of PLANNED_FORMAT_FEATURES) {
      expect(feature.name).toMatch(/^[a-z]+(\.[a-z-]+)*\.[1-9]$/);
      expect(feature.card).toMatch(/^V5-[EF]\d\d$/);
      expect(feature.fields.length).toBeGreaterThan(0);
      expect(SUPPORTED_FORMAT_FEATURES as readonly string[]).not.toContain(feature.name);
    }
  });

  it.each(PLANNED_FORMAT_FEATURES)("$name: a file that needs it is refused by name and keeps its bytes", async ({ name }) => {
    const file = read(`${SET}text.lhproj`);
    for (const where of ["manifest", "document"] as const) {
      const newer = needing(file, name, where);
      const before = sha256HexSync(newer);
      const opened = await unpackArchiveBytes(newer);
      expect(opened.ok).toBe(false);
      expect(opened.newerFormat?.unsupportedFeatures).toEqual([name]);
      expect(opened.errors.join(" ")).toContain(name);
      expect(sha256HexSync(newer)).toBe(before);
    }
    const stored = JSON.parse(text(`${SET}text.json`)) as { manifest: { required_features: string[] } };
    stored.manifest.required_features.push(name);
    const parsed = parseDocumentJson(JSON.stringify(stored));
    expect(parsed.ok ? "accepted" : parsed.error.message).toContain(name);
    const packed = await packArchive({ document: stored, assets: {}, manifest: { assets: {} } });
    expect(packed.ok ? "written" : packed.errors.join(" ")).toContain(name);
  });
});

describe("what document.json declares", () => {
  it("is everything except the names older builds wrote only in the archive manifest", () => {
    // These keep the stored bytes of old documents. Never add to this list.
    const archiveOnly = SUPPORTED_FORMAT_FEATURES.filter(
      (name) => !(name.startsWith("layout.") || ["prototype.2", "prototype.3", "text.paragraph.1", "text.weight.1", "text.spacing.1", "paint.opacity.1", "fonts.project.1", "text.runs.1", "text.paragraph.2", "text.lists.1", "paint.strokes.2", "paint.clip.1", "paint.on-content.1", "page.canvas.1", "icons.1", "paint.on-content.2", "paint.blend.2", "paint.effects.2", "tokens.types.1", "tokens.bindings.2", "tokens.library.1", "tokens.types.2", "tokens.bindings.3", "tokens.modes.2", "tokens.bindings.4", "styles.saved.1", "images.animated.1", "styles.corners.1", "components.properties.2", "components.sets.1", "components.slots.2", "components.overrides.2", "components.follow.1", "components.sizing.1", "components.description.1", "components.states.1", "components.width-variant.1", "text.emoji.1", "text.cjk.1", "text.cjk.2", "export.settings.1", "guides.1", "export.elements.1", "export.reading.1", "links.site.1", "site.search.1", "site.files.1", "shapes.1", "paint.path-box.1"].includes(name)),
    );
    expect(declaredInDocument([...SUPPORTED_FORMAT_FEATURES])).toEqual(
      SUPPORTED_FORMAT_FEATURES.filter((name) => !archiveOnly.includes(name)),
    );
    // A new name is declared without anyone remembering to list it.
    const planned = PLANNED_FORMAT_FEATURES.map((feature) => feature.name);
    expect(declaredInDocument(planned)).toEqual(planned);
  });

  it("is the same in the form a writer other than toJson puts in a file", async () => {
    for (const entry of set.files) {
      const { document } = await open(entry);
      const manifest = withRequiredFeatures(document).manifest as { required_features?: string[] };
      const stored = JSON.parse(text(`${entry.dir}${entry.stored}`)) as { manifest: { required_features?: string[] } };
      expect(manifest.required_features, entry.name).toEqual(stored.manifest.required_features);
    }
  });
});
