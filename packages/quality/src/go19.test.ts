// GO19 — community publication gates and package comparison (synthetic fixtures).
import { mkdirSync, writeFileSync } from "node:fs";
import { resolve } from "node:path";
import { describe, expect, it } from "vitest";
import {
  DocumentStore,
  validateStrict,
  type Document,
  type Id,
  type Node,
} from "@layouthero/core";
import {
  buildCommunityPublication,
  comparePublicationPackages,
  renderPackageComparisonMarkdown,
  type CommunityPublishInput,
} from "./communityPublish";

const EVIDENCE_DIR = resolve(process.cwd(), "../../docs/production-plan/evidence/GO19");

function id(value: string): Id {
  return { value };
}

function minimalDocument(title = "GO19 fixture"): Document {
  const root: Node = {
    id: id("root"),
    kind: "frame",
    name: "root",
    parent_id: null,
    children: [],
    visible: true,
    locked: false,
    geometry: { x: 0, y: 0, width: 400, height: 300, rotation: 0 },
    layout: { kind: "none" },
    size_mode: ["fixed", "fixed"],
    min: [0, 0],
    max: [10_000, 10_000],
    paint: { kind: "solid", r: 250, g: 250, b: 250, a: 255 },
    asset_ref: null,
    component_ref: null,
    overrides: {},
    semantic_role: null,
  };
  return {
    manifest: {
      format_version: 1,
      document_id: id("doc-go19"),
      project_id: id("proj-go19"),
      title,
      created_at: "2026-12-19T12:00:00.000Z",
      updated_at: "2026-12-19T12:00:00.000Z",
      pages: [{ id: id("page-1"), name: "Page", nodes: [root], ordered_root_ids: [id("root")] }],
      active_branch: null,
      revision: 3,
    },
    tokens: [],
    components: [],
  };
}

const FIXTURE_ASSET_BYTES = new Uint8Array([1, 2, 3, 4]);
const FIXTURE_ASSET_SHA = "9f64a747e1b97f131fabb6b447296c9b6f0201e79fb3c5356e6c77e89b6a806a";

function baseInput(overrides: Partial<CommunityPublishInput> = {}): CommunityPublishInput {
  const document = minimalDocument();
  const assetSha = FIXTURE_ASSET_SHA;
  return {
    publicationId: "pub-fixture-001",
    author: { id: "author-1", displayName: "Fixture Author" },
    projectLicense: "MIT",
    document,
    manifest: {
      assets: {
        [assetSha]: {
          sha256: assetSha,
          mime_type: "image/png",
          byte_size: 4,
          dimensions: { width: 1, height: 1 },
          license: "MIT",
          source: "Fixture Studio",
        },
      },
    },
    assets: { [assetSha]: FIXTURE_ASSET_BYTES },
    assetRights: { [assetSha]: { rightsGranted: true, license: "MIT", attribution: "Fixture Studio" } },
    comments: [
      { id: "c1", body: "public note", visibility: "public", authorId: "author-1" },
      { id: "c2", body: "INTERNAL reviewer only", visibility: "internal", authorId: "mod-1" },
      { id: "c3", body: "private brainstorm", visibility: "private", authorId: "author-1" },
    ],
    privateSidecar: { reviewerEmail: "reviewer@example.com" },
    ...overrides,
  };
}

describe("GO19 — Publikacja społecznościowa", () => {
  it("Odbiór: remix keeps attribution and license, strips private comments and secrets", async () => {
    const input = baseInput({
      remix: {
        sourcePublicationId: "pub-parent",
        sourceAuthorDisplayName: "Original Creator",
        sourceLicense: "CC0-1.0",
        remixedAt: "2026-12-18T00:00:00.000Z",
      },
    });
    const built = await buildCommunityPublication(input);
    expect(built.ok).toBe(true);
    if (!built.ok) return;

    expect(built.publication.manifest.attribution.remix?.sourceAuthorDisplayName).toBe("Original Creator");
    expect(built.publication.manifest.attribution.projectLicense).toBe("MIT");
    expect(built.publication.manifest.strippedPrivateCommentCount).toBe(2);
    expect(built.publication.documentJson).not.toContain("private brainstorm");
    expect(built.publication.documentJson).not.toContain("INTERNAL reviewer");
    expect(built.publication.publicComments).toHaveLength(1);

    const comparison = comparePublicationPackages(input, built.publication);
    expect(comparison.ok).toBe(true);

    if (process.env.GO19_WRITE === "1") {
      mkdirSync(EVIDENCE_DIR, { recursive: true });
      writeFileSync(resolve(EVIDENCE_DIR, "package-comparison.md"), renderPackageComparisonMarkdown(comparison));
    }
  });

  it("Próba negatywna: asset without redistribution rights blocks publication", async () => {
    const input = baseInput();
    const sha = Object.keys(input.manifest.assets)[0]!;
    input.assetRights[sha] = { rightsGranted: false, license: "MIT" };
    const blocked = await buildCommunityPublication(input);
    expect(blocked.ok).toBe(false);
    if (blocked.ok) return;
    expect(blocked.code).toBe("ASSET_RIGHTS_DENIED");
  });

  it("Próba negatywna: prohibited license on asset blocks publication", async () => {
    const input = baseInput();
    const sha = Object.keys(input.manifest.assets)[0]!;
    input.assetRights[sha] = { rightsGranted: true, license: "GPL-2.0-only" };
    const blocked = await buildCommunityPublication(input);
    expect(blocked.ok).toBe(false);
    if (blocked.ok) return;
    expect(blocked.code).toBe("ASSET_LICENSE_UNRESOLVED");
  });

  it("Próba negatywna: embedded secret in sidecar blocks publication", async () => {
    const input = baseInput({
      extraTextArtifacts: [
        {
          path: "notes.txt",
          content: "api_key=abcdefghijklmnopqrstuvwxyz123456",
        },
      ],
    });
    const blocked = await buildCommunityPublication(input);
    expect(blocked.ok).toBe(false);
    if (blocked.ok) return;
    expect(blocked.code).toBe("SECRET_DETECTED");
  });

  it("document store unchanged by publication gate (read-only)", async () => {
    const validated = validateStrict(minimalDocument("unchanged"));
    expect(validated.ok).toBe(true);
    if (!validated.ok) return;
    const store = new DocumentStore({ document: validated.value });
    const before = store.getDocument().manifest.revision;
    const input = baseInput({ document: store.getDocument() });
    const result = await buildCommunityPublication(input);
    expect(result.ok).toBe(true);
    expect(store.getDocument().manifest.revision).toBe(before);
  });
});