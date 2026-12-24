// GO20 — wires community moderation takedown to real SE15 ExtensionTrustManager.checkTarget.
import { describe, expect, it } from "vitest";
import {
  buildCommunityPublication,
  createCommunityModerationHub,
  type CommunityPublishInput,
} from "@layouthero/quality";
import { createExtensionTrustManager } from "./extensionRevocation";

describe("GO20 SE15 integration", () => {
  it("ExtensionTrustManager satisfies the community revocation hook", async () => {
    const input: CommunityPublishInput = {
      publicationId: "pub-se15-hook",
      author: { id: "author-1", displayName: "Author" },
      projectLicense: "MIT",
      document: {
        manifest: {
          format_version: 1,
          document_id: { value: "doc-1" },
          project_id: { value: "proj-1" },
          title: "Hook",
          created_at: "2026-12-19T00:00:00.000Z",
          updated_at: "2026-12-19T00:00:00.000Z",
          pages: [
            {
              id: { value: "page-1" },
              name: "Page",
              nodes: [
                {
                  id: { value: "root" },
                  kind: "frame",
                  name: "root",
                  parent_id: null,
                  children: [],
                  visible: true,
                  locked: false,
                  geometry: { x: 0, y: 0, width: 100, height: 100, rotation: 0 },
                  layout: { kind: "none" },
                  size_mode: ["fixed", "fixed"],
                  min: [0, 0],
                  max: [10_000, 10_000],
                  paint: { kind: "solid", r: 255, g: 255, b: 255, a: 255 },
                  asset_ref: null,
                  component_ref: null,
                  overrides: {},
                  semantic_role: null,
                },
              ],
              ordered_root_ids: [{ value: "root" }],
            },
          ],
          active_branch: null,
          revision: 1,
        },
        tokens: [],
        components: [],
      },
      manifest: { assets: {} },
      assets: {},
      assetRights: {},
      bundledExtensions: [{ extensionId: "acme.widget", version: "2.0.0" }],
    };
    const built = await buildCommunityPublication(input);
    expect(built.ok).toBe(true);
    if (!built.ok) return;

    const hub = createCommunityModerationHub();
    hub.registerPublication({
      publication: built.publication,
      slug: "se15-hook",
      title: "SE15 hook",
      authorId: "author-1",
    });

    const trust = createExtensionTrustManager();
    trust.revokeVersion({
      extensionId: "acme.widget",
      version: "2.0.0",
      reason: "SE15 withdrawal fixture",
    });

    const result = hub.enforceExtensionRevocations(trust);
    expect(result.ok).toBe(true);
    if (!result.ok) return;
    expect(result.value.hidden).toContain("pub-se15-hook");
  });
});