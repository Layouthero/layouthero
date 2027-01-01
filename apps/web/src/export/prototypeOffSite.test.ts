// The count beside the web downloads: click links of the prototype the website does not carry.
import { translate, translateCount } from "../i18n/index.ts";
import { describe, expect, it } from "vitest";
import { parseId, type Component } from "@layouthero/core";
import { documentOf, layer } from "../test/realDoc.ts";
import { prototypeLinksOffSite } from "./prototypeOffSite.ts";

const click = (source: string) => ({ id: parseId(`l-${source}`), source_node_id: parseId(source), target_frame_id: parseId("landing"), trigger: "click" });

describe("prototypeLinksOffSite", () => {
  it("does not count a click on an instance of a private component", () => {
    const root = layer("frame", "vault", [0, 0, 100, 40], { semantic_role: "private" });
    const component: Component = { id: parseId("secret-component"), name: "Vault", root_node_id: root.id, nodes: [root], overrides_whitelist: [] };
    const document = documentOf("Site", [[
      layer("frame", "home", [0, 0, 360, 480]),
      layer("instance", "vault-inst", [0, 0, 100, 40], { inside: "home", component_ref: parseId("secret-component") }),
      layer("rect", "plain", [0, 100, 100, 40], { inside: "home" }),
      layer("frame", "landing", [400, 0, 360, 480]),
    ]], [component]);
    document.manifest.pages[0]!.prototype = { links: [click("vault-inst"), click("plain")] } as never;
    expect(prototypeLinksOffSite(document)).toBe(1);
  });

  it("counts a click whose site link does not survive the export, and not one the component links", () => {
    const root = layer("frame", "card", [0, 0, 100, 40], { link: { to: "https://example.org/card" } });
    const component: Component = { id: parseId("card-component"), name: "Card", root_node_id: root.id, nodes: [root], overrides_whitelist: [] };
    const document = documentOf("Site", [[
      layer("frame", "home", [0, 0, 360, 480]),
      layer("rect", "works", [0, 0, 100, 40], { inside: "home", link: { to: "node:landing" } }),
      layer("rect", "gone-page", [0, 50, 100, 40], { inside: "home", link: { to: "page:gone" } }),
      layer("rect", "gone-layer", [0, 100, 100, 40], { inside: "home", link: { to: "node:gone" } }),
      layer("rect", "to-private", [0, 150, 100, 40], { inside: "home", link: { to: "node:secret" } }),
      layer("instance", "card-inst", [0, 200, 100, 40], { inside: "home", component_ref: parseId("card-component") }),
      layer("frame", "landing", [400, 0, 360, 480]),
      layer("frame", "secret", [800, 0, 360, 480], { semantic_role: "private" }),
    ]], [component]);
    document.manifest.pages[0]!.prototype = { links: ["works", "gone-page", "gone-layer", "to-private", "card-inst"].map(click) } as never;
    expect(prototypeLinksOffSite(document)).toBe(3);
  });
});

describe("the words of the note and of the site's link warnings, in Polish", () => {
  it("say link and witryna, as the rest of the site does", () => {
    for (const count of [1, 2, 5]) {
      const note = translateCount("pl", "deliver.prototypeOffSite", count);
      expect(note).toMatch(/link/i);
      expect(note).toContain("w witrynie");
      expect(note).not.toMatch(/łącz|stronie/i);
    }
    for (const key of ["exportDiag.siteLinkNested", "exportDiag.siteLinkRunMissing", "exportDiag.siteLinkMissing", "rule.SITE_LINK_NESTED", "rule.SITE_LINK_TARGET_MISSING"] as const) {
      expect(translate("pl", key, { layer: "A" }), key).not.toMatch(/łącz/i);
    }
  });
});
