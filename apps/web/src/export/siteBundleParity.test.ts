// Point 7: the app bundle and the command line write the same website ZIP from a document with site and sharing fields.
import { describe, expect, it } from "vitest";
import { parseId, sha256HexSync, type Document, type Node } from "@layouthero/core";
import { exportHtml } from "@layouthero/export";
import { pageFiles } from "../../../../packages/cli/src/pageFiles.ts";
import { buildExportBundle } from "./exportBundle.ts";
import { readZip } from "./zip.ts";

/** The smallest PNG and JPEG that can be read to their end. */
const PNG = new Uint8Array([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a, 0, 0, 0, 13, 0x49, 0x48, 0x44, 0x52, ...Array<number>(17).fill(0), 0, 0, 0, 1, 0x49, 0x44, 0x41, 0x54, 7, 0, 0, 0, 0, 0, 0, 0, 0, 0x49, 0x45, 0x4e, 0x44, 0, 0, 0, 0]);
const SOCIAL = new Uint8Array([0xff, 0xd8, 0xff, 0xda, 0, 8, 1, 1, 0, 0, 63, 0, 18, 0xff, 0xd9]);
const ICON_HASH = sha256HexSync(PNG);
const SOCIAL_HASH = sha256HexSync(SOCIAL);

const frame = (id: string, name: string): Node =>
  ({
    id: parseId(id), kind: "frame", name, parent_id: null, children: [], visible: true, locked: false,
    geometry: { x: 0, y: 0, width: 320, height: 180, rotation: 0 }, layout: { kind: "none" },
    size_mode: ["fixed", "fixed"], min: [0, 0], max: [4000, 4000], paint: { kind: "none" },
    asset_ref: null, component_ref: null, overrides: {}, semantic_role: null,
  }) as unknown as Node;

function documentOf(): Document {
  const home = frame("n-home", "Home frame");
  const about = frame("n-about", "About frame");
  return {
    manifest: {
      format_version: 1, document_id: parseId("doc-site-parity"), project_id: parseId("proj-site-parity"), title: "Shop",
      created_at: "2026-12-28T00:00:00Z", updated_at: "2026-12-28T00:00:00Z",
      site: { url: "https://example.com", icon: { asset_ref: ICON_HASH } },
      pages: [
        { id: parseId("p1"), name: "Home", nodes: [home], ordered_root_ids: [home.id], web: { path: "index", title: "Kawa", description: "Świeża kawa", image: { asset_ref: SOCIAL_HASH } } },
        { id: parseId("p2"), name: "About us", nodes: [about], ordered_root_ids: [about.id], web: { path: "about", title: "O nas", description: "Poznaj nas" } },
      ],
      active_branch: null, revision: 3,
    },
    tokens: [], components: [],
  } as unknown as Document;
}

const bytesOf = (content: string | Uint8Array): Uint8Array => (typeof content === "string" ? new TextEncoder().encode(content) : content);

describe("site and sharing fields: app and command line give the same website", () => {
  it("compare the web ZIP entries with the files pageFiles writes for HTML", async () => {
    const document = documentOf();
    const result = await buildExportBundle(document, {
      listAssets: async () => ({
        ok: true as const,
        value: {
          assets: [
            { sha256: ICON_HASH, mimeType: "image/png", byteSize: PNG.byteLength, width: 1, height: 1, license: null, source: null, bytes: PNG },
            { sha256: SOCIAL_HASH, mimeType: "image/jpeg", byteSize: SOCIAL.byteLength, width: 1, height: 1, license: null, source: null, bytes: SOCIAL },
          ],
        },
      }),
    } as never, undefined);
    expect(result.ok).toBe(true);
    if (!result.ok) return;
    const zipFile = result.value.files.find((file) => file.role === "web")!;
    const appEntries = new Map(readZip(zipFile.bytes!).map((entry) => [entry.path, entry.bytes]));

    const page = await pageFiles(document, { [ICON_HASH]: PNG, [SOCIAL_HASH]: SOCIAL }, async () => new Map(), async () => null);
    const html = exportHtml(page.document, { format: "html", width: 1440, includeTokens: true, includeComponents: true, prettyPrint: true, ...page.options });
    const cliFiles = new Map(page.with(html.files).map((file) => [file.path, bytesOf(file.content)]));

    expect([...appEntries.keys()].sort()).toEqual([...cliFiles.keys()].sort());
    expect([...appEntries.keys()].sort()).toEqual(expect.arrayContaining(["icon.png", "og-image.jpg", "robots.txt", "sitemap.xml", "index.html", "about.html"]));
    for (const [path, bytes] of cliFiles) {
      expect(Buffer.from(appEntries.get(path)!).equals(Buffer.from(bytes)), path).toBe(true);
    }
    // Both carry the same site binary bytes as the source assets.
    expect(Buffer.from(appEntries.get("icon.png")!).equals(Buffer.from(PNG))).toBe(true);
    expect(Buffer.from(appEntries.get("og-image.jpg")!).equals(Buffer.from(SOCIAL))).toBe(true);
    // A complete site has no missing-file warning; the only site note is that single-page React has no head.
    const siteNotes = result.value.diagnostics.filter((entry) => entry.ruleId === "SITE_SHARING_NOTE");
    expect(siteNotes.length).toBeGreaterThan(0);
    expect(siteNotes.every((entry) => entry.severity === "info" && /React export/.test(entry.message) && /no page head/.test(entry.message))).toBe(true);
  });

  it("writes custom site files to web, by-width, tailwind and react public/ ZIPs, matches CLI, and keeps them out of single-file downloads", async () => {
    const doc = documentOf();
    const desktop = { ...frame("d", "Landing / Desktop"), geometry: { x: 0, y: 0, width: 1440, height: 600, rotation: 0 } };
    const mobile = { ...frame("m", "Landing / Mobile"), geometry: { x: 0, y: 0, width: 390, height: 600, rotation: 0 } };
    doc.manifest.pages[0]!.nodes = [desktop, mobile];
    doc.manifest.pages[0]!.ordered_root_ids = [desktop.id, mobile.id];
    const htmlScript = "<script>alert(1)</script>\n";
    doc.manifest.site = {
      files: [
        { path: ".well-known/security.txt", text: "Contact: mailto:sec@example.com\n" },
        { path: "llms.txt", text: "# Cześć\n" },
        { path: "robots.txt", text: "User-agent: *\nDisallow: /admin\n" },
        { path: "verify.html", text: htmlScript },
      ],
    };

    const result = await buildExportBundle(doc, { listAssets: async () => ({ ok: true as const, value: { assets: [] } }) } as never, undefined);
    expect(result.ok).toBe(true);
    if (!result.ok) return;

    // Not in single-file downloads.
    const singles = result.value.files.filter((file) => !file.role).map((file) => file.path);
    expect(singles).not.toContain("verify.html");
    expect(singles).not.toContain("llms.txt");
    expect(singles).not.toContain(".well-known/security.txt");
    expect(singles).not.toContain("robots.txt");

    const zipEntries = (role: "web" | "web-fit" | "tailwind" | "react") => {
      const zip = result.value.files.find((file) => file.role === role)!;
      return new Map(readZip(zip.bytes!).map((entry) => [entry.path, new TextDecoder().decode(entry.bytes)]));
    };

    for (const role of ["web", "web-fit", "tailwind"] as const) {
      const entries = zipEntries(role);
      expect(entries.get(".well-known/security.txt"), role).toBe("Contact: mailto:sec@example.com\n");
      expect(entries.get("llms.txt"), role).toBe("# Cześć\n");
      expect(entries.get("robots.txt"), role).toBe("User-agent: *\nDisallow: /admin\n");
      expect(entries.get("verify.html"), role).toBe(htmlScript);
    }

    const reactEntries = zipEntries("react");
    expect(reactEntries.get("public/.well-known/security.txt")).toBe("Contact: mailto:sec@example.com\n");
    expect(reactEntries.get("public/llms.txt")).toBe("# Cześć\n");
    expect(reactEntries.get("public/robots.txt")).toBe("User-agent: *\nDisallow: /admin\n");
    expect(reactEntries.get("public/verify.html")).toBe(htmlScript);

    // Parity with CLI pageFiles + exportHtml.
    const page = await pageFiles(doc, {}, async () => new Map(), async () => null);
    const html = exportHtml(page.document, { format: "html", width: 1440, includeTokens: true, includeComponents: true, prettyPrint: true, ...page.options });
    const cliFiles = new Map(page.with(html.files, html.siteFiles).map((file) => [file.path, bytesOf(file.content)]));
    const webZip = new Map(readZip(result.value.files.find((file) => file.role === "web")!.bytes!).map((entry) => [entry.path, entry.bytes]));
    expect([...webZip.keys()].sort()).toEqual([...cliFiles.keys()].sort());
  });
});
