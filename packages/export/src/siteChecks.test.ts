import { describe, expect, it } from "vitest";
import { parseId, type Document, type FillLayer, type Node, type NodeKind } from "@layouthero/core";
import type { LayoutProjection } from "@layouthero/quality";
import { exportHtml } from "./index";
import { checkSite, siteFindingFingerprint, splitDismissed, type SiteFinding } from "./siteChecks";

type Spec = Partial<Omit<Node, "id" | "children" | "name">> & { id: string; name?: string; in?: Spec[]; characters?: string };

function layer(spec: Spec, parent: string | null): Node[] {
  const { id, in: inside = [], characters, ...over } = spec;
  const text = over.kind === "text";
  const node = {
    id: parseId(id), kind: "frame", name: spec.name ?? id, parent_id: parent ? parseId(parent) : null,
    children: inside.map((child) => parseId(child.id)), visible: true, locked: false,
    geometry: { x: 0, y: 0, width: 200, height: 40, rotation: 0 }, layout: { kind: "none" }, size_mode: ["fixed", "fixed"],
    min: [0, 0], max: [1000, 1000], paint: text ? { kind: "solid", r: 0, g: 0, b: 0, a: 255 } : { kind: "none" },
    asset_ref: null, component_ref: null, overrides: {}, semantic_role: null,
    ...(text ? { text: { characters: characters ?? id, font_size: 16, font_id: "inter-regular-4.0" } } : {}),
    ...over,
  } as Node;
  return [node, ...inside.flatMap((child) => layer(child, id))];
}

type Over = Partial<Omit<Node, "id" | "children">> & { name?: string };
const frame = (id: string, over: Over = {}, ...inside: Spec[]): Spec => ({ id, ...over, in: inside });
const text = (id: string, over: Over = {}, characters?: string): Spec => ({ id, kind: "text", ...over, ...(characters ? { characters } : {}) });
const pic = (id: string, over: Over = {}): Spec => ({ id, kind: "image", ...over });
const inst = (id: string, component: string, over: Over = {}): Spec => ({ id, kind: "instance", component_ref: parseId(component), ...over });

function component(id: string, root: Spec, whitelist: string[] = ["paint", "icon", "accessibility"]): Document["components"][number] {
  return {
    id: parseId(id), name: id, root_node_id: parseId(root.id), nodes: layer(root, null),
    overrides_whitelist: whitelist, variant_axes: [], variants: [],
  } as unknown as Document["components"][number];
}

function documentOf(roots: Spec[], components: Document["components"] = [], extra: { language?: string; pageLanguage?: string; revision?: number } = {}): Document {
  return {
    manifest: {
      format_version: 1, document_id: parseId("d"), project_id: parseId("p"), title: "T",
      created_at: "2026-12-26T00:00:00Z", updated_at: "2026-12-26T00:00:00Z",
      pages: [{ id: parseId("pg"), name: "P", ordered_root_ids: roots.map((root) => parseId(root.id)), nodes: roots.flatMap((root) => layer(root, null)), ...(extra.pageLanguage ? { language: extra.pageLanguage } : {}) }],
      active_branch: null, revision: extra.revision ?? 1,
      ...(extra.language ? { language: extra.language } : {}),
    },
    tokens: [], components,
  } as unknown as Document;
}

function twoPages(): Document {
  const roots = (id: string): Spec[] => [text(`title-${id}`, { element: { tag: "h1" } }, `Title ${id}`)];
  return {
    manifest: {
      format_version: 1, document_id: parseId("d"), project_id: parseId("p"), title: "T",
      created_at: "2026-12-26T00:00:00Z", updated_at: "2026-12-26T00:00:00Z",
      pages: [
        { id: parseId("pg1"), name: "Home", ordered_root_ids: roots("1").map((root) => parseId(root.id)), nodes: roots("1").flatMap((root) => layer(root, null)) },
        { id: parseId("pg2"), name: "About", ordered_root_ids: [...roots("2"), pic("photo-2")].map((root) => parseId(root.id)), nodes: [...roots("2"), pic("photo-2")].flatMap((root) => layer(root, null)) },
      ],
      active_branch: null, revision: 1,
    },
    tokens: [], components: [],
  } as unknown as Document;
}

const rules = (findings: SiteFinding[]) => findings.map((finding) => finding.rule);
const of = (findings: SiteFinding[], rule: string) => findings.filter((finding) => finding.rule === rule);

describe("pictures with no alt text", () => {
  it("flags a frame picture with no alt text, and not one with alt text or marked decorative", () => {
    const document = documentOf([
      pic("bare"),
      pic("said", { accessibility: { alt: "A lake" } }),
      pic("decor", { accessibility: { decorative: true } }),
    ]);
    const findings = checkSite(document);
    expect(of(findings, "IMAGE_MISSING_ALT")).toEqual([
      expect.objectContaining({ level: "error", layerId: "bare", layerName: "bare", pageId: "pg", pageName: "P" }),
    ]);
  });

  it("counts a picture fill, and not a plain fill", () => {
    const fill = { id: "f1", visible: true, opacity: 1, blend: "normal", paint: { kind: "image", asset_ref: "a1", status: "ok" } } as unknown as FillLayer;
    const document = documentOf([
      frame("banner", { surface: { fills: [fill] } }),
      frame("plain", { surface: { fills: [{ id: "f2", visible: true, opacity: 1, blend: "normal", paint: { kind: "solid", color: { r: 0, g: 0, b: 0, a: 255 } } }] } }),
    ]);
    expect(rules(of(checkSite(document), "IMAGE_MISSING_ALT"))).toEqual(["IMAGE_MISSING_ALT"]);
    expect(of(checkSite(document), "IMAGE_MISSING_ALT")[0]!.layerId).toBe("banner");
  });

  it("gives one finding per instance when a component picture has no alt text", () => {
    const card = component("card", frame("tpl", {}, pic("pic")));
    const document = documentOf([inst("one", "card"), inst("two", "card")], [card]);
    expect(of(checkSite(document), "IMAGE_MISSING_ALT").map((finding) => finding.layerId)).toEqual(["one", "two"]);
  });

  it("needs its own alt text when an instance shows another picture than its component", () => {
    const curve = { id: "c1", p0: { x: 3, y: 3 }, p1: { x: 21, y: 3 }, c1: { x: 9, y: 3 }, c2: { x: 15, y: 3 } };
    const glyph = component("glyph", frame("tpl", { kind: "rect", icon: { set: "lucide", name: "search", version: "1", license: "ISC" }, surface: { drawing_box: { width: 24, height: 24, line_width: 2 }, curves: [curve] } as Node["surface"] }), ["icon"]);
    // The component's own words are on the template; an instance that swaps the drawing loses them.
    const withLabel = { ...glyph, nodes: glyph.nodes.map((node) => (node.id.value === "tpl" ? { ...node, accessibility: { label: "Search" } } : node)) };
    const swapped = inst("lens", "glyph", { overrides: { icon: { icon: { set: "lucide", name: "bell", version: "1", license: "ISC" }, drawing_box: { width: 24, height: 24, line_width: 2 }, curves: [curve] } } });
    const document = documentOf([swapped], [withLabel]);
    expect(of(checkSite(document), "IMAGE_MISSING_ALT").map((finding) => finding.layerId)).toEqual(["lens"]);
    const own = documentOf([inst("lens", "glyph", { accessibility: { label: "Alerts" }, overrides: swapped.overrides })], [withLabel]);
    expect(of(checkSite(own), "IMAGE_MISSING_ALT")).toEqual([]);
  });

  it("finds a picture inside a nested instance, at the place on the page", () => {
    const inner = component("inner", frame("in-root", {}, pic("deep")));
    const outer = component("outer", frame("out-root", {}, inst("nested", "inner")));
    const document = documentOf([inst("first", "outer"), inst("second", "outer")], [inner, outer]);
    expect(of(checkSite(document), "IMAGE_MISSING_ALT").map((finding) => finding.layerId)).toEqual(["first", "second"]);
  });
});

describe("buttons and links with no name", () => {
  it("flags a bare button and a bare link, and not ones with words or a label", () => {
    const document = documentOf([
      frame("bare-button", { element: { tag: "button" } }),
      frame("word-button", { element: { tag: "button" } }, text("go", {}, "Go")),
      frame("labelled", { element: { tag: "button" }, accessibility: { label: "Open" } }),
      frame("bare-link", { element: { tag: "a" } }),
      text("word-link", { element: { tag: "a" } }, "Read more"),
    ]);
    const findings = checkSite(document);
    expect(of(findings, "CONTROL_MISSING_NAME").map((finding) => finding.layerId)).toEqual(["bare-button", "bare-link"]);
  });

  it("lets the tag win over the role for controls", () => {
    const document = documentOf([
      frame("menu", { semantic_role: "button", element: { tag: "nav" } }),
      frame("bare", { semantic_role: "link" }),
    ]);
    const findings = checkSite(document);
    expect(of(findings, "CONTROL_MISSING_NAME").map((finding) => finding.layerId)).toEqual(["bare"]);
  });

  it("says a link has no address when the layer is written as a link and holds none", () => {
    const document = documentOf([
      text("word-link", { element: { tag: "a" } }, "Read more"),
      frame("role-link", { semantic_role: "link" }, text("inside", {}, "Inside")),
      frame("button", { element: { tag: "button" } }, text("inside", {}, "Press")),
    ]);
    const findings = checkSite(document);
    expect(of(findings, "LINK_NO_ADDRESS").map((finding) => finding.layerId)).toEqual(["word-link", "role-link"]);
    expect(of(findings, "LINK_NO_ADDRESS").every((finding) => finding.level === "warning")).toBe(true);
    expect(findings.find((finding) => finding.rule === "LINK_NO_ADDRESS")!.parts).not.toHaveProperty("note");
  });

  it("does not flag a link that has an address", () => {
    const document = documentOf([
      text("word-link", { element: { tag: "a" }, link: { to: "https://example.org/docs" } }, "Read more"),
    ]);
    expect(of(checkSite(document), "LINK_NO_ADDRESS")).toEqual([]);
    expect(of(checkSite(document), "LINK_TARGET_MISSING")).toEqual([]);
  });

  it("says a link to a page that is gone, without inventing a file", () => {
    const document = documentOf([
      text("go", { link: { to: "page:missing-page" } }, "Go"),
    ]);
    const findings = of(checkSite(document), "LINK_TARGET_MISSING");
    expect(findings.map((finding) => finding.layerId)).toEqual(["go"]);
    expect(JSON.stringify(findings)).not.toContain("missing-page");
  });

  it("says a link to a private layer and never names that layer", () => {
    const document = documentOf([
      text("go", { link: { to: "node:secret" } }, "Go"),
      frame("secret", { name: "Secret vault", semantic_role: "private" }),
    ]);
    const findings = of(checkSite(document), "LINK_TARGET_PRIVATE");
    expect(findings.map((finding) => finding.layerId)).toEqual(["go"]);
    expect(JSON.stringify(findings)).not.toContain("Secret vault");
    expect(JSON.stringify(findings)).not.toContain("secret");
  });

  it("says a broken word link inside a layer written as a link or a button", () => {
    const runs = (link: string) => ({ characters: "Read more", font_size: 16, font_id: "inter-regular-4.0", runs: [{ start: 0, end: 4, link }] });
    const document = documentOf([
      text("in-link", { element: { tag: "a" }, link: { to: "https://example.org/docs" }, text: runs("page:gone") }),
      frame("button", { element: { tag: "button" } }, text("in-button", { text: runs("node:gone") })),
      text("fine", { element: { tag: "a" }, link: { to: "https://example.org/docs" }, text: runs("https://example.org/a") }),
    ]);
    expect(of(checkSite(document), "LINK_TARGET_MISSING").map((finding) => finding.layerId)).toEqual(["in-link", "in-button"]);
    expect(of(checkSite(document), "LINK_NO_ADDRESS")).toEqual([]);
  });

  it("says a link layer has no address when only its words hold one: the export writes the words without it", () => {
    const document = documentOf([
      text("word-link", { element: { tag: "a" }, text: { characters: "Read more", font_size: 16, font_id: "inter-regular-4.0", runs: [{ start: 0, end: 4, link: "https://example.org/a" }] } }),
    ]);
    expect(exportHtml(document, { format: "html", width: 1440 }).files[0]!.content).not.toContain("https://example.org/a");
    expect(of(checkSite(document), "LINK_NO_ADDRESS").map((finding) => finding.layerId)).toEqual(["word-link"]);
  });

  it("does not flag a link that the export downgrades inside a control", () => {
    const document = documentOf([
      frame("outer", { element: { tag: "button" } }, text("inner", { element: { tag: "a" } }, "Inner")),
    ]);
    expect(of(checkSite(document), "LINK_NO_ADDRESS")).toEqual([]);
    expect(of(checkSite(document), "NESTED_CONTROL")).toHaveLength(1);
  });
});

describe("headings", () => {
  it("warns when there is no h1 and when there is more than one", () => {
    expect(of(checkSite(documentOf([text("sub", { element: { tag: "h2" } }, "Sub")])), "HEADING_MISSING_H1")).toHaveLength(1);
    const two = checkSite(documentOf([
      text("one", { element: { tag: "h1" } }, "One"),
      text("two", { element: { tag: "h1" } }, "Two"),
    ]));
    expect(of(two, "HEADING_MULTIPLE_H1").map((finding) => finding.layerId)).toEqual(["two"]);
    expect(of(two, "HEADING_MISSING_H1")).toEqual([]);
  });

  it("lets the tag win over the role for headings", () => {
    const document = documentOf([{ ...text("title", { element: { tag: "h1" } }), semantic_role: "heading" }]);
    expect(of(checkSite(document), "HEADING_MISSING_H1")).toEqual([]);
  });

  it("judges a skipped level in reading order, not in layer order", () => {
    // The nodes array lists the h4 first; the tree reads the h1 first.
    const document = documentOf([
      frame("wrap", {}, text("late", { element: { tag: "h4" } }, "Late"), text("first", { element: { tag: "h1" } }, "First")),
    ]);
    // Tree order is h4 then h1: no skip, but the first heading is not an h1 — still an h1 exists.
    expect(of(checkSite(document), "HEADING_SKIPPED_LEVEL")).toEqual([]);
    const skipped = documentOf([
      frame("wrap", {}, text("first", { element: { tag: "h1" } }, "First"), text("late", { element: { tag: "h4" } }, "Late")),
    ]);
    const findings = of(checkSite(skipped), "HEADING_SKIPPED_LEVEL");
    expect(findings).toHaveLength(1);
    expect(findings[0]).toMatchObject({ layerId: "late", parts: { from: 1, to: 4 } });
  });

  it("finds headings inside instances in reading order", () => {
    const card = component("card", frame("tpl", {}, text("heading", { element: { tag: "h2" } }, "Card")));
    const document = documentOf([text("top", { element: { tag: "h1" } }, "Top"), inst("one", "card")], [card]);
    expect(of(checkSite(document), "HEADING_SKIPPED_LEVEL")).toEqual([]);
    expect(of(checkSite(document), "HEADING_MISSING_H1")).toEqual([]);
  });
});

describe("landmarks, nested controls and lists", () => {
  it("warns on a second main, and not on one", () => {
    const one = documentOf([frame("main", { element: { tag: "main" } })]);
    expect(of(checkSite(one), "MULTIPLE_MAIN")).toEqual([]);
    const two = documentOf([frame("first", { element: { tag: "main" } }), frame("second", { semantic_role: "main" })]);
    expect(of(checkSite(two), "MULTIPLE_MAIN").map((finding) => finding.layerId)).toEqual(["second"]);
  });

  it("warns on a control inside a control, by role alone too", () => {
    const document = documentOf([
      frame("outer", { semantic_role: "button" }, text("inner", { semantic_role: "link" }, "Inner")),
    ]);
    expect(of(checkSite(document), "NESTED_CONTROL")).toHaveLength(1);
  });

  it("warns when a list cannot stay a list", () => {
    const document = documentOf([
      frame("list", { element: { tag: "ul" } }, frame("box", { element: { tag: "section" } })),
    ]);
    const findings = of(checkSite(document), "LIST_NOT_KEPT");
    expect(findings).toHaveLength(1);
    expect(findings[0]!.layerId).toBe("list");
  });

  it("does not flag a list whose children can be items", () => {
    const document = documentOf([
      frame("list", { element: { tag: "ul" } }, text("a"), frame("b"), text("c", { element: { tag: "li" } })),
    ]);
    expect(of(checkSite(document), "LIST_NOT_KEPT")).toEqual([]);
  });
});

describe("language", () => {
  it("notes a page whose language is not chosen, and not one that is", () => {
    expect(of(checkSite(documentOf([text("t", { element: { tag: "h1" } }, "Hi")])), "LANGUAGE_NOT_CHOSEN")).toHaveLength(1);
    expect(of(checkSite(documentOf([text("t", { element: { tag: "h1" } }, "Hi")], [], { language: "pl" })), "LANGUAGE_NOT_CHOSEN")).toEqual([]);
    expect(of(checkSite(documentOf([text("t", { element: { tag: "h1" } }, "Hi")], [], { pageLanguage: "pl" })), "LANGUAGE_NOT_CHOSEN")).toEqual([]);
  });
});

describe("hidden and private layers", () => {
  it("gives no finding for a hidden picture or one inside a hidden frame", () => {
    const document = documentOf([
      pic("gone", { visible: false }),
      frame("hidden", { visible: false }, pic("inside")),
    ]);
    expect(of(checkSite(document), "IMAGE_MISSING_ALT")).toEqual([]);
  });

  it("names a private picture by id and rule only", () => {
    const document = documentOf([pic("secret", { name: "Secret name", semantic_role: "private" })]);
    const findings = of(checkSite(document), "IMAGE_MISSING_ALT");
    expect(findings).toHaveLength(1);
    expect(findings[0]).toMatchObject({ layerId: "secret", private: true });
    expect(findings[0]!.layerName).toBeUndefined();
    expect(JSON.stringify(findings[0]!.parts)).not.toContain("Secret");
  });

  it("names a child of a private layer by id only too", () => {
    const document = documentOf([
      frame("vault", { semantic_role: "confidential" }, pic("inside", { name: "Inside name" })),
    ]);
    const findings = of(checkSite(document), "IMAGE_MISSING_ALT");
    expect(findings).toHaveLength(1);
    expect(findings[0]!.private).toBe(true);
    expect(findings[0]!.layerName).toBeUndefined();
  });
});

describe("pages and screens", () => {
  it("checks one page by name, and all pages when none is named", () => {
    expect(checkSite(twoPages()).filter((finding) => finding.rule === "IMAGE_MISSING_ALT")).toHaveLength(1);
    const home = checkSite(twoPages(), { page: "Home" });
    expect(home.filter((finding) => finding.rule === "IMAGE_MISSING_ALT")).toEqual([]);
    expect(checkSite(twoPages(), { page: "About" }).filter((finding) => finding.rule === "IMAGE_MISSING_ALT")[0]!.pageName).toBe("About");
  });

  it("throws for a page that does not exist", () => {
    expect(() => checkSite(twoPages(), { page: "Nope" })).toThrow(/Nope/);
  });

  it("checks one screen of a fitted website", () => {
    const document = documentOf([
      frame("Landing / Desktop", { geometry: { x: 0, y: 0, width: 1440, height: 800, rotation: 0 } }, pic("desktop-photo")),
      frame("Landing / Mobile", { geometry: { x: 0, y: 0, width: 390, height: 700, rotation: 0 } }, pic("mobile-photo")),
    ]);
    const mobile = checkSite(document, { screen: "Landing" });
    expect(of(mobile, "IMAGE_MISSING_ALT").map((finding) => finding.layerId).sort()).toEqual(["desktop-photo", "mobile-photo"]);
    expect(mobile.every((finding) => finding.screenName === "Landing")).toBe(true);
  });
});

describe("existing quality rules in the same list", () => {
  it("returns contrast, target size, missing font and cut text findings with their own levels", () => {
    const document = documentOf([
      text("faint", { paint: { kind: "solid", r: 0xcc, g: 0xcc, b: 0xcc, a: 255 } }, "Faint"),
      frame("tiny", { element: { tag: "button" }, geometry: { x: 0, y: 0, width: 10, height: 10, rotation: 0 } }),
      text("unknown-font", { text: { characters: "Unknown", font_size: 16, font_id: "no-such-font-1.0" } }),
    ]);
    const findings = checkSite(document);
    expect(of(findings, "CONTRAST_LOW")).toMatchObject([{ level: "error" }]);
    expect(of(findings, "TARGET_TOO_SMALL").map((finding) => finding.layerId)).toEqual(["tiny"]);
    expect(of(findings, "MISSING_FONT").map((finding) => finding.level)).toEqual(["warning"]);
  });

  it("returns a missing asset only when the storage is known", () => {
    const document = documentOf([pic("photo", { asset_ref: "missing.png", accessibility: { alt: "A photo" } })]);
    expect(of(checkSite(document), "MISSING_ASSET")).toEqual([]);
    expect(of(checkSite(document, { assetHashes: ["other.png"] }), "MISSING_ASSET")).toHaveLength(1);
  });
});

describe("agreement with the export", () => {
  it("agrees with exported HTML on tags, names and language", () => {
    const document = documentOf([
      text("title", { element: { tag: "h1" } }, "Title"),
      frame("menu", { element: { tag: "nav" }, accessibility: { label: "Main menu" } }, text("home", {}, "Home")),
      pic("photo", { accessibility: { alt: "A lake" } }),
      frame("send", { element: { tag: "button" } }, text("inside", {}, "Send")),
      text("more", { element: { tag: "a" } }, "More"),
      pic("bare"),
    ], [], { language: "pl" });
    const page = exportHtml(document, { format: "html" }).files.find((file) => file.path === "index.html")!.content;
    expect(page).toContain('<html lang="pl">');
    expect(page).toContain('<h1');
    expect(page).toContain('aria-label="Main menu"');
    expect(page).toContain('role="img" aria-label="A lake"');
    const findings = checkSite(document);
    // The checks name the same layers the export writes without a name or address.
    expect(of(findings, "IMAGE_MISSING_ALT").map((finding) => finding.layerId)).toEqual(["bare"]);
    expect(of(findings, "LINK_NO_ADDRESS").map((finding) => finding.layerId)).toEqual(["more"]);
    expect(of(findings, "CONTROL_MISSING_NAME")).toEqual([]);
    expect(of(findings, "LANGUAGE_NOT_CHOSEN")).toEqual([]);
  });
});

describe("speed", () => {
  it("checks 5,000 layers under one second", () => {
    const roots: Spec[] = [];
    for (let i = 0; i < 500; i += 1) {
      roots.push(frame(`frame-${i}`, {}, ...Array.from({ length: 9 }, (_, j) => text(`cell-${i}-${j}`, {}, `Cell ${j}`))));
    }
    const document = documentOf(roots, [], { language: "en" });
    const start = performance.now();
    const findings = checkSite(document);
    const elapsed = performance.now() - start;
    // Measured on this machine: 121–175 ms over five runs for 5,000 layers (500 frames of 9 texts).
    expect(findings).toBeDefined();
    expect(elapsed).toBeLessThan(1000);
  });
});

describe("emoji, CJK and multi-version pictures (0.4.x + 0.5.3)", () => {
  it("gives no false missing-font finding on v41-emoji, v41-cjk, v41-chinese or v41-export", async () => {
    const fs = await import("node:fs");
    const path = await import("node:path");
    const fixtures = [
      "../core/src/__fixtures__/v41-emoji/emoji.json",
      "../core/src/__fixtures__/v41-cjk/cjk.json",
      "../core/src/__fixtures__/v41-chinese/chinese.json",
      "../core/src/__fixtures__/v41-export/export.json",
    ];
    for (const rel of fixtures) {
      const doc = JSON.parse(fs.readFileSync(path.resolve(process.cwd(), rel), "utf8")) as Document;
      expect(of(checkSite(doc), "MISSING_FONT"), rel).toEqual([]);
    }
  });

  it("checks pictures switched to another version hash without false missing-asset findings", () => {
    const v1 = "a".repeat(64);
    const v2 = "b".repeat(64);
    const document = documentOf([
      pic("hero", { name: "Hero", asset_ref: v2, accessibility: { alt: "Hero" } }),
    ]);
    expect(of(checkSite(document, { assetHashes: [v2] }), "MISSING_ASSET")).toEqual([]);
    expect(of(checkSite(document, { assetHashes: [v1] }), "MISSING_ASSET")).toHaveLength(1);
  });
});

describe("component, variant, slot, instance and looks of states precedence", () => {
  it("lets instance win over variant and component, checks slotted content, and reports nested controls with looks of states", () => {
    const tBase = component("t-base", text("tb-root", { element: { tag: "h2" } }, "Hello"));
    const tAlt = component("t-alt", text("ta-root", { element: { tag: "h3" } }, "World"));
    const fBase = component("f-base", frame("fb-root", { element: { tag: "aside" } }, text("fb-txt", {}, "Btn")));
    const fBtn = component("f-btn", frame("bb-root", {}, text("bb-txt", {}, "Btn")));
    const fAlt = component("f-alt", frame("fa-root", { element: { tag: "main" } }, text("fa-txt", {}, "Hover")));
    const slotComp = {
      ...component("slot-comp", frame("sc-root", {}, frame("sc-list", { element: { tag: "ul" } }))),
      slots: [{ id: "main-slot", name: "Main slot", node_id: parseId("sc-list"), allowed_kinds: ["frame", "text", "rect", "image", "instance"] as NodeKind[] }],
    };
    const stateSet = {
      id: parseId("set-1"),
      name: "Control",
      axes: [{ name: "State", values: ["Default", "Hover"], default: "Default", states: { hover: "Hover" } }],
      members: [
        { component_id: parseId("f-base"), values: ["Default"] },
        { component_id: parseId("f-alt"), values: ["Hover"] },
      ],
    };
    const btnSet = {
      id: parseId("set-2"),
      name: "Btn",
      axes: [{ name: "State", values: ["Default", "Hover"], default: "Default", states: { hover: "Hover" } }],
      members: [{ component_id: parseId("f-btn"), values: ["Default"] }],
    };
    const document = {
      ...documentOf([
        // Text instance overrides variant heading (h3 -> h1)
        inst("heading-inst", "t-alt", { element: { tag: "h1" } }),
        // Variant chosen without instance override keeps variant element (h3) -> skipped level h1 -> h3
        inst("variant-inst", "t-alt"),
        // Landmark on variant (main) overridden by instance (nav), while second main stays main
        inst("nav-inst", "f-alt", { element: { tag: "nav" } }),
        inst("main-one", "f-alt"),
        inst("main-two", "f-alt"),
        // Slot list with a section child inside -> LIST_NOT_KEPT on instance
        { ...inst("slot-inst", "slot-comp"), in: [frame("bad-item", { element: { tag: "section" } })] },
        // Control with looks of states inside a link: element tag downgraded to div, role kept when by semantic_role; both report NESTED_CONTROL
        frame("outer-link", { element: { tag: "a" } },
          inst("nested-btn", "f-base", { element: { tag: "button" } }),
          inst("role-btn", "f-btn", { semantic_role: "button" }),
        ),
      ], [tBase, tAlt, fBase, fAlt, fBtn, slotComp], { language: "en" }),
      component_sets: [stateSet, btnSet],
    } as unknown as Document;

    const findings = checkSite(document);
    expect(of(findings, "HEADING_MISSING_H1")).toEqual([]);
    expect(of(findings, "HEADING_SKIPPED_LEVEL").map((f) => [f.layerId, f.parts.from, f.parts.to])).toEqual([["variant-inst", 1, 3]]);
    expect(of(findings, "MULTIPLE_MAIN").map((f) => f.layerId)).toEqual(["main-two"]);
    expect(of(findings, "LIST_NOT_KEPT").map((f) => f.layerId)).toEqual(["slot-inst"]);
    expect(of(findings, "NESTED_CONTROL").map((f) => f.layerId)).toEqual(["nested-btn", "role-btn"]);

    const html = exportHtml(document, { format: "html" }).files[0]!.content;
    expect(html).toContain("<h1 ");
    expect(html).toContain("<h3 ");
    expect(html).toContain("<nav ");
    expect(html).toContain("lh-id-role-btn");
    expect(html).toContain("lh-id-nested-btn");
    expect(html).not.toContain('<button type="button"');
  });
});

describe("a screen is taken from the document without its private layers", () => {
  const site = (): Document =>
    documentOf([
      frame("land-d", { name: "Landing / Desktop", geometry: { x: 0, y: 0, width: 1440, height: 800, rotation: 0 } }),
      frame("land-m", { name: "Landing / Mobile", geometry: { x: 1500, y: 0, width: 390, height: 800, rotation: 0 } }),
      frame("vault", { name: "Secret vault", semantic_role: "private", geometry: { x: 2000, y: 0, width: 800, height: 600, rotation: 0 } }),
    ]);

  it("does not know a private frame as a screen, and says nothing of it back", () => {
    let said = "";
    try {
      said = JSON.stringify(checkSite(site(), { screen: "secret VAULT" }));
    } catch (error) {
      said = error instanceof Error ? error.message : String(error);
    }
    expect(said).not.toContain("Secret vault");
    expect(said).toContain('unknown screen "secret VAULT"');
    expect(checkSite(site(), { screen: "Landing" }).map((finding) => finding.screenName)).toEqual(expect.arrayContaining(["Landing"]));
  });
});

describe("cut text", () => {
  // A column 200 wide: whatever is 358 wide in it reaches past its edge.
  const wide = { geometry: { x: 0, y: 0, width: 358, height: 40, rotation: 0 } };
  const column = { layout: { kind: "column" as const, gap: 8, padding: { top: 0, right: 0, bottom: 0, left: 0 }, align: "start" as const } };

  /** What the engine says about a page whose layers keep the size they are written with. */
  const seen = (document: Document): LayoutProjection[] => [{
    width: 390,
    boxes: document.manifest.pages.flatMap((page) => page.nodes).map((node) => ({ id: node.id.value, x: 0, y: 0, width: node.geometry.width, height: node.geometry.height })),
  }];

  it("is reported for a layer that holds text, never for a plain box", () => {
    const document = documentOf([
      frame("screen", column,
        { id: "box", kind: "rect", ...wide },
        frame("empty", wide, { id: "dot", kind: "rect" }),
        text("line", wide),
        frame("button", wide, text("label"))),
    ], [], { language: "en" });
    expect(of(checkSite(document, { layoutProjections: seen(document) }), "TEXT_CLIPPED").map((finding) => finding.layerId)).toEqual(["line", "button"]);
  });

  it("counts the text inside a component copy", () => {
    const chip = component("chip", frame("chip-root", {}, text("chip-label")));
    const document = documentOf([frame("screen", column, inst("one", "chip", wide))], [chip], { language: "en" });
    expect(of(checkSite(document, { layoutProjections: seen(document) }), "TEXT_CLIPPED").map((finding) => finding.layerId)).toEqual(["one"]);
  });

  it("is not guessed in auto layout, whose places the file does not hold", () => {
    const far = { geometry: { x: 900, y: 700, width: 120, height: 24, rotation: 0 } };
    const document = documentOf([
      frame("screen", column,
        text("line", far),
        frame("card", { geometry: { x: 0, y: 0, width: 120, height: 80, rotation: 0 }, size_mode: ["fill", "hug"] }, text("inside", { geometry: { x: 150, y: 0, width: 40, height: 20, rotation: 0 } }))),
      frame("free", {}, text("outside", { geometry: { x: 220, y: 0, width: 40, height: 20, rotation: 0 } })),
    ], [], { language: "en" });
    expect(of(checkSite(document), "TEXT_CLIPPED").map((finding) => finding.layerId)).toEqual(["outside"]);
    // The engine speaks for the page it drew; for one it could not draw nothing is guessed either.
    expect(of(checkSite(document, { layoutProjections: [{ width: 390, boxes: [] }] }), "TEXT_CLIPPED").map((finding) => finding.layerId)).toEqual(["outside"]);
  });

  it("says nothing about the size of a target that the file does not hold", () => {
    const small = { element: { tag: "button" as const }, geometry: { x: 0, y: 0, width: 10, height: 10, rotation: 0 } };
    const chip = component("chip", frame("chip-root", { size_rel: { width: { percent: 50 } } } as Over, text("chip-label")));
    const document = documentOf([frame("screen", column,
      frame("fixed", small), frame("hug", { ...small, size_mode: ["hug", "hug"] }), frame("half", { ...small, size_rel: { width: { percent: 50 } } } as Over),
      inst("copy", "chip", small))], [chip], { language: "en" });
    expect(of(checkSite(document), "TARGET_TOO_SMALL").map((finding) => finding.layerId)).toEqual(["fixed"]);
    expect(of(checkSite(document, { layoutProjections: seen(document) }), "TARGET_TOO_SMALL").map((finding) => finding.layerId)).toEqual(["fixed", "hug", "half", "copy"]);
  });

  it("names the layer around it, and nothing around a private one", () => {
    const document = documentOf([
      frame("Moss bowl card", { name: "Moss bowl card" }, pic("photo", { name: "Photo" })),
      frame("Secret card", { name: "Secret card", semantic_role: "private" }, pic("hidden-photo", { name: "Photo" })),
      pic("alone"),
    ], [], { language: "en" });
    expect(of(checkSite(document), "IMAGE_MISSING_ALT").map(({ layerName, parentName }) => [layerName, parentName])).toEqual([
      ["Photo", "Moss bowl card"], [undefined, undefined], ["alone", undefined],
    ]);
  });
});

describe("dismissed findings", () => {
  it("are told apart by the review that was stored for the finding as it still is", () => {
    const document = documentOf([pic("photo")], [], { language: "en" });
    const found = checkSite(document);
    const missing = of(found, "IMAGE_MISSING_ALT")[0]!;
    const review = (fingerprint: string) => ({ ...document, quality_reviews: [{ rule: missing.rule, node_id: parseId("photo"), fingerprint, actor: "owner", at: "2026-12-29T00:00:00Z" }] }) as unknown as Document;
    expect(splitDismissed(document, found).dismissed).toEqual([]);
    const marked = splitDismissed(review(`${siteFindingFingerprint(missing)}|intentional`), found);
    expect(marked.dismissed).toEqual([missing]);
    expect(marked.listed).toEqual(found.filter((finding) => finding !== missing));
    // Another finding about the same layer and rule is not covered.
    expect(splitDismissed(review("0|intentional"), found).dismissed).toEqual([]);
  });
});
