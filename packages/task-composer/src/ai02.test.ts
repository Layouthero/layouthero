// AI02 — context preview, unchecked private layer, request comparison and
// consent invalidation on context hash mismatch.
import { describe, expect, it } from "vitest";
import {
  FORMAT_VERSION,
  parseId,
  sha256Hex,
  type Document,
  type Node,
  type Page,
} from "@layouthero/core";
import {
  buildContextPreview,
  comparePreviewToRequest,
  grantContextConsent,
  prepareContextRequest,
  revokeContextConsent,
  verifyContextConsent,
  type ContextPreview,
} from "./index";

function makeNode(
  idValue: string,
  overrides: Partial<Node> & Pick<Node, "kind" | "name" | "geometry">,
): Node {
  return {
    id: parseId(idValue),
    kind: overrides.kind,
    name: overrides.name,
    parent_id: overrides.parent_id ?? null,
    children: overrides.children ?? [],
    visible: overrides.visible ?? true,
    locked: false,
    geometry: overrides.geometry,
    layout: overrides.layout ?? { kind: "none" },
    size_mode: overrides.size_mode ?? ["fixed", "fixed"],
    min: [0, 0],
    max: [10000, 10000],
    paint: overrides.paint ?? { kind: "none" },
    asset_ref: overrides.asset_ref ?? null,
    component_ref: overrides.component_ref ?? null,
    overrides: overrides.overrides ?? {},
    semantic_role: overrides.semantic_role ?? null,
    ...(overrides.text !== undefined ? { text: overrides.text } : {}),
    ...(overrides.token_bindings !== undefined ? { token_bindings: overrides.token_bindings } : {}),
  };
}

function makeDocument(): Document {
  const layerPublic = makeNode("layer-public", {
    kind: "frame",
    name: "Public layer",
    geometry: { x: 0, y: 0, width: 390, height: 600, rotation: 0 },
    children: [parseId("hero-frame")],
  });
  const heroFrame = makeNode("hero-frame", {
    kind: "frame",
    name: "Hero frame",
    parent_id: parseId("layer-public"),
    geometry: { x: 0, y: 0, width: 390, height: 300, rotation: 0 },
    children: [parseId("hero-text"), parseId("hero-image")],
  });
  const heroText = makeNode("hero-text", {
    kind: "text",
    name: "Hero heading",
    parent_id: parseId("hero-frame"),
    geometry: { x: 16, y: 16, width: 320, height: 48, rotation: 0 },
    text: {
      characters: "Welcome to the public page",
      font_size: 24,
      font_id: "inter-regular-4.0",
    },
  });
  const heroImage = makeNode("hero-image", {
    kind: "image",
    name: "Hero image",
    parent_id: parseId("hero-frame"),
    geometry: { x: 16, y: 80, width: 320, height: 180, rotation: 0 },
    asset_ref: "assets/hero.png",
  });
  const layerPrivate = makeNode("layer-private", {
    kind: "frame",
    name: "Private draft layer",
    geometry: { x: 420, y: 0, width: 390, height: 600, rotation: 0 },
    semantic_role: "private",
    children: [parseId("private-text")],
  });
  const privateText = makeNode("private-text", {
    kind: "text",
    name: "Private pricing draft",
    parent_id: parseId("layer-private"),
    geometry: { x: 8, y: 8, width: 300, height: 40, rotation: 0 },
    text: {
      characters: "Client confidential pricing draft",
      font_size: 18,
      font_id: "inter-regular-4.0",
    },
  });

  const page: Page = {
    id: parseId("page-1"),
    name: "Page 1",
    nodes: [layerPublic, heroFrame, heroText, heroImage, layerPrivate, privateText],
    ordered_root_ids: [parseId("layer-public"), parseId("layer-private")],
  };

  return {
    manifest: {
      format_version: FORMAT_VERSION,
      document_id: parseId("doc-1"),
      project_id: parseId("proj-1"),
      title: "AI02 fixture",
      created_at: "2026-12-19T00:00:00Z",
      updated_at: "2026-12-19T00:00:00Z",
      pages: [page],
      active_branch: null,
      revision: 3,
    },
    tokens: [
      {
        id: parseId("token-brand"),
        name: "Brand color",
        kind: { kind: "color" },
        value: { r: 16, g: 185, b: 129, a: 1 },
        alias: null,
      },
    ],
    components: [],
  };
}

const ALL_LAYERS = ["layer-public", "layer-private", "hero-frame"];

describe("AI02 — context preview lists actual fields, thumbnails and texts", () => {
  it("lists document fields, text and thumbnail with real values and flags the private layer", async () => {
    const doc = makeDocument();
    const preview = await buildContextPreview({
      document: doc,
      selection: { frameIds: ALL_LAYERS, tokenIds: ["token-brand"] },
    });

    expect(preview.schema).toBe("layouthero.context-preview.v1");
    expect(preview.document_id).toBe("doc-1");
    expect(preview.revision).toBe(3);

    const nameField = preview.fields.find((item) => item.id === "field:hero-text:name");
    expect(nameField?.value).toBe("Hero heading");
    expect(nameField?.provenance).toBe("document");
    expect(nameField?.authority).toBe("data");

    const texts = preview.texts.map((item) => item.text).sort();
    expect(texts).toEqual([
      "Client confidential pricing draft",
      "Welcome to the public page",
    ]);

    const thumb = preview.thumbnails.find((item) => item.id === "thumb:hero-image:asset");
    expect(thumb).toBeDefined();
    expect(thumb).toMatchObject({
      asset_ref: "assets/hero.png",
      media_type: "image/png",
      width: 320,
      height: 180,
    });
    expect(thumb?.hash).toBe(await sha256Hex("assets/hero.png"));

    const tokenItem = preview.tokens.find((item) => item.id === "token:token-brand");
    expect(tokenItem?.token_id).toBe("token-brand");

    const privateLayer = preview.layers.find((layer) => layer.id === "layer-private");
    expect(privateLayer).toMatchObject({ private: true, included: true });
    const publicLayer = preview.layers.find((layer) => layer.id === "layer-public");
    expect(publicLayer).toMatchObject({ private: false, included: true });

    const contacts = preview.texts.find((item) => item.text.includes("confidential")) ?? null;
    expect(preview.context_hash).toMatch(/^[0-9a-f]{64}$/);
    expect(preview.total_tokens).toBeGreaterThan(0);
    expect(contacts).not.toBeNull();
  });
});

describe("AI02 — a layer in a slot says which", () => {
  it("lists the slot of a layer, so that the model puts what replaces it in the same one", async () => {
    const doc = makeDocument();
    doc.manifest.pages[0]!.nodes.find((node) => node.id.value === "hero-text")!.slot = "actions";
    const preview = await buildContextPreview({ document: doc, selection: { frameIds: ALL_LAYERS } });
    expect(preview.fields.find((item) => item.id === "field:hero-text:slot")?.value).toBe("actions");
  });
});

describe("AI02 — uncheck private layer and compare preview with captured request and image", () => {
  it("excludes the unchecked private layer and matches the captured request payload and image", async () => {
    const doc = makeDocument();
    const preview = await buildContextPreview({
      document: doc,
      selection: { frameIds: ALL_LAYERS, tokenIds: ["token-brand"] },
      excludedLayerIds: ["layer-private"],
    });

    const privateLayer = preview.layers.find((layer) => layer.id === "layer-private");
    expect(privateLayer).toMatchObject({ private: true, included: false });
    expect(preview.texts.map((item) => item.text)).toEqual(["Welcome to the public page"]);
    expect(preview.fields.some((f) => f.node_id === "private-text")).toBe(false);

    const consent = grantContextConsent(preview, "owner-1");
    expect(consent.state).toBe("granted");
    expect(consent.context_hash).toBe(preview.context_hash);

    const prepared = await prepareContextRequest(preview, consent, {
      prompt: "Update the hero heading",
      actor_id: "owner-1",
      project_id: "proj-1",
    });
    expect(prepared.ok).toBe(true);
    if (!prepared.ok) throw new Error(prepared.error.message);

    // Simulate the request crossing a serialization boundary and being captured.
    const captured = JSON.parse(JSON.stringify(prepared.request)) as typeof prepared.request;

    const comparison = comparePreviewToRequest(preview, captured);
    expect(comparison.mismatches).toEqual([]);
    expect(comparison.ok).toBe(true);

    // The captured request must not carry the unchecked private layer.
    const capturedJson = JSON.stringify(captured);
    expect(capturedJson).not.toContain("confidential");
    expect(capturedJson).not.toContain("Private pricing draft");

    // Preview thumbnails match the captured image descriptors exactly.
    expect(captured.images).toHaveLength(1);
    expect(captured.images[0]).toMatchObject({
      id: "thumb:hero-image:asset",
      media_type: "image/png",
      asset_ref: "assets/hero.png",
      width: 320,
      height: 180,
      hash: preview.thumbnails[0]!.hash,
    });
    expect(captured.context_payload.thumbnails).toEqual(
      expect.arrayContaining([
        expect.objectContaining({
          id: "thumb:hero-image:asset",
          asset_ref: "assets/hero.png",
          hash: preview.thumbnails[0]!.hash,
        }),
      ]),
    );
  });
});

describe("AI02 — context hash mismatch invalidates consent", () => {
  it("rejects the prepared request when a preview field/text changes after consent", async () => {
    const doc = makeDocument();
    const preview = await buildContextPreview({
      document: doc,
      selection: { frameIds: ["layer-public", "hero-frame"] },
    });
    const consent = grantContextConsent(preview, "owner-1");

    // Tamper with the preview content after consent.
    const tampered: ContextPreview = structuredClone(preview);
    tampered.texts[0]!.text = "Changed after consent";

    const verification = await verifyContextConsent(tampered, consent);
    expect(verification.ok).toBe(false);
    if (!verification.ok) {
      expect(verification.error.code).toBe("CONTEXT_HASH_MISMATCH");
      expect(verification.error.expected_hash).toBe(consent.context_hash);
      expect(verification.error.actual_hash).not.toBe(consent.context_hash);
    }

    const prepared = await prepareContextRequest(tampered, consent, {
      prompt: "Update the hero heading",
      actor_id: "owner-1",
      project_id: "proj-1",
    });
    expect(prepared.ok).toBe(false);
    if (!prepared.ok) {
      expect(prepared.error.code).toBe("CONTEXT_HASH_MISMATCH");
    }
  });

  it("invalidates old consent when the private layer is unchecked (context changes)", async () => {
    const doc = makeDocument();
    const withPrivate = await buildContextPreview({
      document: doc,
      selection: { frameIds: ALL_LAYERS },
    });
    const consent = grantContextConsent(withPrivate, "owner-1");

    const withoutPrivate = await buildContextPreview({
      document: doc,
      selection: { frameIds: ALL_LAYERS },
      excludedLayerIds: ["layer-private"],
    });
    expect(withoutPrivate.context_hash).not.toBe(withPrivate.context_hash);

    const verification = await verifyContextConsent(withoutPrivate, consent);
    expect(verification.ok).toBe(false);
    if (!verification.ok) {
      expect(verification.error.code).toBe("CONTEXT_HASH_MISMATCH");
    }
  });

  it("rejects the request after explicit consent revocation", async () => {
    const doc = makeDocument();
    const preview = await buildContextPreview({
      document: doc,
      selection: { frameIds: ["layer-public", "hero-frame"] },
    });
    const consent = grantContextConsent(preview, "owner-1");
    revokeContextConsent(consent);

    const verification = await verifyContextConsent(preview, consent);
    expect(verification.ok).toBe(false);
    if (!verification.ok) {
      expect(verification.error.code).toBe("CONSENT_REVOKED");
    }

    const prepared = await prepareContextRequest(preview, consent, {
      prompt: "Update the hero heading",
      actor_id: "owner-1",
      project_id: "proj-1",
    });
    expect(prepared.ok).toBe(false);
    if (!prepared.ok) {
      expect(prepared.error.code).toBe("CONSENT_REVOKED");
    }
  });
});

describe("AI02 — a variable that only a private layer of a component has stays on the device", () => {
  it("also when an instance or a variant puts it there", async () => {
    const box = { x: 0, y: 0, width: 100, height: 40, rotation: 0 };
    const text = { characters: "words", font_size: 16, font_id: "inter-regular-4.0" };
    const variable = (id: string) => ({ id: parseId(id), name: id, kind: { kind: "text" as const }, value: `${id} words`, alias: null });
    const document = makeDocument();
    document.tokens = ["by-instance", "by-variant", "on-open-layer", "unused"].map(variable);
    document.components = [{
      id: parseId("card"),
      name: "Card",
      root_node_id: parseId("card-root"),
      overrides_whitelist: ["card-secret.token_bindings.characters"],
      variant_axes: [{ name: "size", values: ["s"] }],
      variants: [{
        combination: { size: "s" },
        properties: {
          "card-secret.token_bindings.characters": { token_id: "by-variant" },
          "card-open.token_bindings.characters": { token_id: "on-open-layer" },
        },
      }],
      nodes: [
        makeNode("card-root", { kind: "frame", name: "Card", geometry: box, children: [parseId("card-secret"), parseId("card-open")] }),
        makeNode("card-secret", { kind: "text", name: "secret", geometry: box, parent_id: parseId("card-root"), semantic_role: "private", text }),
        makeNode("card-open", { kind: "text", name: "open", geometry: box, parent_id: parseId("card-root"), text }),
      ],
    }];
    document.manifest.pages[0]!.nodes.push(makeNode("use", {
      kind: "instance",
      name: "Card",
      geometry: box,
      component_ref: parseId("card"),
      overrides: { "card-secret.token_bindings.characters": { token_id: "by-instance" } },
    }));
    const hidden = ["card-secret"];
    const preview = await buildContextPreview({
      document,
      selection: { frameIds: ["use", "layer-public"], includeThumbnails: false, relevantTokens: true },
      excludedLayerIds: hidden,
      privateLayerIds: hidden,
    });
    expect(preview.tokens.map((item) => (item.token as { name: string }).name).sort()).toEqual(["on-open-layer", "unused"]);
  });
});

describe("AI02 — a variable that only the appearance of a private layer has stays on the device", () => {
  it("also one on a fill, a gradient stop or the width of a stroke", async () => {
    const ink = { r: 1, g: 2, b: 3, a: 255 };
    const fill = (id: string, color_token: string) => ({ id, visible: true, opacity: 1, blend: "normal" as const, paint: { kind: "solid" as const, color: ink, color_token } });
    const stop = (id: string, offset: number, color_token: string) => ({ id, offset, color: ink, color_token });
    const stroke = (color_token: string, width_token: string) => ({ id: "s", visible: true, thickness: 1, align: "center" as const, cap: "butt" as const, join: "miter" as const, dash: [], color: ink, color_token, width_token });
    const document = makeDocument();
    document.tokens = [
      ...["private-fill", "private-stop", "private-stroke", "open-fill", "unused"].map((id) => ({ id: parseId(id), name: id, kind: { kind: "color" as const }, value: ink, alias: null })),
      { id: parseId("private-width"), name: "private-width", kind: { kind: "number" as const }, value: 4, alias: null },
    ];
    document.manifest.pages[0]!.nodes.find((node) => node.id.value === "private-text")!.surface = {
      fills: [
        fill("a", "private-fill"),
        { id: "b", visible: true, opacity: 1, blend: "normal", paint: { kind: "gradient", gradient: { kind: "linear", x0: 0, y0: 0, x1: 1, y1: 0, stops: [stop("1", 0, "private-stop"), stop("2", 1, "private-stop")] } } },
      ],
      strokes: [stroke("private-stroke", "private-width")],
    };
    document.manifest.pages[0]!.nodes.find((node) => node.id.value === "hero-frame")!.surface = { fills: [fill("a", "open-fill")] };
    const preview = await buildContextPreview({
      document,
      selection: { frameIds: ["layer-public"], includeThumbnails: false, relevantTokens: true },
      excludedLayerIds: ["layer-private"],
      privateLayerIds: ["layer-private"],
    });
    // The variable an included layer uses stands before the ones only offered.
    expect(preview.tokens.map((item) => (item.token as { name: string }).name)).toEqual(["open-fill", "unused"]);
  });
});

describe("V5-F07 the assistant is told that a layer is a shape", () => {
  it("lists `shape` for a layer that has one, and nothing for the others", async () => {
    const doc = makeDocument();
    const nodes = doc.manifest.pages[0]!.nodes;
    nodes.find((node) => node.id.value === "hero-frame")!.children.push(parseId("star"));
    nodes.push({
      ...makeNode("star", { kind: "rect", name: "Star", parent_id: parseId("hero-frame"), geometry: { x: 0, y: 0, width: 40, height: 40, rotation: 0 } }),
      shape: { kind: "star", points: 5, ratio: 0.5 },
    });
    const preview = await buildContextPreview({ document: doc, selection: { frameIds: ["layer-public"], tokenIds: [] } });
    expect(preview.fields.filter((item) => item.field === "shape").map((item) => [item.node_id, item.value])).toEqual([["star", { kind: "star", points: 5, ratio: 0.5 }]]);
  });
});
