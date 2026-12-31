// The assistant writes words for a person, so it is told the chosen language of the project and of a frame's page
// (export.reading.1), and keeps the language of CJK text layers when editing their characters.
import { describe, expect, it } from "vitest";
import { FORMAT_VERSION, parseId, type Document, type Node } from "@layouthero/core";
import { buildAiContext, buildAiPrompt, prepareAiRequest } from "./aiContext.ts";
import { buildOpenAiSystemPrompt } from "./aiSystemPrompt.ts";
import { documentOf, layer, words } from "../test/realDoc.ts";
import { TEST_PROFILE } from "./aiTest.fixture.ts";

describe("what the assistant sends about the language of a text", () => {
  it("is with the text, so writing the text back keeps it", async () => {
    const said = words("日本", 16) as Partial<Node>;
    const text = layer("text", "Greeting", [8, 8, 100, 40], { ...said, text: { ...said.text!, language: "ko" } });
    const context = await buildAiContext(documentOf("Language", [[text]]), []);
    expect(context.text).toContain('"language":"ko"');
  });

  it("is one of the fields the instructions name", () => {
    expect(buildOpenAiSystemPrompt()).toContain('language ("zh-Hans", "zh-Hant", "ja" or "ko")');
  });
});

const frame = (id: string): Node => ({
  id: parseId(id), kind: "frame", name: id, parent_id: null, children: [], visible: true, locked: false,
  geometry: { x: 0, y: 0, width: 100, height: 100, rotation: 0 }, layout: { kind: "none" }, size_mode: ["fixed", "fixed"],
  min: [0, 0], max: [10000, 10000], paint: { kind: "none" }, asset_ref: null, component_ref: null, overrides: {}, semantic_role: null,
});
const doc = (project?: string, page?: string): Document => ({
  manifest: {
    format_version: FORMAT_VERSION, document_id: parseId("doc"), project_id: parseId("proj"), title: "t", created_at: "0",
    updated_at: "0", active_branch: null, revision: 1, ...(project ? { language: project } : {}),
    pages: [
      { id: parseId("p1"), name: "A", nodes: [frame("one")], ordered_root_ids: [parseId("one")] },
      { id: parseId("p2"), name: "B", nodes: [frame("two")], ordered_root_ids: [parseId("two")], ...(page ? { language: page } : {}) },
    ],
  },
  tokens: [], components: [],
});
const sent = async (document: Document) => JSON.parse((await buildAiContext(document, [])).text) as { languages?: unknown };

describe("the language in a request to the assistant", () => {
  it("names the project's and that of a page that has its own", async () => {
    expect((await sent(doc("pl", "en-GB"))).languages).toEqual({ project: "pl", frames: { two: "en-GB" } });
    expect((await sent(doc("pl"))).languages).toEqual({ project: "pl" });
    expect((await sent(doc(undefined, "de"))).languages).toEqual({ frames: { two: "de" } });
    expect((await buildAiContext(doc("pl", "de"), ["one"])).text).not.toContain('"de"');
  });

  it("tells the model to write in it, and leaves a request without a language as it was", async () => {
    const request = async (document: Document) => (await prepareAiRequest({ profile: TEST_PROFILE, brief: "Add alt text", document, selectionIds: [] })).prompt;
    expect(await request(doc("pl"))).toContain("write texts, alt texts and labels in it");
    const plain = await request(doc());
    expect(plain).not.toContain("alt texts and labels in it");
    expect(plain).not.toContain('"languages"');
    expect(buildAiPrompt("b", "{}")).not.toContain("alt texts and labels in it");
  });
});
