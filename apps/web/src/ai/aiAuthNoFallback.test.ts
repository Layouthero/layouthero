// @vitest-environment node
// M3-03.02: after an authentication error no other saved model receives anything. The real
// pipeline and adapters run; only `fetch` is a stub.
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { FORMAT_VERSION, parseId, type Document } from "@layouthero/core";
import { ProposalEngine } from "@layouthero/proposal";
import { runAiProposal, setAiProviderFactoryForTests } from "./aiPipeline.ts";
import type { SavedAiProfile } from "./aiProfiles.ts";

const FIRST: SavedAiProfile = { id: "first", name: "First", endpoint: "http://127.0.0.1:65501", model: "a", api: "openai-chat" };
const LEGACY: SavedAiProfile = { id: "legacy", name: "Legacy", endpoint: "http://127.0.0.1:65502/v1", model: "b" };
const SECOND: SavedAiProfile = { id: "second", name: "Second", endpoint: "http://127.0.0.1:65503", model: "c", api: "openai-chat" };

const fakeDocument = (): Document => ({
  manifest: {
    format_version: FORMAT_VERSION, document_id: parseId("doc"), project_id: parseId("proj"), title: "t",
    created_at: "0", updated_at: "0", active_branch: null, revision: 1,
    pages: [{
      id: parseId("page-1"), name: "P", ordered_root_ids: [parseId("frame-1")],
      nodes: [{
        id: parseId("frame-1"), kind: "frame", name: "Hero", parent_id: null, children: [], visible: true, locked: false,
        geometry: { x: 0, y: 0, width: 100, height: 100, rotation: 0 }, layout: { kind: "none" }, size_mode: ["fixed", "fixed"],
        min: [0, 0], max: [10000, 10000], paint: { kind: "none" }, asset_ref: null, component_ref: null, overrides: {}, semantic_role: null,
      }],
    }],
  },
  tokens: [],
  components: [],
});

const urls: string[] = [];
beforeEach(() => {
  urls.length = 0;
  setAiProviderFactoryForTests(null);
  vi.stubGlobal("fetch", vi.fn(async (url: unknown) => {
    urls.push(String(url));
    return new Response("{}", { status: 401 });
  }));
});
afterEach(() => vi.unstubAllGlobals());

describe("authentication error", () => {
  for (const profile of [FIRST, LEGACY]) {
    it(`${profile.id}: is named as such and only the chosen endpoint is contacted`, async () => {
      const result = await runAiProposal({
        profile,
        brief: "Zmień kolor",
        document: fakeDocument(),
        selectionIds: ["frame-1"],
        engine: new ProposalEngine(),
      });
      expect(result.ok ? null : result.failure.kind).toBe("auth_failed");
      expect(urls.length).toBeGreaterThan(0);
      for (const url of urls) expect(url.startsWith(new URL(profile.endpoint).origin)).toBe(true);
      expect(urls.some((url) => url.startsWith(SECOND.endpoint))).toBe(false);
    });
  }
});
