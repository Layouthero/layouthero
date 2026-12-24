import { fromProjectMenu } from "../test/designBar.ts";
import { describe, expect, it } from "vitest";
import { pl } from "../i18n/index.ts";
import { act, fireEvent, render, screen, waitFor } from "@testing-library/react";
import * as React from "react";
import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { DocumentStore, type ApplyResult, type CommandResult } from "@layouthero/core";
import { Design } from "./Design";
import { applyCanvasCommand, previewCanvasCommand } from "../canvas/connectCanvas.ts";
import { openCanvasRenderer } from "../canvas/wasmArtifact.ts";
import { collectImageLayers } from "../canvas/assetLayers.ts";
import { grid4Png } from "../test/pngFixture.ts";
import { instantiateStarterKit, starterKitAssetDrafts } from "../kits/starterKits";
import {
  createCheckpointRepository,
  createProjectSession,
  type IndexedDbCheckpointRepository,
} from "../storage/index.ts";
import {
  MockIndexedDbEnvironment,
  createMockBroadcastChannelBus,
} from "../storage/__tests__/mockIndexedDb.ts";
import { packArchive, unpackArchive } from "@layouthero/core";

const SVG = `<svg xmlns="http://www.w3.org/2000/svg" width="12" height="12" viewBox="0 0 12 12"><rect width="12" height="12" fill="#336699"/></svg>`;

function createRepo(env: MockIndexedDbEnvironment, tabId: string): IndexedDbCheckpointRepository {
  let tick = 0;
  return createCheckpointRepository({
    dbName: "layouthero-design-assets",
    tabId,
    indexedDB: env.factory,
    broadcastChannelFactory: createMockBroadcastChannelBus(),
    now: () => new Date(Date.UTC(2026, 11, 17, 12, 0, tick++)),
  });
}

function renderDesign(repository: IndexedDbCheckpointRepository, projectId: string, document: ReturnType<DocumentStore["getDocument"]>, pageId: string) {
  const session = createProjectSession({
    repository,
    projectId,
    initialProject: {
      projectId,
      documentId: document.manifest.document_id.value,
      title: document.manifest.title,
      document,
      revision: 1,
      documentRevision: document.manifest.revision,
      writerTabId: repository.getTabId(),
      createdAt: document.manifest.created_at,
      updatedAt: document.manifest.updated_at,
      migrated: false,
      migrationBackup: null,
      history: null,
      namedPoints: [],
    },
    autosaveDebounceMs: null,
  });
  const view = render(
    <Design
      document={document}
      pageId={pageId}
      onCommand={() => ({ ok: true, value: { revision: 1, changed_ids: [], undo_ref: 0 } }) as CommandResult<ApplyResult>}
      loadRenderer={() => new Promise(() => undefined)}
      assetPersistence={{
        load: () => session.listAssets(),
        save: (draft) => session.putAsset(draft),
        remove: (sha256) => session.deleteAsset(sha256),
      }}
    />,
  );
  return { ...view, session };
}

const wasmPath = path.resolve(
  path.dirname(fileURLToPath(import.meta.url)),
  "../../../../target/wasm32-unknown-unknown/release/lh_adapter.wasm",
);
const itWithWasm = fs.existsSync(wasmPath) || process.env.CI ? it : it.skip; // CI has the artifacts: fail there, never skip

describe("Design asset persistence", () => {
  it("shows starter SVG bytes in Assets after a repository reload", async () => {
    const env = new MockIndexedDbEnvironment();
    const repo = createRepo(env, "tab-design");
    const initialDocument = instantiateStarterKit("kit-saas", "Lasting SaaS");
    const created = await repo.createProject({
      title: "Lasting SaaS",
      initialDocument,
      initialAssets: starterKitAssetDrafts("kit-saas"),
    });
    expect(created.ok).toBe(true);
    if (!created.ok) return;
    const pageId = created.value.document.manifest.pages[0]!.id.value;

    const first = renderDesign(repo, created.value.projectId, created.value.document, pageId);
    fromProjectMenu("Zasoby…");
    await waitFor(() => {
      expect(screen.getByText("Licencja: CC0-1.0")).toBeInTheDocument();
      expect(screen.getByText(/ · 96 × 32 · /)).toBeInTheDocument();
    });
    first.session.dispose();
    first.unmount();

    const reloaded = createRepo(env, "tab-design-reload");
    const opened = await reloaded.open(created.value.projectId);
    expect(opened.ok).toBe(true);
    if (!opened.ok) return;
    const second = renderDesign(
      reloaded,
      opened.value.projectId,
      opened.value.document,
      opened.value.document.manifest.pages[0]!.id.value,
    );
    fromProjectMenu("Zasoby…");
    await waitFor(() => {
      expect(screen.getByText("Licencja: CC0-1.0")).toBeInTheDocument();
      expect(screen.getByText(/ · 96 × 32 · /)).toBeInTheDocument();
    });
    const img = second.container.querySelector("img");
    expect(img?.getAttribute("src") ?? "").toContain("data:image/svg+xml;base64,");
    second.session.dispose();
    second.unmount();
  });

  it("keeps an imported SVG available after the design screen is opened again", async () => {
    const env = new MockIndexedDbEnvironment();
    const repo = createRepo(env, "tab-import");
    const created = await repo.createProject({
      projectId: "proj-import",
      documentId: "doc-import",
      title: "Import",
    });
    expect(created.ok).toBe(true);
    if (!created.ok) return;
    const pageId = created.value.document.manifest.pages[0]!.id.value;
    const first = renderDesign(repo, created.value.projectId, created.value.document, pageId);

    fromProjectMenu("Importuj…");
    const input = screen.getByLabelText(/wybierz plik svg/i);
    const file = new File([SVG], "mark.svg", { type: "image/svg+xml" });
    fireEvent.change(input, { target: { files: [file] } });
    await waitFor(() => {
      expect(screen.getByRole("button", { name: /potwierdź import/i })).toBeEnabled();
    });
    fireEvent.click(screen.getByRole("button", { name: /potwierdź import/i }));

    fromProjectMenu("Zasoby…");
    await waitFor(() => {
      expect(screen.getByText(/^SVG · /)).toBeInTheDocument();
    });
    first.session.dispose();
    first.unmount();

    const reloaded = createRepo(env, "tab-import-reload");
    const opened = await reloaded.open(created.value.projectId);
    expect(opened.ok).toBe(true);
    if (!opened.ok) return;
    const second = renderDesign(reloaded, opened.value.projectId, opened.value.document, pageId);
    fromProjectMenu("Zasoby…");
    await waitFor(() => {
      expect(screen.getByText(/^SVG · /)).toBeInTheDocument();
    });
    const listed = await reloaded.listProjectAssets(created.value.projectId);
    expect(listed.ok).toBe(true);
    if (listed.ok) {
      expect(listed.value.rejected).toEqual([]);
      expect(new TextDecoder().decode(listed.value.assets[0]!.bytes)).toContain("<svg");
      expect(listed.value.assets[0]!.bytes).not.toEqual(new Uint8Array());
    }
    second.session.dispose();
    second.unmount();
  });

  it(".lhproj pack/unpack roundtrip preserves starter kit document and assets", async () => {
    const kit = instantiateStarterKit("kit-saas", "Roundtrip Test");
    const drafts = starterKitAssetDrafts("kit-saas");

    const assetBytesMap: Record<string, Uint8Array> = {};
    const manifest = { assets: {} as Record<string, { sha256: string; mime_type: string; byte_size: number; dimensions: { width: number; height: number } }> };
    for (const draft of drafts) {
      assetBytesMap[draft.sha256] = draft.bytes;
      manifest.assets[draft.sha256] = {
        sha256: draft.sha256,
        mime_type: draft.mimeType,
        byte_size: draft.bytes.byteLength,
        dimensions: { width: draft.width, height: draft.height },
      };
    }

    const packed = await packArchive({ document: kit, assets: assetBytesMap, manifest });
    expect(packed.ok).toBe(true);
    if (!packed.ok || !packed.archive || !packed.entries) return;

    const unpacked = await unpackArchive(packed.entries);
    expect(unpacked.ok).toBe(true);
    if (!unpacked.ok || !unpacked.archive) return;

    expect(unpacked.archive.document).toEqual(kit);
    expect(Object.keys(unpacked.archive.assets).sort()).toEqual(
      Object.keys(assetBytesMap).sort()
    );
    for (const [sha, bytes] of Object.entries(assetBytesMap)) {
      expect(unpacked.archive.assets[sha]).toEqual(bytes);
    }

    // Verify recovered document is valid
    const recoveredDoc = unpacked.archive.document as { manifest: { title: string; document_id: { value: string }; project_id: { value: string }; pages: unknown[]; revision: number; }; tokens: unknown[]; components: unknown[]; };
    expect(recoveredDoc.manifest.title).toBe("Roundtrip Test");
    expect(recoveredDoc.components.length).toBeGreaterThan(0);
    expect(recoveredDoc.tokens.length).toBeGreaterThan(0);
  });

  itWithWasm("M2-02.02: the same image imported twice is one asset; deleting one layer keeps the other working", async () => {
    const env = new MockIndexedDbEnvironment();
    const repository = createRepo(env, "tab-usage");
    const created = await repository.createProject({ projectId: "proj-usage", documentId: "doc-usage", title: "Usage" });
    expect(created.ok).toBe(true);
    if (!created.ok) return;
    const store = new DocumentStore({ document: created.value.document });
    const pageId = created.value.document.manifest.pages[0]!.id.value;
    const session = createProjectSession({ repository, projectId: "proj-usage", initialProject: created.value, autosaveDebounceMs: null });

    function Harness() {
      const [doc, setDoc] = React.useState(() => store.getDocument());
      return (
        <Design
          document={doc}
          pageId={pageId}
          loadRenderer={() => new Promise(() => undefined)}
          onPreview={(batch) => previewCanvasCommand(store, batch)}
          onCommand={(batch) => {
            const result = applyCanvasCommand(store, batch);
            if (result.ok) setDoc(store.getDocument());
            return result;
          }}
          assetPersistence={{
            load: () => session.listAssets(),
            save: (draft) => session.putAsset(draft),
            remove: (sha256) => session.deleteAsset(sha256),
          }}
        />
      );
    }
    const view = render(<Harness />);
    const png = grid4Png();

    const imageLayers = () => store.getDocument().manifest.pages[0]!.nodes.filter((node) => node.asset_ref);
    // Each import of the identical file places one layer; both point at one stored asset.
    for (let round = 1; round <= 2; round += 1) {
      fromProjectMenu("Importuj…");
      const file = new File([png.slice().buffer as ArrayBuffer], "same.png", { type: "image/png" });
      fireEvent.change(screen.getByLabelText(/wybierz plik svg/i), { target: { files: [file] } });
      await waitFor(() => expect(screen.getByRole("button", { name: /potwierdź import/i })).toBeEnabled());
      fireEvent.click(screen.getByRole("button", { name: /potwierdź import/i }));
      await waitFor(() => expect(imageLayers()).toHaveLength(round));
    }
    const stored = await repository.listProjectAssets("proj-usage");
    expect(stored.ok && stored.value.assets).toHaveLength(1);
    const [first, second] = imageLayers();
    expect(first!.asset_ref).toBe(second!.asset_ref);

    fromProjectMenu("Zasoby…");
    expect(screen.getByText("Używany przez warstwy: 2")).toBeInTheDocument();
    expect(screen.getByRole("button", { name: "Usuń same" })).toHaveAttribute("title", pl["assets.removeUsed"]);
    fireEvent.click(screen.getByRole("button", { name: "Zamknij" }));

    act(() => {
      const removed = applyCanvasCommand(store, {
        expected_revision: store.getRevision(),
        operations: [{ kind: "DeleteNode", id: first!.id }],
      });
      expect(removed.ok).toBe(true);
    });
    view.unmount();
    const after = render(<Harness />);
    fromProjectMenu("Zasoby…");
    expect(await screen.findByText("Używany przez warstwy: 1")).toBeInTheDocument();
    expect(screen.getByRole("button", { name: "Usuń same" })).toHaveAttribute("title", pl["assets.removeUsed"]);
    // The list leads to the remaining layer.
    fireEvent.click(screen.getByRole("button", { name: new RegExp(`^${second!.name} w: `) }));
    expect(after.container.ownerDocument.querySelector(`[data-selection-ids="${second!.id.value}"]`)).not.toBeNull();

    // The remaining layer still draws: the canvas asset pass has its layer on the engine's box and
    // the one stored asset still holds the imported bytes; nothing is reported missing.
    const left = await repository.listProjectAssets("proj-usage");
    expect(left.ok && left.value.assets).toHaveLength(1);
    if (!left.ok) return;
    expect([...left.value.assets[0]!.bytes]).toEqual([...png]);
    const renderer = await openCanvasRenderer(new Uint8Array(fs.readFileSync(wasmPath)));
    try {
      const page = store.getDocument().manifest.pages[0]!;
      const layers = collectImageLayers(page, renderer.projectShapes(store.getDocument(), 160, 120).nodes);
      expect(layers).toEqual([
        expect.objectContaining({ nodeId: second!.id.value, sha256: left.value.assets[0]!.sha256, width: 4, height: 4 }),
      ]);
    } finally {
      renderer.dispose();
    }
    expect(after.container.ownerDocument.querySelector("[data-missing-asset]")).toBeNull();
    session.dispose();
  }, 120_000);
});
