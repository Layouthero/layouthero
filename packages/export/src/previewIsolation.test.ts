// SE10 — preview isolation: acceptance (preview shows the project without
// working data or tokens) and negative probe (unknown origin ignored, document
// saved without changes). Mutations route through the core command API.
import { describe, it, expect } from "vitest";
import {
  DocumentStore,
  parseId,
  type Document,
  type Node,
  type Page,
} from "@layouthero/core";
import { exportHtml } from "./index";
import {
  PREVIEW_CSP,
  PREVIEW_SANDBOX,
  createPreviewSession,
} from "./previewIsolation";

function makeRect(idValue: string, overrides: Partial<Node> = {}): Node {
  return {
    id: parseId(idValue),
    kind: overrides.kind ?? "rect",
    name: overrides.name ?? `rect-${idValue}`,
    parent_id: overrides.parent_id ?? null,
    children: overrides.children ?? [],
    visible: overrides.visible ?? true,
    locked: overrides.locked ?? false,
    geometry: overrides.geometry ?? { x: 0, y: 0, width: 10, height: 10, rotation: 0 },
    layout: overrides.layout ?? { kind: "none" },
    size_mode: overrides.size_mode ?? ["fixed", "fixed"],
    min: overrides.min ?? [0, 0],
    max: overrides.max ?? [100, 100],
    paint: overrides.paint ?? { kind: "none" },
    asset_ref: overrides.asset_ref ?? null,
    component_ref: overrides.component_ref ?? null,
    overrides: overrides.overrides ?? {},
    semantic_role: overrides.semantic_role ?? null,
    text: overrides.text ?? null,
  };
}

function makePage(idValue: string, nodes: Node[], orderedRootIds: string[]): Page {
  return {
    id: parseId(idValue),
    name: `page-${idValue}`,
    nodes,
    ordered_root_ids: orderedRootIds.map((v) => parseId(v)),
  };
}

function makeDocument(pages: Page[]): Document {
  return {
    manifest: {
      format_version: 1,
      document_id: parseId("doc-1"),
      project_id: parseId("proj-1"),
      title: "Preview Test",
      created_at: "2026-12-19T00:00:00Z",
      updated_at: "2026-12-19T00:00:00Z",
      pages,
      active_branch: null,
      revision: 1,
    },
    tokens: [],
    components: [],
  };
}

function makeStore(): DocumentStore {
  const root = makeRect("root", { kind: "frame" });
  return new DocumentStore({ document: makeDocument([makePage("p1", [root], ["root"])]) });
}

const HOST_SECRET = "sk-test-se10-synthetic-host-token-987654";

describe("SE10 preview isolation", () => {
  it("Acceptance: preview shows the project markup without working data or tokens", () => {
    const store = makeStore();
    const exported = exportHtml(store.getDocument(), { format: "html", width: 1440 });
    const projectHtml = exported.files.find((file) => file.path.endsWith(".html"))!.content;
    const session = createPreviewSession({
      store,
      html: projectHtml,
      bridgeToken: "se10-test-token",
    });

    const attrs = session.iframeAttributes();
    expect(attrs.sandbox).toBe(PREVIEW_SANDBOX);
    expect(attrs.sandbox).toBe("allow-scripts");
    expect(attrs.sandbox).not.toContain("allow-same-origin");
    expect(attrs.referrerPolicy).toBe("no-referrer");
    expect(attrs.srcdoc).toContain(projectHtml);
    expect(attrs.srcdoc).toContain('http-equiv="Content-Security-Policy"');
    expect(attrs.srcdoc).toContain("connect-src 'none'");

    const payload = session.previewPayload();
    expect(Object.keys(payload).sort()).toEqual(["bridgeToken", "csp", "html"]);
    expect(payload.csp).toBe(PREVIEW_CSP);
    // The host secret and the store's working data never reach the preview.
    const serialized = JSON.stringify({ attrs, payload });
    expect(serialized).not.toContain(HOST_SECRET);
    expect(serialized).not.toContain("ordered_root_ids");
    expect(serialized).not.toContain("active_branch");
  });

  it("Acceptance: handshake from the allowed origin with the session token is handled", () => {
    const store = makeStore();
    const session = createPreviewSession({ store, html: "<p>project</p>", bridgeToken: "tok" });
    const result = session.handleMessage({
      origin: "null",
      data: { type: "preview:ready", token: "tok" },
    });
    expect(result.handled).toBe(true);
    expect(result.revision).toBe(store.getRevision());
  });

  it("Negative test: unknown origin is ignored and the document is unchanged", () => {
    const store = makeStore();
    const before = store.getRevision();
    const session = createPreviewSession({ store, html: "<p>project</p>", bridgeToken: "tok" });

    const result = session.handleMessage({
      origin: "https://evil.example.com",
      data: {
        type: "preview:apply",
        token: "tok",
        expected_revision: before,
        operations: [{ kind: "SetStyle", id: parseId("root"), paint: { kind: "solid", r: 9, g: 9, b: 9, a: 9 } }],
      },
    });
    expect(result.handled).toBe(false);
    expect(result.reason).toContain("unknown origin");
    expect(store.getRevision()).toBe(before);
  });

  it("Negative test: invalid token or unknown message type is ignored", () => {
    const store = makeStore();
    const before = store.getRevision();
    const session = createPreviewSession({ store, html: "<p>x</p>", bridgeToken: "tok" });

    expect(session.handleMessage({ origin: "null", data: { type: "preview:ready", token: "wrong" } }).handled).toBe(false);
    expect(session.handleMessage({ origin: "null", data: { type: "exfiltrate", token: "tok" } }).handled).toBe(false);
    expect(session.handleMessage({ origin: "null", data: "not-an-object" }).handled).toBe(false);
    expect(store.getRevision()).toBe(before);
  });

  it("Negative test: mutations are denied by default even from the allowed origin", () => {
    const store = makeStore();
    const before = store.getRevision();
    const session = createPreviewSession({ store, html: "<p>x</p>", bridgeToken: "tok" });
    const result = session.handleMessage({
      origin: "null",
      data: {
        type: "preview:apply",
        token: "tok",
        expected_revision: before,
        operations: [{ kind: "SetStyle", id: parseId("root"), paint: { kind: "solid", r: 1, g: 2, b: 3, a: 4 } }],
      },
    });
    expect(result.handled).toBe(false);
    expect(result.reason).toContain("disabled");
    expect(store.getRevision()).toBe(before);
  });

  it("enabled mutations go through the validated command API with undo and stale-revision rejection", () => {
    const store = makeStore();
    const before = store.getRevision();
    const session = createPreviewSession({
      store,
      html: "<p>x</p>",
      bridgeToken: "tok",
      allowMutations: true,
    });
    const operations = [
      { kind: "SetStyle" as const, id: parseId("root"), paint: { kind: "solid" as const, r: 1, g: 2, b: 3, a: 4 } },
    ];

    const applied = session.handleMessage({
      origin: "null",
      data: { type: "preview:apply", token: "tok", expected_revision: before, operations },
    });
    expect(applied.handled).toBe(true);
    expect(applied.revision).toBe(before + 1);
    expect(store.getRevision()).toBe(before + 1);

    // Stale revision is rejected by the command API; document unchanged.
    const stale = session.handleMessage({
      origin: "null",
      data: { type: "preview:apply", token: "tok", expected_revision: before, operations },
    });
    expect(stale.handled).toBe(false);
    expect(stale.reason).toContain("REVISION_CONFLICT");
    expect(store.getRevision()).toBe(before + 1);

    // Undo/redo remain intact through the store.
    const undone = store.undo();
    expect(undone.ok).toBe(true);
    expect(store.getRevision()).toBe(before + 2);
    const redone = store.redo();
    expect(redone.ok).toBe(true);
  });

  it("malformed mutation requests are rejected without touching the document", () => {
    const store = makeStore();
    const before = store.getRevision();
    const session = createPreviewSession({ store, html: "<p>x</p>", bridgeToken: "tok", allowMutations: true });
    const result = session.handleMessage({
      origin: "null",
      data: { type: "preview:apply", token: "tok", expected_revision: "not-a-number", operations: [] },
    });
    expect(result.handled).toBe(false);
    expect(result.reason).toContain("malformed");
    expect(store.getRevision()).toBe(before);
  });
});
