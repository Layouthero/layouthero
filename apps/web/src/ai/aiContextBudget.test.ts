// @vitest-environment node
// AI03: the size limit works on whole fragments, names what it left out and stops the call when the
// mandatory part does not fit. The requests go over real HTTP to a stub on 127.0.0.1.
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { FORMAT_VERSION, parseId, type Document, type Node } from "@layouthero/core";
import { ProposalEngine } from "@layouthero/proposal";
import { buildAiContext, prepareAiRequest, runAiProposal } from "./aiPipeline.ts";
import { saveAiModelSettings } from "./aiModelSettings.ts";
import { removeAiProfile, saveAiProfile } from "./aiProfiles.ts";
import { aiModelSettings } from "./aiModelSettings.ts";
import { startOpenAiStub, type OpenAiStub } from "../test/openaiStubServer.ts";

const node = (id: string, parent: string | null, extra: Partial<Node> = {}): Node => ({
  id: parseId(id), kind: "frame", name: `name-${id}`, parent_id: parent ? parseId(parent) : null, children: [], visible: true,
  locked: false, geometry: { x: 0, y: 0, width: 100, height: 100, rotation: 0 }, layout: { kind: "none" },
  size_mode: ["fixed", "fixed"], min: [0, 0], max: [10000, 10000], paint: { kind: "none" }, asset_ref: null,
  component_ref: null, overrides: {}, semantic_role: null, ...extra,
});
const text = (id: string, characters: string, extra: Partial<Node> = {}) =>
  node(id, "frame-a", { kind: "text", text: { characters, font_size: 12, font_id: "inter-regular-4.0" }, ...extra });
const doc = (children: Node[]): Document => ({
  manifest: {
    format_version: FORMAT_VERSION, document_id: parseId("doc"), project_id: parseId("proj"), title: "t",
    created_at: "0", updated_at: "0", active_branch: null, revision: 1,
    pages: [{
      id: parseId("page-1"), name: "P", ordered_root_ids: [parseId("frame-a")],
      nodes: [node("frame-a", null, { children: children.map((child) => child.id) }), ...children],
    }],
  },
  tokens: [],
  components: [],
});
const HIDDEN = text("hidden-text", "HIDDEN copy", { visible: false });

let stub: OpenAiStub;
const store = new Map<string, string>();
beforeEach(async () => {
  store.clear();
  vi.stubGlobal("window", {
    localStorage: {
      getItem: (key: string) => store.get(key) ?? null,
      setItem: (key: string, value: string) => void store.set(key, value),
      removeItem: (key: string) => void store.delete(key),
    },
  });
  stub = await startOpenAiStub();
});
afterEach(async () => {
  await stub.close();
  vi.unstubAllGlobals();
});

describe("context limit in the real request", () => {
  it("one fragment too many: that fragment is left out whole and named, the rest is complete", async () => {
    const document = doc([text("t1", "a".repeat(200)), text("t2", "b".repeat(200)), HIDDEN]);
    const all = await prepareAiRequest({ profile: stub.profile, brief: "Zmień", document, selectionIds: ["frame-a"] });
    expect(all.summary.omissions.textsOmitted).toEqual([]);
    // Room for everything but one token less than the last text needs.
    saveAiModelSettings(stub.profile, { contextTokens: all.summary.budget.used + 100 - 1, answerTokens: 100 });
    const run = await runAiProposal({ profile: stub.profile, brief: "Zmień", document, selectionIds: ["frame-a"], engine: new ProposalEngine() });
    expect(run.ok ? null : run.failure.kind).toBe("empty");
    const body = stub.requests.find((request) => request.method === "POST")!.body as unknown as { max_tokens: number; messages: { content: string }[] };
    expect(body.max_tokens).toBe(100);
    const prompt = body.messages[1]!.content;
    const sent = JSON.parse(prompt.slice(prompt.indexOf("{\"document_id\""))) as { nodes: Record<string, { geometry?: unknown }>; texts: { node: string }[] };
    expect(sent.texts.map((entry) => entry.node)).toEqual(["t1"]);
    expect(Object.keys(sent.nodes)).toEqual(["frame-a", "t1", "t2"]);
    expect(prompt).toContain("Zmień");
    const shown = await prepareAiRequest({ profile: stub.profile, brief: "Zmień", document, selectionIds: ["frame-a"] });
    expect(shown.prompt).toBe(prompt);
    expect(shown.summary.omissions.textsOmitted).toEqual([{ id: "t2", name: "name-t2" }]);
    expect(shown.summary.budget).toMatchObject({ ownLimit: true, answerReserve: 100 });
    expect(shown.summary.budget.used + 100).toBeLessThanOrEqual(shown.summary.budget.limit);
    expect(JSON.stringify([shown, stub.requests])).not.toContain("HIDDEN");
    expect(JSON.stringify(shown.summary.omissions)).not.toContain("hidden-text");
  });

  it("stops before any request when the mandatory part does not fit", async () => {
    saveAiModelSettings(stub.profile, { contextTokens: 300 });
    const run = await runAiProposal({ profile: stub.profile, brief: "Zmień", document: doc([]), selectionIds: ["frame-a"], engine: new ProposalEngine() });
    expect(run).toMatchObject({ ok: false, failure: { kind: "context_too_large", params: { available: 225 } } });
    expect(stub.requests).toEqual([]);
  });

  it("without the person's limit the document stays bounded, valid JSON, and shortened layers are listed", async () => {
    const { text: json, summary, tooLarge } = await buildAiContext(doc(Array.from({ length: 60 }, (_unused, i) => text(`n${i}`, "x".repeat(500)))), []);
    expect(tooLarge).toBeUndefined();
    expect(json.length).toBeLessThanOrEqual(12_000);
    const sent = JSON.parse(json) as { nodes: Record<string, unknown> };
    expect(sent.nodes["frame-a"]).toHaveProperty("geometry");
    const { layersShortened, layersOmitted, textsOmitted } = summary.omissions;
    expect(layersShortened.length).toBeGreaterThan(0);
    expect(sent.nodes[layersShortened[0]!.id]).toEqual({ kind: "text", name: layersShortened[0]!.name });
    expect(Object.keys(sent.nodes).length + layersOmitted.length).toBe(61);
    expect(summary.textCount + textsOmitted.length).toBe(60);
    expect(summary.budget.used).toBeLessThanOrEqual(summary.budget.limit);
  });

  it("keeps the limit per profile and model, and drops it with the profile", () => {
    saveAiProfile(stub.profile);
    saveAiModelSettings(stub.profile, { contextTokens: 8000 });
    expect(aiModelSettings({ ...stub.profile, model: "other" })).toEqual({});
    removeAiProfile(stub.profile.id);
    expect(aiModelSettings(stub.profile)).toEqual({});
    expect([...store.values()].join()).not.toContain("8000");
  });
});
