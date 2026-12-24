// SE09 — parser limits: acceptance (valid file at the limit passes, a sample
// just above fails, parsing stops before any write) and negative probe (path
// conflicts after normalization invalidate the whole package). Limits are
// injected at small scale for deterministic boundary tests; defaults are the
// production contract. Resource measurements are logged for the evidence file.
import { describe, expect, it } from "vitest";
import {
  ARCHIVE_LIMITS,
  SVG_LIMITS,
  decodeArchiveBytes,
  encodeArchiveBytes,
  packArchive,
  unpackArchive,
  unpackArchiveBytes,
  sha256Hex,
  sanitizeSvg,
  type ArchiveEntry,
} from "./index";

const enc = new TextEncoder();

async function buildValidArchive(assetSize: number) {
  const asset = new Uint8Array(assetSize).fill(7);
  const sha = await sha256Hex(asset);
  const packed = await packArchive({
    document: { manifest: { format_version: 1, title: "SE09 boundary" } },
    assets: { [sha]: asset },
    manifest: {
      assets: {
        [sha]: {
          sha256: sha,
          mime_type: "application/octet-stream",
          byte_size: asset.byteLength,
          dimensions: { width: 1, height: 1 },
        },
      },
    },
  });
  if (!packed.ok || !packed.bytes || !packed.entries) {
    throw new Error(`fixture pack failed: ${packed.errors.join("; ")}`);
  }
  const totalDataBytes = packed.entries.reduce((sum, entry) => sum + entry.data.length, 0);
  return { packed, totalDataBytes };
}

describe("SE09 default limits (production contract)", () => {
  it("keeps the M2-02 archive caps and adds name/SVG caps", () => {
    expect(ARCHIVE_LIMITS.maxTotalBytes).toBe(100 * 1024 * 1024);
    expect(ARCHIVE_LIMITS.maxEntries).toBe(1000);
    expect(ARCHIVE_LIMITS.maxDepth).toBe(16);
    expect(ARCHIVE_LIMITS.maxNameBytes).toBe(1024);
    expect(SVG_LIMITS.maxBytes).toBe(2 * 1024 * 1024);
    expect(SVG_LIMITS.maxDepth).toBe(64);
    expect(SVG_LIMITS.maxElements).toBe(20000);
  });
});

describe("SE09 archive boundaries", () => {
  it("Acceptance: valid archive exactly at the size limit passes; one byte above fails before write", async () => {
    const { packed, totalDataBytes } = await buildValidArchive(2048);

    const atLimit = await unpackArchiveBytes(packed.bytes!, {
      limits: { maxTotalBytes: totalDataBytes },
    });
    expect(atLimit.ok).toBe(true);

    const above = await unpackArchiveBytes(packed.bytes!, {
      limits: { maxTotalBytes: totalDataBytes - 1 },
    });
    expect(above.ok).toBe(false);
    expect(above.errors.some((e) => e.includes("maximum size"))).toBe(true);
    expect(above.archive).toBeUndefined();
    expect(above.entries).toBeUndefined();
  });

  it("Acceptance: entry count exactly at the limit passes; one above fails", async () => {
    const { packed } = await buildValidArchive(64);
    const entryCount = packed.entries!.length; // manifest + document + 1 asset

    const atLimit = decodeArchiveBytes(packed.bytes!, { limits: { maxEntries: entryCount } });
    expect(atLimit.ok).toBe(true);
    expect(atLimit.entries).toHaveLength(entryCount);

    const above = decodeArchiveBytes(packed.bytes!, { limits: { maxEntries: entryCount - 1 } });
    expect(above.ok).toBe(false);
    expect(above.errors.some((e) => e.includes("maximum entry count"))).toBe(true);
    expect(above.entries).toEqual([]);
  });

  it("Acceptance: depth exactly at the limit passes; one level above fails", () => {
    const atLimitName = `${Array.from({ length: 15 }, (_, i) => `d${i}`).join("/")}/file`;
    const atLimit = decodeArchiveBytes(
      encodeArchiveBytes([{ name: atLimitName, data: enc.encode("x") }]),
    );
    expect(atLimit.ok).toBe(true);

    const aboveName = `${Array.from({ length: 16 }, (_, i) => `d${i}`).join("/")}/file`;
    const above = decodeArchiveBytes(encodeArchiveBytes([{ name: aboveName, data: enc.encode("x") }]));
    expect(above.ok).toBe(false);
    expect(above.errors.some((e) => e.includes("maximum depth"))).toBe(true);
  });

  it("Acceptance: entry name exactly at the byte limit passes; one byte above fails", () => {
    const atLimitName = `assets/${"n".repeat(1024 - "assets/".length)}`;
    const atLimit = decodeArchiveBytes(encodeArchiveBytes([{ name: atLimitName, data: enc.encode("x") }]));
    expect(atLimit.ok).toBe(true);

    const aboveName = `assets/${"n".repeat(1025 - "assets/".length)}`;
    const above = decodeArchiveBytes(encodeArchiveBytes([{ name: aboveName, data: enc.encode("x") }]));
    expect(above.ok).toBe(false);
    expect(above.errors.some((e) => e.includes("maximum length"))).toBe(true);
  });

  it("Negative test: path conflict after NFC normalization invalidates the whole package", async () => {
    const nfc = "assets/caf\u00e9"; // é as one code point
    const nfd = "assets/cafe\u0301"; // e + combining acute
    expect(nfc).not.toBe(nfd);
    expect(nfc.normalize("NFC")).toBe(nfd.normalize("NFC"));

    const entries: ArchiveEntry[] = [
      { name: "manifest.json", data: enc.encode(JSON.stringify({ assets: {} })) },
      { name: "document.json", data: enc.encode(JSON.stringify({})) },
      { name: nfc, data: enc.encode("a") },
      { name: nfd, data: enc.encode("b") },
    ];
    const result = await unpackArchive(entries);
    expect(result.ok).toBe(false);
    expect(result.errors.some((e) => e.includes("Path conflict after normalization"))).toBe(true);
    expect(result.archive).toBeUndefined();

    // Same conflict through the byte container (raw names differ, so decode
    // passes; unpack must invalidate the package).
    const viaBytes = await unpackArchiveBytes(encodeArchiveBytes(entries));
    expect(viaBytes.ok).toBe(false);
    expect(viaBytes.errors.some((e) => e.includes("Path conflict after normalization"))).toBe(true);
  });

  it("Negative test: traversal entries still invalidate the package", async () => {
    const entries: ArchiveEntry[] = [
      { name: "manifest.json", data: enc.encode(JSON.stringify({ assets: {} })) },
      { name: "document.json", data: enc.encode(JSON.stringify({})) },
      { name: "assets/../../etc/passwd", data: enc.encode("evil") },
    ];
    const result = await unpackArchive(entries);
    expect(result.ok).toBe(false);
    expect(result.errors.some((e) => e.includes("traversal") || e.includes("Unsafe"))).toBe(true);
  });

  it("Acceptance: parse time budget stops runaway input deterministically", async () => {
    const { packed } = await buildValidArchive(64);
    let clock = 0;
    const budget = { budgetMs: 10, now: () => (clock += 20) };
    const result = await unpackArchiveBytes(packed.bytes!, { budget });
    expect(result.ok).toBe(false);
    expect(result.errors.some((e) => e.includes("time budget"))).toBe(true);

    const decoded = decodeArchiveBytes(packed.bytes!, { budget: { budgetMs: 10, now: () => (clock += 20) } });
    expect(decoded.ok).toBe(false);
    expect(decoded.errors.some((e) => e.includes("time budget"))).toBe(true);
  });

  it("Acceptance: rejected archive never reaches the write step (import guard)", async () => {
    const { packed, totalDataBytes } = await buildValidArchive(512);
    const writes: string[] = [];
    const importGuard = async (bytes: Uint8Array, maxTotalBytes: number) => {
      const result = await unpackArchiveBytes(bytes, { limits: { maxTotalBytes } });
      if (!result.ok) return { committed: false, errors: result.errors };
      for (const entry of result.entries ?? []) writes.push(entry.name);
      return { committed: true, errors: [] };
    };

    const rejected = await importGuard(packed.bytes!, totalDataBytes - 1);
    expect(rejected.committed).toBe(false);
    expect(writes).toEqual([]);

    const accepted = await importGuard(packed.bytes!, totalDataBytes);
    expect(accepted.committed).toBe(true);
    expect(writes.length).toBeGreaterThan(0);
  });
});

describe("SE09 SVG boundaries", () => {
  const SVG_OPEN = '<svg xmlns="http://www.w3.org/2000/svg">';
  const SVG_CLOSE = "</svg>";

  function svgOfSize(bytes: number): string {
    const base = `${SVG_OPEN}${SVG_CLOSE}`;
    const baseBytes = enc.encode(base).byteLength;
    const pad = bytes - baseBytes;
    if (pad < 0) throw new Error("size too small");
    // Comment inside the root element pads to the exact byte size.
    const comment = `<!--${"p".repeat(Math.max(0, pad - 7))}-->`;
    const svg = `${SVG_OPEN}${comment}${SVG_CLOSE}`;
    const actual = enc.encode(svg).byteLength;
    if (actual !== bytes) throw new Error(`padding mismatch: ${actual} != ${bytes}`);
    return svg;
  }

  it("Acceptance: SVG exactly at the size limit passes; one byte above is rejected", () => {
    const limit = 200;
    const atLimit = sanitizeSvg(svgOfSize(limit), { limits: { maxBytes: limit } });
    expect(atLimit.svg.length).toBeGreaterThan(0);
    expect(atLimit.diagnostics.some((d) => d.severity === "unsupported")).toBe(false);

    const above = sanitizeSvg(svgOfSize(limit + 1), { limits: { maxBytes: limit } });
    expect(above.svg).toBe("");
    expect(above.diagnostics.some((d) => d.severity === "unsupported" && d.message.includes("maximum size"))).toBe(true);
  });

  it("Acceptance: nesting exactly at the depth limit passes; one level above is rejected", () => {
    const limit = 4; // svg root counts as depth 1
    const atLimit = `${SVG_OPEN}${"<g>".repeat(limit - 1)}<rect/>${"</g>".repeat(limit - 1)}${SVG_CLOSE}`;
    const ok = sanitizeSvg(atLimit, { limits: { maxDepth: limit } });
    expect(ok.svg.length).toBeGreaterThan(0);
    expect(ok.diagnostics.some((d) => d.message.includes("nesting depth"))).toBe(false);

    const above = `${SVG_OPEN}${"<g>".repeat(limit)}<rect/>${"</g>".repeat(limit)}${SVG_CLOSE}`;
    const rejected = sanitizeSvg(above, { limits: { maxDepth: limit } });
    expect(rejected.svg).toBe("");
    expect(rejected.diagnostics.some((d) => d.severity === "unsupported" && d.message.includes("nesting depth"))).toBe(true);
  });

  it("Acceptance: element count exactly at the limit passes; one above is rejected", () => {
    const limit = 5; // svg + 4 rects
    const atLimit = `${SVG_OPEN}${"<rect/>".repeat(limit - 1)}${SVG_CLOSE}`;
    const ok = sanitizeSvg(atLimit, { limits: { maxElements: limit } });
    expect(ok.svg.length).toBeGreaterThan(0);

    const above = `${SVG_OPEN}${"<rect/>".repeat(limit)}${SVG_CLOSE}`;
    const rejected = sanitizeSvg(above, { limits: { maxElements: limit } });
    expect(rejected.svg).toBe("");
    expect(rejected.diagnostics.some((d) => d.message.includes("element count"))).toBe(true);
  });

  it("Negative test: billion-laughs entity corpus is neutralized, never expanded", () => {
    const corpus =
      '<?xml version="1.0"?>\n' +
      '<!DOCTYPE svg [\n' +
      '  <!ENTITY lol "lol">\n' +
      '  <!ENTITY lol1 "&lol;&lol;&lol;&lol;&lol;&lol;&lol;&lol;&lol;&lol;">\n' +
      '  <!ENTITY lol2 "&lol1;&lol1;&lol1;&lol1;&lol1;&lol1;&lol1;&lol1;&lol1;&lol1;">\n' +
      '  <!ENTITY lol3 "&lol2;&lol2;&lol2;&lol2;&lol2;&lol2;&lol2;&lol2;&lol2;&lol2;">\n' +
      ']>\n' +
      '<svg xmlns="http://www.w3.org/2000/svg">&lol3;</svg>';
    const result = sanitizeSvg(corpus);
    expect(result.diagnostics.some((d) => d.message.includes("DOCTYPE"))).toBe(true);
    expect(result.diagnostics.some((d) => d.message.includes("ENTITY"))).toBe(true);
    expect(result.svg).not.toContain("<!ENTITY");
    expect(result.svg).not.toContain("<!DOCTYPE");
    // No expansion happens: output stays bounded by the input size.
    expect(result.svg.length).toBeLessThanOrEqual(corpus.length);
  });

  it("SVG parse time budget stops wide input deterministically", () => {
    // Wide (not deep) corpus so the budget check fires before depth/element caps.
    const wide = `${SVG_OPEN}${"<rect/>".repeat(400)}${SVG_CLOSE}`;
    let clock = 0;
    const result = sanitizeSvg(wide, { budget: { budgetMs: 5, now: () => (clock += 10) } });
    expect(result.svg).toBe("");
    expect(result.diagnostics.some((d) => d.message.includes("time budget"))).toBe(true);
  });

  it("resource measurements at 1 MB scale (logged for evidence)", async () => {
    const { packed, totalDataBytes } = await buildValidArchive(1024 * 1024);
    const measurements: Record<string, unknown> = { archiveTotalDataBytes: totalDataBytes };

    let start = performance.now();
    const ok = await unpackArchiveBytes(packed.bytes!);
    measurements.unpackValid1MB_ms = Math.round((performance.now() - start) * 100) / 100;
    expect(ok.ok).toBe(true);

    start = performance.now();
    const rejected = await unpackArchiveBytes(packed.bytes!, {
      limits: { maxTotalBytes: totalDataBytes - 1 },
    });
    measurements.rejectOversize1MB_ms = Math.round((performance.now() - start) * 100) / 100;
    expect(rejected.ok).toBe(false);

    const deepSvg = `${SVG_OPEN}${"<g>".repeat(5000)}${"</g>".repeat(5000)}${SVG_CLOSE}`;
    start = performance.now();
    const deepResult = sanitizeSvg(deepSvg);
    measurements.rejectDeepSvg5000_ms = Math.round((performance.now() - start) * 100) / 100;
    measurements.deepSvgInputBytes = enc.encode(deepSvg).byteLength;
    expect(deepResult.svg).toBe("");

    console.log(`[se09-measurements] ${JSON.stringify(measurements)}`);
  });
});
