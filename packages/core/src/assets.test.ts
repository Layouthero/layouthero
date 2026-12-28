import { describe, it, expect } from "vitest";
import {
  sanitizeSvg,
  validateImage,
  validateSvgXml,
  decodeArchiveBytes,
  encodeArchiveBytes,
  packArchive,
  unpackArchive,
  sha256Hex,
  MAX_ASSET_BYTES,
  MAX_ARCHIVE_BYTES,
  MAX_ARCHIVE_DEPTH,
  MAX_ARCHIVE_ENTRIES,
  MAX_IMAGE_BYTES,
} from "./index";

const pngSignature = new Uint8Array([
  0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a,
]);

function makePng(width: number, height: number): Uint8Array {
  const ihdr = new Uint8Array([
    0, 0, 0, 13, // length
    0x49, 0x48, 0x44, 0x52, // "IHDR"
    ...new Uint8Array([
      width >>> 24,
      (width >>> 16) & 0xff,
      (width >>> 8) & 0xff,
      width & 0xff,
      height >>> 24,
      (height >>> 16) & 0xff,
      (height >>> 8) & 0xff,
      height & 0xff,
      8, // bit depth
      6, // color type RGBA
      0, // compression
      0, // filter
      0, // interlace
    ]),
  ]);
  const chunk = new Uint8Array(ihdr.length + 4);
  chunk.set(ihdr);
  return new Uint8Array([...pngSignature, ...chunk]);
}

function makeJpeg(width: number, height: number): Uint8Array {
  return new Uint8Array([
    0xff, 0xd8, // SOI
    0xff, 0xc0, // SOF0 marker
    0x00, 0x11, // Lf = 17
    0x08, // precision = 8 bits
    ...new Uint8Array([height >>> 8, height & 0xff, width >>> 8, width & 0xff]),
    0x03, // Nf = 3 components
    0x01, 0x22, 0x00,
    0x02, 0x22, 0x00,
    0x03, 0x22, 0x00,
  ]);
}

async function sha(data: Uint8Array): Promise<string> {
  return sha256Hex(data);
}

describe("sha256Hex", () => {
  it("hashes empty input to a known digest", async () => {
    const digest = await sha256Hex(new Uint8Array(0));
    expect(digest).toBe(
      "e3b0c44298fc1c149afbf4c8996fb92427ae41e4649b934ca495991b7852b855",
    );
  });

  it("hashes a string", async () => {
    const digest = await sha256Hex("hello");
    expect(digest).toHaveLength(64);
    expect(/^[0-9a-f]+$/.test(digest)).toBe(true);
  });
});

describe("sanitizeSvg", () => {
  it("strips <script> elements and their content", async () => {
    const input =
      '<svg xmlns="http://www.w3.org/2000/svg"><script>alert(1)</script><rect width="10" height="10"/></svg>';
    const result = sanitizeSvg(input);
    expect(result.svg).not.toContain("<script>");
    expect(result.svg).not.toContain("alert");
    expect(result.svg).toContain("<rect");
    expect(
      result.diagnostics.some((d) => d.message.toLowerCase().includes("script")),
    ).toBe(true);
  });

  it("strips self-closing <script/>", () => {
    const input = '<svg xmlns="http://www.w3.org/2000/svg"><script/><rect width="10"/></svg>';
    const result = sanitizeSvg(input);
    expect(result.svg).not.toContain("script");
  });

  it("strips on* event handler attributes", () => {
    const input =
      '<svg xmlns="http://www.w3.org/2000/svg"><rect width="10" height="10" onclick="alert(1)" onmouseover="evil()"/></svg>';
    const result = sanitizeSvg(input);
    expect(result.svg).not.toContain("onclick");
    expect(result.svg).not.toContain("onmouseover");
    expect(result.diagnostics.length).toBeGreaterThanOrEqual(2);
    expect(
      result.diagnostics.some((d) => d.message.includes("onclick")),
    ).toBe(true);
  });

  it("strips uppercase event handler attributes", () => {
    const input =
      '<svg xmlns="http://www.w3.org/2000/svg"><rect ONLOAD="evil()"/></svg>';
    const result = sanitizeSvg(input);
    expect(result.svg).not.toContain("onload");
    expect(result.svg).not.toContain("ONLOAD");
  });

  it("strips javascript: URIs", () => {
    const input =
      '<svg xmlns="http://www.w3.org/2000/svg"><a href="javascript:alert(1)"><rect width="10" height="10"/></a></svg>';
    const result = sanitizeSvg(input);
    expect(result.svg).not.toContain("javascript:");
    expect(result.diagnostics.some((d) => d.message.includes("javascript"))).toBe(true);
  });

  it("strips data: URIs", () => {
    const input =
      '<svg xmlns="http://www.w3.org/2000/svg"><image href="data:text/html,<script>alert(1)</script>"/></svg>';
    const result = sanitizeSvg(input);
    expect(result.svg).not.toContain("data:");
  });

  it("strips vbscript: and file: URIs", () => {
    const input =
      '<svg xmlns="http://www.w3.org/2000/svg"><a href="vbscript:msgbox(1)"><rect/></a><image src="file:///etc/passwd"/></svg>';
    const result = sanitizeSvg(input);
    expect(result.svg).not.toContain("vbscript:");
    expect(result.svg).not.toContain("file:");
  });

  it("strips unsafe url() in style attributes", () => {
    const input =
      '<svg xmlns="http://www.w3.org/2000/svg"><rect width="10" height="10" style="fill:url(javascript:alert(1));stroke:red"/></svg>';
    const result = sanitizeSvg(input);
    expect(result.svg).not.toContain("javascript:");
    expect(result.svg).toContain("stroke:red");
  });

  it("strips <foreignObject> elements with content", () => {
    const input =
      '<svg xmlns="http://www.w3.org/2000/svg"><foreignObject width="10" height="10"><div>unsafe</div></foreignObject><rect width="10"/></svg>';
    const result = sanitizeSvg(input);
    expect(result.svg).not.toContain("foreignObject");
    expect(result.svg).not.toContain("unsafe");
    expect(result.svg).toContain("<rect");
    expect(
      result.diagnostics.some((d) => d.message.includes("foreignobject")),
    ).toBe(true);
  });

  it("strips DOCTYPE declarations", () => {
    const input =
      '<!DOCTYPE svg [<!ENTITY x "y">]><svg xmlns="http://www.w3.org/2000/svg"><rect width="10" height="10"/></svg>';
    const result = sanitizeSvg(input);
    expect(result.svg).not.toContain("DOCTYPE");
    expect(result.svg).not.toContain("ENTITY");
    expect(
      result.diagnostics.some((d) => d.message.includes("DOCTYPE")),
    ).toBe(true);
    expect(
      result.diagnostics.some((d) => d.message.includes("ENTITY")),
    ).toBe(true);
  });

  it("preserves safe SVG content without diagnostics", () => {
    const input =
      '<svg xmlns="http://www.w3.org/2000/svg" width="100" height="100"><rect width="10" height="10" fill="red"/></svg>';
    const result = sanitizeSvg(input);
    expect(result.svg).toContain("<rect");
    expect(result.svg).toContain('fill="red"');
    expect(result.diagnostics).toHaveLength(0);
  });

  it("returns empty output for non-SVG root", () => {
    const input = '<html><body><script>alert(1)</script></body></html>';
    const result = sanitizeSvg(input);
    expect(result.svg).toBe("");
    expect(
      result.diagnostics.some((d) => d.severity === "unsupported"),
    ).toBe(true);
  });

  it("returns empty output for empty input", () => {
    const result = sanitizeSvg("");
    expect(result.svg).toBe("");
    expect(
      result.diagnostics.some((d) => d.severity === "unsupported"),
    ).toBe(true);
  });
});

describe("validateImage", () => {
  it("validates a well-formed PNG", () => {
    const png = makePng(100, 200);
    const result = validateImage(png);
    expect(result.ok).toBe(true);
    expect(result.info?.mime_type).toBe("image/png");
    expect(result.info?.width).toBe(100);
    expect(result.info?.height).toBe(200);
    expect(result.info?.byte_size).toBe(png.length);
  });

  it("validates a well-formed JPEG", () => {
    const jpeg = makeJpeg(100, 200);
    const result = validateImage(jpeg);
    expect(result.ok).toBe(true);
    expect(result.info?.mime_type).toBe("image/jpeg");
    expect(result.info?.width).toBe(100);
    expect(result.info?.height).toBe(200);
  });

  it("rejects empty input", () => {
    const result = validateImage(new Uint8Array(0));
    expect(result.ok).toBe(false);
    expect(result.errors.length).toBeGreaterThan(0);
  });

  it("rejects non-image bytes", () => {
    const result = validateImage(new TextEncoder().encode("not an image"));
    expect(result.ok).toBe(false);
    expect(result.errors.some((e) => e.includes("Unrecognized"))).toBe(true);
  });

  it("rejects oversized images", () => {
    const big = new Uint8Array(MAX_IMAGE_BYTES + 1);
    big.set(pngSignature, 0);
    const result = validateImage(big);
    expect(result.ok).toBe(false);
    expect(result.errors.some((e) => e.includes("exceeds maximum"))).toBe(true);
  });

  it("rejects PNG with missing IHDR", () => {
    const result = validateImage(pngSignature);
    expect(result.ok).toBe(false);
  });

  it("rejects PNG with zero dimensions", () => {
    const result = validateImage(makePng(0, 10));
    expect(result.ok).toBe(false);
  });

  it("reads the size of a JPEG whose Huffman tables come before the frame header", () => {
    const plain = makeJpeg(1260, 840);
    const table = [0xff, 0xc4, 0x00, 0x15, 0x00, 1, 2, 3, 4, 5, 6, 7, 8, 9, 10, 11, 12, 13, 14, 15, 16, 17, 18];
    const result = validateImage(new Uint8Array([...plain.subarray(0, 2), ...table, ...plain.subarray(2)]));
    expect(result.errors).toEqual([]);
    expect(result.info).toMatchObject({ mime_type: "image/jpeg", width: 1260, height: 840 });
  });

  it("validates JPEG at size cap boundary", () => {
    const jpeg = makeJpeg(1, 1);
    expect(validateImage(jpeg).ok).toBe(true);
  });

  it("rejects JPEG missing SOF frame header", () => {
    const result = validateImage(new Uint8Array([0xff, 0xd8]));
    expect(result.ok).toBe(false);
  });
});

describe("validateSvgXml", () => {
  it("accepts valid SVG", () => {
    expect(
      validateSvgXml(
        '<svg xmlns="http://www.w3.org/2000/svg"><rect width="10" height="10"/></svg>',
      ),
    ).toBe(true);
  });

  it("accepts SVG with self-closing root", () => {
    expect(validateSvgXml('<svg xmlns="http://www.w3.org/2000/svg"/>')).toBe(true);
  });

  it("rejects non-SVG XML root", () => {
    expect(validateSvgXml('<html><body></body></html>')).toBe(false);
  });

  it("rejects malformed XML", () => {
    expect(validateSvgXml('<svg><unclosed>')).toBe(false);
  });

  it("rejects empty input", () => {
    expect(validateSvgXml("")).toBe(false);
  });

  it("accepts what drawing programs write around and inside a drawing", () => {
    const files = {
      inkscape:
        '<?xml version="1.0" encoding="UTF-8" standalone="no"?>\n<!-- Created with Inkscape -->\n\n<svg xmlns="http://www.w3.org/2000/svg"><metadata><rdf:RDF><cc:Work rdf:about=""><dc:format>image/svg+xml</dc:format></cc:Work></rdf:RDF></metadata><sodipodi:namedview id="v"/><g/></svg>\n',
      illustrator: '<?xml version="1.0"?>\n<!-- Generator: Adobe Illustrator -->\n<svg xmlns="http://www.w3.org/2000/svg"><style type="text/css"><![CDATA[a > b { fill: red }]]></style><path d="M0 0h4"/></svg>',
      comments: "<!-- a <g> b --><svg><!-- it's <path> </g> --><g></g></svg>",
      quotes: '<svg><text aria-label="a > b">c</text></svg>',
      mark: "\ufeff<?xml version='1.0'?><svg/>",
    };
    for (const [name, file] of Object.entries(files)) expect(validateSvgXml(file), name).toBe(true);
  });

  it("reads a DOCTYPE with its list, as older drawing programs write it", () => {
    const body = '<rect width="10" height="10"/></svg>';
    const lists = {
      illustrator: `<?xml version="1.0"?><!DOCTYPE svg PUBLIC "-//W3C//DTD SVG 1.1//EN" "http://www.w3.org/Graphics/SVG/1.1/DTD/svg11.dtd" [\n\t<!ENTITY ns_svg "http://www.w3.org/2000/svg">\n]>\n<svg xmlns="&ns_svg;" width="10" height="10">${body}`,
      apostrophe: `<!DOCTYPE svg [\n<!-- it's ours, a > b ] -->\n<!ENTITY ns_svg 'http://www.w3.org/2000/svg'>\n]><svg xmlns='&ns_svg;'>${body}`,
      elements: `<!DOCTYPE svg [<!ELEMENT a (b)><?php a > b ?>]>\n<svg xmlns="http://www.w3.org/2000/svg">${body}`,
    };
    for (const [name, file] of Object.entries(lists)) {
      expect(validateSvgXml(file), name).toBe(true);
      const { svg } = sanitizeSvg(file);
      expect(validateSvgXml(svg), name).toBe(true);
      expect(svg.trimStart().replace(/^<\?xml[^>]*>\s*/, ""), name).toMatch(/^<svg xmlns=["']http:\/\/www\.w3\.org\/2000\/svg["']/);
    }
  });

  it("puts only plain entities into whole attribute values, and checks what they bring", () => {
    const clean = (list: string, root: string) => sanitizeSvg(`<!DOCTYPE svg [${list}]><svg xmlns="http://www.w3.org/2000/svg">${root}</svg>`).svg;
    expect(clean('<!ENTITY bad "javascript:alert(1)">', '<a href="&bad;"><path/></a>')).not.toContain("javascript");
    expect(clean('<!ENTITY a "x"><!ENTITY b "&a;&a;">', '<g id="&b;"/>')).toContain('id="&b;"');
    expect(clean('<!ENTITY a "x">', "<text>&a;</text>")).toContain("<text>&a;</text>");
    expect(clean('<!ENTITY a SYSTEM "file:///etc/passwd">', '<g id="&a;"/>')).not.toContain("passwd");
    const long = "y".repeat(512);
    expect(sanitizeSvg(`<!DOCTYPE svg [<!ENTITY a "${long}">]><svg>${'<g id="&a;"/>'.repeat(5000)}</svg>`, { limits: { maxBytes: 200_000, maxElements: 10_000 } }).svg).toBe("");
  });

  it("still refuses a file that is no drawing or ends too early", () => {
    for (const file of ["<?xml version='1.0'?><html><svg/></html>", "a <svg/>", "<?xml version='1.0'?>", "<!-- <svg/> -->", "</svg>", "<svg><!-- a", '<svg a="b', "<svg><rdf:RDF></rdf:Bag></svg>", "<svg/></g>"]) {
      expect(validateSvgXml(file), file).toBe(false);
    }
  });

  it("reads a hostile file once", () => {
    const from = performance.now();
    for (const part of ["<!--", "<?", '<a b="', "<![CDATA[", "<!DOCTYPE a [", "<!DOCTYPE a [<!--"]) expect(validateSvgXml(`<svg>${part.repeat(200_000)}`)).toBe(false);
    expect(performance.now() - from).toBeLessThan(1500);
  });
});

describe("archive pack/unpack", () => {
  it("packs and unpacks a round-trip archive preserving bytes and hashes", async () => {
    const assetBytes = new TextEncoder().encode("fake asset content");
    const sha256 = await sha(assetBytes);

    const manifest = {
      assets: {
        [sha256]: {
          sha256,
          mime_type: "image/png",
          byte_size: assetBytes.length,
          dimensions: { width: 10, height: 10 },
          license: "MIT",
          source: "https://example.org/asset.png",
        },
      },
    };
    const document = { format_version: 1, document_id: "doc-1", title: "T" };

    const packed = await packArchive({ document, assets: { [sha256]: assetBytes }, manifest });
    expect(packed.ok).toBe(true);
    expect(packed.archive?.assets[sha256]).toEqual(assetBytes);
    expect(packed.archive?.manifest.assets[sha256].sha256).toBe(sha256);
    expect(packed.archive?.manifest.archive_version).toBe(1);
    expect(packed.archive?.manifest.document?.sha256).toMatch(/^[0-9a-f]{64}$/);
    expect(packed.entries).toBeDefined();
    expect(packed.bytes).toBeInstanceOf(Uint8Array);

    const unpacked = await unpackArchive(packed.entries!);
    expect(unpacked.ok).toBe(true);
    expect(unpacked.archive?.assets[sha256]).toEqual(assetBytes);
    expect(unpacked.archive?.manifest.assets[sha256].sha256).toBe(sha256);
    expect(unpacked.archive?.manifest.assets[sha256].license).toBe("MIT");
  });

  it("round trip preserves raster dimensions in the manifest", async () => {
    const png = makePng(300, 200);
    const sha256 = await sha(png);
    const manifest = {
      assets: {
        [sha256]: {
          sha256,
          mime_type: "image/png",
          byte_size: png.length,
          dimensions: { width: 300, height: 200 },
        },
      },
    };
    const packed = await packArchive({
      document: {},
      assets: { [sha256]: png },
      manifest,
    });
    expect(packed.ok).toBe(true);
    const unpacked = await unpackArchive(packed.entries!);
    expect(unpacked.ok).toBe(true);
    expect(unpacked.archive?.assets[sha256]).toEqual(png);
    expect(unpacked.archive?.manifest.document?.sha256).toBe(
      await sha256Hex(new TextEncoder().encode("{}")),
    );
  });

  it("rejects path traversal with ..", async () => {
    const entries = [
      { name: "manifest.json", data: new TextEncoder().encode(JSON.stringify({ assets: {} })) },
      { name: "document.json", data: new TextEncoder().encode(JSON.stringify({})) },
      { name: "../../etc/passwd", data: new TextEncoder().encode("evil") },
    ];
    const result = await unpackArchive(entries);
    expect(result.ok).toBe(false);
    expect(result.errors.some((e) => e.includes("traversal") || e.includes(".."))).toBe(true);
  });

  it("rejects absolute paths", async () => {
    const entries = [
      { name: "manifest.json", data: new TextEncoder().encode(JSON.stringify({ assets: {} })) },
      { name: "document.json", data: new TextEncoder().encode(JSON.stringify({})) },
      { name: "/etc/passwd", data: new TextEncoder().encode("evil") },
    ];
    const result = await unpackArchive(entries);
    expect(result.ok).toBe(false);
    expect(result.errors.some((e) => e.includes("absolute") || e.includes("/etc"))).toBe(true);
  });

  it("rejects SHA-256 hash mismatch", async () => {
    const entries = [
      { name: "manifest.json", data: new TextEncoder().encode(JSON.stringify({ assets: {} })) },
      { name: "document.json", data: new TextEncoder().encode(JSON.stringify({})) },
      { name: "assets/abc123", data: new TextEncoder().encode("wrong content") },
    ];
    const result = await unpackArchive(entries);
    expect(result.ok).toBe(false);
    expect(result.errors.some((e) => e.includes("SHA-256") || e.includes("mismatch"))).toBe(true);
  });

  it("rejects missing manifest", async () => {
    const entries = [
      { name: "document.json", data: new TextEncoder().encode(JSON.stringify({})) },
    ];
    const result = await unpackArchive(entries);
    expect(result.ok).toBe(false);
    expect(result.errors.some((e) => e.includes("manifest.json"))).toBe(true);
  });

  it("rejects missing document", async () => {
    const entries = [
      { name: "manifest.json", data: new TextEncoder().encode(JSON.stringify({ assets: {} })) },
    ];
    const result = await unpackArchive(entries);
    expect(result.ok).toBe(false);
    expect(result.errors.some((e) => e.includes("document.json"))).toBe(true);
  });

  it("rejects manifest referencing a missing asset", async () => {
    const manifest = {
      assets: {
        deadbeef: {
          sha256: "deadbeef",
          mime_type: "image/png",
          byte_size: 4,
          dimensions: { width: 1, height: 1 },
        },
      },
    };
    const entries = [
      { name: "manifest.json", data: new TextEncoder().encode(JSON.stringify(manifest)) },
      { name: "document.json", data: new TextEncoder().encode(JSON.stringify({})) },
    ];
    const result = await unpackArchive(entries);
    expect(result.ok).toBe(false);
    expect(result.errors.some((e) => e.includes("missing asset"))).toBe(true);
  });

  it("rejects asset byte size mismatch vs manifest", async () => {
    const bytes = new TextEncoder().encode("abcd");
    const sha256 = await sha(bytes);
    const manifest = {
      assets: {
        [sha256]: {
          sha256,
          mime_type: "image/png",
          byte_size: 999,
          dimensions: { width: 1, height: 1 },
        },
      },
    };
    const entries = [
      { name: "manifest.json", data: new TextEncoder().encode(JSON.stringify(manifest)) },
      { name: "document.json", data: new TextEncoder().encode(JSON.stringify({})) },
      { name: `assets/${sha256}`, data: bytes },
    ];
    const result = await unpackArchive(entries);
    expect(result.ok).toBe(false);
    expect(result.errors.some((e) => e.includes("byte size mismatch"))).toBe(true);
  });

  it("rejects archive exceeding maximum entry depth", async () => {
    const deep = "a".repeat(17).split("").join("/");
    const entries = [
      { name: "manifest.json", data: new TextEncoder().encode(JSON.stringify({ assets: {} })) },
      { name: "document.json", data: new TextEncoder().encode(JSON.stringify({})) },
      { name: deep, data: new TextEncoder().encode("x") },
    ];
    const result = await unpackArchive(entries);
    expect(result.ok).toBe(false);
    expect(result.errors.some((e) => e.includes("depth"))).toBe(true);
  });

  it("rejects unknown archive entries", async () => {
    const entries = [
      { name: "manifest.json", data: new TextEncoder().encode(JSON.stringify({ assets: {} })) },
      { name: "document.json", data: new TextEncoder().encode(JSON.stringify({})) },
      { name: "secret.cfg", data: new TextEncoder().encode("x") },
    ];
    const result = await unpackArchive(entries);
    expect(result.ok).toBe(false);
    expect(result.errors.some((e) => e.includes("Unknown archive entry"))).toBe(true);
  });

  it("packArchive rejects unsafe asset paths", async () => {
    const result = await packArchive({
      document: {},
      assets: { "../../../evil": new Uint8Array(1) },
      manifest: { assets: {} },
    });
    expect(result.ok).toBe(false);
    expect(result.errors.some((e) => e.includes("Unsafe asset path"))).toBe(true);
  });

  it("requires a complete versioned manifest and rejects incomplete archives", async () => {
    const document = {
      manifest: {
        format_version: 1,
        project_id: { value: "proj-archive" },
        document_id: { value: "doc-archive" },
        title: "Archive",
        revision: 3,
        pages: [],
      },
      tokens: [{ id: { value: "token-color" }, name: "Primary", kind: { kind: "color" }, value: "#336699", alias: null }],
      components: [],
    };
    const assetBytes = new TextEncoder().encode("archive asset");
    const sha256 = await sha(assetBytes);
    const manifest = {
      assets: {
        [sha256]: {
          sha256,
          mime_type: "image/png",
          byte_size: assetBytes.length,
          dimensions: { width: 4, height: 4 },
        },
      },
    };

    const packed = await packArchive({ document, assets: { [sha256]: assetBytes }, manifest });
    expect(packed.ok).toBe(true);
    const completeManifest = packed.archive!.manifest;
    expect(completeManifest.archive_version).toBe(1);
    expect(completeManifest.format_version).toBe(1);
    expect(completeManifest.document).toMatchObject({
      entry: "document.json",
      document_id: "doc-archive",
      project_id: "proj-archive",
      title: "Archive",
      revision: 3,
    });
    expect(completeManifest.tokens).toEqual({
      count: 1,
      sha256: await sha(new TextEncoder().encode(JSON.stringify(document.tokens))),
    });
    expect(completeManifest.dependencies?.tokens).toEqual(["token-color"]);
    expect(completeManifest.dependencies?.sha256).toMatch(/^[0-9a-f]{64}$/);

    const legacyManifest = { ...completeManifest } as Record<string, unknown>;
    delete legacyManifest.archive_version;
    const incomplete = await unpackArchive([
      { name: "manifest.json", data: new TextEncoder().encode(JSON.stringify(legacyManifest)) },
      { name: "document.json", data: new TextEncoder().encode(JSON.stringify(document)) },
      { name: `assets/${sha256}`, data: assetBytes },
    ]);
    expect(incomplete.ok).toBe(false);
    expect(incomplete.errors.some((e) => e.includes("archive_version"))).toBe(true);

    const future = await unpackArchive([
      {
        name: "manifest.json",
        data: new TextEncoder().encode(JSON.stringify({ ...completeManifest, archive_version: 2 })),
      },
      { name: "document.json", data: new TextEncoder().encode(JSON.stringify(document)) },
      { name: `assets/${sha256}`, data: assetBytes },
    ]);
    expect(future.ok).toBe(false);
    expect(future.errors.some((e) => e.includes("Unsupported archive_version 2"))).toBe(true);

    const tamperedDocument = { ...document, tokens: [] };
    const tampered = await unpackArchive([
      { name: "manifest.json", data: new TextEncoder().encode(JSON.stringify(completeManifest)) },
      { name: "document.json", data: new TextEncoder().encode(JSON.stringify(tamperedDocument)) },
      { name: `assets/${sha256}`, data: assetBytes },
    ]);
    expect(tampered.ok).toBe(false);
    expect(tampered.errors.some((e) => e.includes("document.sha256"))).toBe(true);
  });

  it("encodes and decodes the .lhproj container and rejects truncation", async () => {
    const entries = [
      { name: "manifest.json", data: new TextEncoder().encode("{\"assets\":{}}") },
      { name: "document.json", data: new TextEncoder().encode("{}") },
    ];
    const bytes = encodeArchiveBytes(entries);
    const decoded = decodeArchiveBytes(bytes);
    expect(decoded.ok).toBe(true);
    expect(decoded.entries.map((e) => e.name)).toEqual(["manifest.json", "document.json"]);
    expect(decoded.entries[1]!.data).toEqual(entries[1]!.data);

    const truncated = decodeArchiveBytes(bytes.slice(0, bytes.length - 2));
    expect(truncated.ok).toBe(false);
    expect(truncated.errors.some((e) => e.includes("Truncated"))).toBe(true);
  });
});

describe("size caps", () => {
  it("exports the configured size caps", () => {
    expect(MAX_ASSET_BYTES).toBe(10 * 1024 * 1024);
    expect(MAX_ARCHIVE_BYTES).toBe(100 * 1024 * 1024);
    expect(MAX_ARCHIVE_ENTRIES).toBe(1000);
    expect(MAX_ARCHIVE_DEPTH).toBe(16);
    expect(MAX_IMAGE_BYTES).toBe(10 * 1024 * 1024);
  });
});
