// D21: brief.json inside .lhproj — round-trip, old archives, unknown schema, integrity.
import { describe, expect, it } from "vitest";
import {
  BRIEF_SCHEMA,
  createEmptyBrief,
  decodeArchiveBytes,
  encodeArchiveBytes,
  packArchive,
  sha256Hex,
  unpackArchive,
  unpackArchiveBytes,
  addRequirement,
} from "./index";

const document = {
  manifest: {
    format_version: 1,
    document_id: { value: "doc-1" },
    project_id: { value: "proj-1" },
    title: "Projekt",
    revision: 3,
    pages: [],
  },
  tokens: [],
  components: [],
};

async function pack(brief?: unknown) {
  const packed = await packArchive({
    document,
    assets: {},
    manifest: { assets: {} },
    ...(brief !== undefined ? { brief } : {}),
  });
  expect(packed.errors).toEqual([]);
  expect(packed.ok).toBe(true);
  return packed;
}

describe("archive brief.json (D21)", () => {
  it("round-trips an equal brief and lists it in the manifest", async () => {
    const brief = addRequirement(createEmptyBrief("Projekt"), {
      title: "Zapis w archiwum",
      priority: "must",
      acceptance: "Po imporcie brief jest identyczny",
    });
    const packed = await pack(brief);
    expect(packed.entries?.map((entry) => entry.name)).toContain("brief.json");
    expect(packed.archive?.manifest.brief).toMatchObject({
      entry: "brief.json",
      schema: BRIEF_SCHEMA,
      byte_size: expect.any(Number),
    });
    expect(packed.archive?.manifest.required_features).toContain("brief.1");

    const unpacked = await unpackArchiveBytes(packed.bytes!);
    expect(unpacked.errors).toEqual([]);
    expect(unpacked.archive?.brief).toEqual(brief);
    expect(unpacked.archive?.manifest.brief?.sha256).toBe(
      await sha256Hex(new TextEncoder().encode(JSON.stringify(brief))),
    );
  });

  it("keeps archives without a brief valid and unmarked", async () => {
    const packed = await pack();
    expect(packed.entries?.map((entry) => entry.name)).not.toContain("brief.json");
    expect(packed.archive?.manifest.brief).toBeUndefined();
    expect(packed.archive?.manifest.required_features).not.toContain("brief.1");
    const unpacked = await unpackArchiveBytes(packed.bytes!);
    expect(unpacked.ok).toBe(true);
    expect(unpacked.archive?.brief).toBeUndefined();
  });

  it("returns a future brief schema as parsed JSON instead of dropping it", async () => {
    const future = { schema: "layouthero-brief-v9", sections: [{ id: "x" }] };
    const packed = await pack(future);
    const unpacked = await unpackArchiveBytes(packed.bytes!);
    expect(unpacked.ok).toBe(true);
    expect(unpacked.archive?.brief).toEqual(future);
    expect(unpacked.archive?.manifest.brief?.schema).toBe("layouthero-brief-v9");
  });

  it("rejects a brief that is not a schema-tagged object on export", async () => {
    const packed = await packArchive({ document, assets: {}, manifest: { assets: {} }, brief: "nope" });
    expect(packed.ok).toBe(false);
  });

  it("rejects a tampered brief.json (hash mismatch)", async () => {
    const packed = await pack(createEmptyBrief("Projekt"));
    const tampered = packed.entries!.map((entry) =>
      entry.name === "brief.json"
        ? { name: entry.name, data: new TextEncoder().encode(JSON.stringify({ schema: BRIEF_SCHEMA, evil: 1 })) }
        : entry,
    );
    const result = await unpackArchive(tampered);
    expect(result.ok).toBe(false);
    expect(result.errors.join(" ")).toMatch(/brief\.json/);
  });

  it("rejects brief.json that the manifest does not list, and a listed brief that is missing", async () => {
    const withBrief = await pack(createEmptyBrief("Projekt"));
    const without = await pack();
    const undeclared = [...without.entries!, withBrief.entries!.find((entry) => entry.name === "brief.json")!];
    const undeclaredResult = await unpackArchive(undeclared);
    expect(undeclaredResult.ok).toBe(false);
    const missing = withBrief.entries!.filter((entry) => entry.name !== "brief.json");
    const missingResult = await unpackArchive(missing);
    expect(missingResult.ok).toBe(false);
    expect(decodeArchiveBytes(encodeArchiveBytes(missing)).ok).toBe(true);
  });
});
