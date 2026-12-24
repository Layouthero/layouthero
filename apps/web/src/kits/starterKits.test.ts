import { describe, expect, it } from "vitest";
import { sha256Hex, validateStrict } from "@layouthero/core";
import {
  EXAMPLE_KITS,
  STARTER_KITS,
  buildStarterKitArchiveEntries,
  instantiateStarterKit,
  inspectKitAssetsAndRecovery,
} from "./starterKits";

describe("M2-05 / C2-04: 3 curated editable starting kits", () => {
  it("provides 3 distinct kits (SaaS, Commerce, Mobile) with strict schema validity and SHA-256 SVG assets", async () => {
    const legacy = STARTER_KITS.filter((k) => k.category !== "Tutorial");
    expect(legacy).toHaveLength(3);
    expect(legacy.map((k) => k.category)).toEqual(["SaaS", "Commerce", "Mobile"]);

    for (const kit of legacy) {
      expect(kit.attribution.length).toBeGreaterThan(0);
      expect(kit.license).toBe("CC0-1.0");
      expect(kit.breakpoints).toEqual([320, 390, 768, 1440]);

      const valid = validateStrict(kit.document);
      expect(valid.ok, `${kit.id}: ${valid.ok ? "" : valid.error.message}`).toBe(true);

      for (const asset of kit.assets) {
        const digest = await sha256Hex(asset.svg);
        expect(digest).toBe(asset.sha256);
      }

      const archive = await buildStarterKitArchiveEntries(kit.id);
      expect(archive.roundtripOk, `${kit.id} .lhproj roundtrip failed: ${archive.errors.join(", ")}`).toBe(true);
    }
  });

  it("GO08 Forma tutorial kit validates without external assets", () => {
    const kit = STARTER_KITS.find((k) => k.id === "kit-go08-forma");
    expect(kit).toBeDefined();
    expect(kit!.assets).toHaveLength(0);
    expect(validateStrict(kit!.document).ok).toBe(true);
    const copy = instantiateStarterKit("kit-go08-forma", "GO08 copy");
    expect(validateStrict(copy).ok).toBe(true);
  });

  it("instantiates fresh IDs on copy while leaving source starter kit immutable", () => {
    const saas = STARTER_KITS[0]!;
    const sourceDocId = saas.document.manifest.document_id.value;
    const sourcePageId = saas.document.manifest.pages[0]!.id.value;
    const sourceNodeIds = saas.document.manifest.pages[0]!.nodes.map((n) => n.id.value);

    const copy = instantiateStarterKit("kit-saas", "My SaaS App");
    expect(copy.manifest.title).toBe("My SaaS App");
    expect(copy.manifest.document_id.value).not.toBe(sourceDocId);
    expect(copy.manifest.pages[0]!.id.value).not.toBe(sourcePageId);
    const copyNodeIds = copy.manifest.pages[0]!.nodes.map((n) => n.id.value);
    for (const id of copyNodeIds) {
      expect(sourceNodeIds).not.toContain(id);
    }
    expect(validateStrict(copy).ok).toBe(true);
    expect(saas.document.manifest.title).toBe("SaaS Analytics Studio");
  });

  it("diagnoses missing assets and recovers editable fallback nodes, and rejects incompatible version", () => {
    const commerce = STARTER_KITS.find((k) => k.id === "kit-commerce")!;
    const emptyAssetSet = new Set<string>();
    const missingResult = inspectKitAssetsAndRecovery(commerce.document, emptyAssetSet);
    expect(missingResult.ok).toBe(false);
    expect(missingResult.diagnostics.some((d) => d.code === "MISSING_ASSET" && d.recoverable)).toBe(true);
    expect(missingResult.recoveredDocument).toBeDefined();
    expect(validateStrict(missingResult.recoveredDocument!).ok).toBe(true);

    const badVersionDoc = structuredClone(commerce.document);
    (badVersionDoc.manifest as { format_version: number }).format_version = 999;
    const versionResult = inspectKitAssetsAndRecovery(badVersionDoc, emptyAssetSet);
    expect(versionResult.ok).toBe(false);
    expect(versionResult.diagnostics[0]?.code).toBe("INCOMPATIBLE_VERSION");
  });

  it("P2-B-03: the examples with pictures of known origin, which survive the project file", async () => {
    expect(EXAMPLE_KITS.map((kit) => kit.id)).toEqual(["example-landing", "example-dashboard", "example-mobile", "example-first"]);
    for (const kit of EXAMPLE_KITS) {
      for (const asset of kit.assets) {
        expect(await sha256Hex(asset.svg)).toBe(asset.sha256);
        expect(asset.license).toBe("CC0-1.0");
      }
      const used = new Set(kit.document.manifest.pages.flatMap((page) => page.nodes.map((node) => node.asset_ref)).filter(Boolean));
      expect([...used].sort()).toEqual(kit.assets.map((asset) => asset.sha256).sort());
      const archive = await buildStarterKitArchiveEntries(kit.id);
      expect(archive.errors, kit.id).toEqual([]);
      expect(archive.roundtripOk, kit.id).toBe(true);
    }
  });

  it("P2-B-03: the links between the screens of a copy point at the layers of that copy", () => {
    const copy = instantiateStarterKit("example-mobile", "Walk");
    const page = copy.manifest.pages[0]!;
    const own = new Set(page.nodes.map((node) => node.id.value));
    expect(page.prototype!.links).toHaveLength(3);
    for (const link of page.prototype!.links) {
      expect(own.has(link.source_node_id.value) && own.has(link.target_frame_id.value)).toBe(true);
    }
    expect(own.has(page.prototype!.start_frame_id!.value)).toBe(true);
  });
});
