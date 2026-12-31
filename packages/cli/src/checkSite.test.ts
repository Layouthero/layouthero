import { mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { parseId, type Document, type Node } from "@layouthero/core";
import { checkSite, siteFindingFingerprint } from "@layouthero/export";
import { buildCheckSiteTool, runCheckSite } from "./checkSite";
import { main } from "./index";

type Spec = Partial<Omit<Node, "id" | "children">> & { id: string; name?: string; in?: Spec[] };

function layer(spec: Spec, parent: string | null): Node[] {
  const { id, in: inside = [], ...over } = spec;
  const node = {
    id: parseId(id), kind: "frame", name: spec.name ?? id, parent_id: parent ? parseId(parent) : null,
    children: inside.map((child) => parseId(child.id)), visible: true, locked: false,
    geometry: { x: 0, y: 0, width: 200, height: 40, rotation: 0 }, layout: { kind: "none" }, size_mode: ["fixed", "fixed"],
    min: [0, 0], max: [1000, 1000], paint: { kind: "none" }, asset_ref: null, component_ref: null,
    overrides: {}, semantic_role: null, text: null, surface: null, ...over,
  } as Node;
  return [node, ...inside.flatMap((child) => layer(child, id))];
}

function documentOf(roots: Spec[], extra: { language?: string } = {}): Document {
  return {
    manifest: {
      format_version: 1, document_id: parseId("d"), project_id: parseId("p"), title: "T",
      created_at: "2026-12-26T00:00:00Z", updated_at: "2026-12-26T00:00:00Z",
      pages: [{ id: parseId("pg"), name: "P", ordered_root_ids: roots.map((root) => parseId(root.id)), nodes: roots.flatMap((root) => layer(root, null)) }],
      active_branch: null, revision: 1, ...(extra.language ? { language: extra.language } : {}),
    },
    tokens: [], components: [],
  } as unknown as Document;
}

const bare = (): Document => documentOf([
  { id: "photo-1", name: "Hero picture", kind: "image" },
  { id: "send", name: "Send button", kind: "frame", element: { tag: "button" }, in: [{ id: "word", kind: "text", text: { characters: "Send", font_size: 16, font_id: "inter-regular-4.0" } }] },
]);

let dir: string;
beforeEach(() => { dir = mkdtempSync(join(tmpdir(), "lh-check-site-")); });
afterEach(() => { vi.restoreAllMocks(); rmSync(dir, { recursive: true, force: true }); });

async function run(document: Document, ...args: string[]): Promise<{ code: number; out: string }> {
  const file = join(dir, "design.json");
  writeFileSync(file, JSON.stringify(document));
  const lines: string[] = [];
  vi.spyOn(console, "log").mockImplementation((line) => void lines.push(String(line)));
  vi.spyOn(console, "error").mockImplementation((line) => void lines.push(String(line)));
  const code = await main(["check-site", file, ...args]);
  return { code, out: lines.join("\n") };
}

/** The same design with the finding about the picture dismissed, as the card stores it. */
function dismissed(): Document {
  const document = bare();
  const picture = checkSite(document).find((finding) => finding.rule === "IMAGE_MISSING_ALT")!;
  return { ...document, quality_reviews: [{ rule: picture.rule, node_id: parseId(picture.layerId!), fingerprint: `${siteFindingFingerprint(picture)}|intentional`, actor: "owner", at: "2026-12-29T00:00:00Z" }] } as unknown as Document;
}

describe("layouthero check-site", () => {
  it("counts and lists what the card lists, and names the dismissed apart", async () => {
    const all = checkSite(bare()).length;
    const words = await run(dismissed());
    expect(words.out).toContain(`${all - 1} findings. Dismissed: 1.`);
    expect(words.out).not.toContain("no alt text");
    const json = JSON.parse((await run(dismissed(), "--json")).out);
    expect(json).toMatchObject({ finding_count: all - 1, dismissed_count: 1 });
    expect(json.findings).toHaveLength(all - 1);
    const tool = await buildCheckSiteTool(() => dismissed()).handler({}, undefined as never) as { finding_count: number; dismissed_count: number; findings: Array<{ rule: string }> };
    expect(tool).toMatchObject({ finding_count: all - 1, dismissed_count: 1 });
    expect(tool.findings.map((finding) => finding.rule)).not.toContain("IMAGE_MISSING_ALT");
  });

  it("prints findings in words and exits 0 even with errors", async () => {
    const { code, out } = await run(bare());
    expect(code).toBe(0);
    expect(out).toContain("Hero picture");
    expect(out).toContain("no alt text");
    // The layer's name in words, not its id.
    expect(out).not.toContain("photo-1");
  });

  it("names a private layer by id and rule only", async () => {
    const { code, out } = await run(documentOf([{ id: "secret-1", name: "Secret picture", kind: "image", semantic_role: "private" }]));
    expect(code).toBe(0);
    expect(out).toContain("secret-1");
    expect(out).not.toContain("Secret picture");
  });

  it("prints JSON with the findings and their parts", async () => {
    const { code, out } = await run(bare(), "--json");
    expect(code).toBe(0);
    const parsed = JSON.parse(out);
    expect(parsed.findings).toEqual(expect.arrayContaining([
      expect.objectContaining({ rule: "IMAGE_MISSING_ALT", level: "error", layerId: "photo-1" }),
    ]));
  });

  it("checks one page by name and fails for a page that does not exist", async () => {
    const { code } = await run(bare(), "--page", "P");
    expect(code).toBe(0);
    const missing = await run(bare(), "--page", "Nope");
    expect(missing.code).toBe(1);
    expect(missing.out).toContain("Nope");
  });
});

describe("the engine's boxes", () => {
  const column = (): Document => documentOf([{
    id: "screen", geometry: { x: 0, y: 0, width: 200, height: 200, rotation: 0 }, layout: { kind: "column", gap: 0, padding: { top: 0, right: 0, bottom: 0, left: 0 }, align: "start" } as Node["layout"],
    in: [
      { id: "placed", name: "Placed", kind: "text", geometry: { x: 900, y: 0, width: 100, height: 20, rotation: 0 }, text: { characters: "Placed", font_size: 16, font_id: "inter-regular-4.0" } },
      { id: "cut", name: "Cut", kind: "text", geometry: { x: 0, y: 0, width: 340, height: 20, rotation: 0 }, text: { characters: "Cut", font_size: 16, font_id: "inter-regular-4.0" } },
    ],
  }], { language: "en" });
  const boxes = [{ width: 390, boxes: [
    { id: "screen", x: 0, y: 0, width: 200, height: 200 }, { id: "placed", x: 0, y: 0, width: 100, height: 20 }, { id: "cut", x: 0, y: 20, width: 340, height: 20 },
  ] }];

  it("say in the command what is really cut", () => {
    const lines: string[] = [];
    runCheckSite({ document: column(), layoutProjections: boxes }, ["--json"], (line) => lines.push(line));
    expect(JSON.parse(lines.join("\n")).findings.filter((finding: { rule: string }) => finding.rule === "TEXT_CLIPPED").map((finding: { layerId: string }) => finding.layerId)).toEqual(["cut"]);
  });

  it("say it to an agent, and without an engine the answer names what was not checked", async () => {
    type Answer = { findings: Array<{ rule: string; layerId: string }>; not_checked?: string };
    const cut = (answer: Answer) => answer.findings.filter((finding) => finding.rule === "TEXT_CLIPPED").map((finding) => finding.layerId);
    const withBoxes = await buildCheckSiteTool(column, { layout: async () => boxes }).handler({}, undefined as never) as Answer;
    expect(cut(withBoxes)).toEqual(["cut"]);
    expect(withBoxes.not_checked).toBeUndefined();
    const without = await buildCheckSiteTool(column, { layout: async () => undefined }).handler({}, undefined as never) as Answer;
    expect(cut(without)).toEqual([]);
    expect(without.not_checked).toContain("cut text");
  });

  it("are asked for by the command itself", async () => {
    vi.stubEnv("LAYOUTHERO_ENGINE_WASM", join(dir, "nothing.wasm"));
    try { expect((await run(column())).code).toBe(1); } finally { vi.unstubAllEnvs(); }
  });

  it("leave layers of one name told apart by the layer around them", async () => {
    const { out } = await run(documentOf(["Moss bowl card", "Clay cup card"].map((name, i) => ({ id: `card-${i}`, name, in: [{ id: `photo-${i}`, name: "Photo", kind: "image" as const }] }))));
    expect(out).toContain("“Photo” in “Moss bowl card” is a picture with no alt text");
    expect(out).toContain("“Photo” in “Clay cup card” is a picture with no alt text");
  });

  it("leave a layer without a name told apart by its id", async () => {
    expect((await run(documentOf([{ id: "photo-1", name: "", kind: "image" }]))).out).toContain("layer photo-1 is a picture with no alt text");
  });
});

describe("check_site over MCP", () => {
  it("keeps a finding whose layer lies in a layer with a withheld name, without that name", async () => {
    const document = documentOf([
      { id: "card", name: "Secret card", in: [{ id: "photo-1", name: "Photo", kind: "image" }] },
      { id: "plain", name: "Plain card", in: [{ id: "photo-2", name: "Photo", kind: "image" }] },
      { id: "s", name: "Secret", kind: "image", semantic_role: "private" },
    ], { language: "en" });
    const result = await buildCheckSiteTool(() => document).handler({}, undefined as never) as { findings: Array<Record<string, unknown>> };
    expect(JSON.stringify(result)).not.toContain("Secret card");
    expect(result.findings.filter((finding) => finding.rule === "IMAGE_MISSING_ALT").map((finding) => [finding.layerId, finding.parentName])).toEqual([["photo-1", undefined], ["photo-2", "Plain card"]]);
  });

  it("returns public findings and leaves private layers withheld with a count", async () => {
    const document = documentOf([
      { id: "title", kind: "text", element: { tag: "h1" }, text: { characters: "Title", font_size: 16, font_id: "inter-regular-4.0" } },
      { id: "photo-1", name: "Hero picture", kind: "image" },
      { id: "secret-1", name: "Secret picture", kind: "image", semantic_role: "private" },
    ], { language: "en" });
    const tool = buildCheckSiteTool(() => document);
    const result = await tool.handler({}, undefined as never) as { finding_count: number; withheld?: string; findings: Array<Record<string, unknown>> };
    expect(result.finding_count).toBe(1);
    expect(result.withheld).toBe("1 layer withheld");
    const hero = result.findings.find((finding) => finding.layerId === "photo-1")!;
    expect(hero).toMatchObject({ rule: "IMAGE_MISSING_ALT", level: "error", layerName: "Hero picture" });
    expect(JSON.stringify(result)).not.toContain("secret-1");
    expect(JSON.stringify(result)).not.toContain("Secret picture");
  });

  it("checks one page by name", async () => {
    const tool = buildCheckSiteTool(() => bare());
    await expect(tool.handler({ page: "Nope" }, undefined as never)).rejects.toThrow(/Nope/);
  });
});
