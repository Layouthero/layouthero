// Design tokens in the AI context: name, type and value of what an edit may bind, inside the size
// limit, and nothing of private or hidden layers.
import { afterEach, describe, expect, it } from "vitest";
import { FORMAT_VERSION, parseId, type Document, type Node, type Token } from "@layouthero/core";
import { ProposalEngine } from "@layouthero/proposal";
import { aiRequestDataClasses, buildAiContext, runAiProposal, setAiProviderFactoryForTests } from "./aiPipeline.ts";
import { translate } from "../i18n/index.ts";
import { tokenFactsText } from "./AiRequestPreview.tsx";
import { FakeProvider, TEST_PROFILE } from "./aiTest.fixture.ts";

const node = (id: string, parent: string | null, extra: Partial<Node> = {}): Node => ({
  id: parseId(id), kind: "frame", name: `name-${id}`, parent_id: parent ? parseId(parent) : null, children: [], visible: true,
  locked: false, geometry: { x: 0, y: 0, width: 100, height: 100, rotation: 0 }, layout: { kind: "none" },
  size_mode: ["fixed", "fixed"], min: [0, 0], max: [10000, 10000], paint: { kind: "none" }, asset_ref: null,
  component_ref: null, overrides: {}, semantic_role: null, ...extra,
});
const color = (id: string, r: number, extra: Partial<Token> = {}): Token => ({
  id: parseId(id), name: `name.${id}`, kind: { kind: "color" }, value: { r, g: 0, b: 0, a: 255 }, alias: null, ...extra,
});
const fill = (id: string) => ({ token_bindings: { fill: parseId(id) } });

const doc = (tokens?: Token[]): Document => ({
  manifest: {
    format_version: FORMAT_VERSION, document_id: parseId("doc"), project_id: parseId("proj"), title: "t",
    created_at: "0", updated_at: "0", active_branch: null, revision: 1,
    pages: [{
      id: parseId("page-1"), name: "P", ordered_root_ids: ["frame-a", "frame-b", "frame-off"].map((id) => parseId(id)),
      nodes: [
        node("frame-a", null, { children: [parseId("off-inside")], ...fill("used") }),
        node("off-inside", "frame-a", { visible: false, children: [parseId("off-deep")], ...fill("off-only") }),
        node("off-deep", "off-inside", { kind: "text", text: { characters: "HIDDEN copy", font_size: 12, font_id: "inter-regular-4.0" } }),
        node("frame-b", null, { semantic_role: "private", ...fill("secret-alias") }),
        node("frame-off", null, { visible: false }),
      ],
    }],
  },
  tokens: tokens ?? [
    color("free", 1),
    color("secret-alias", 2, { alias: parseId("secret-base") }),
    color("secret-base", 3),
    color("off-only", 4),
    color("used", 5, { alias: parseId("base"), extensions: { vendor: "VENDOR" } }),
    color("base", 6),
    { id: parseId("space"), name: "space.m", kind: { kind: "spacing" }, value: 16, alias: null },
  ],
  components: [],
});

afterEach(() => setAiProviderFactoryForTests(null));

describe("design tokens in the AI context", () => {
  it("sends name, type and resolved value, the tokens the layers use first", async () => {
    const { text, summary } = await buildAiContext(doc(), ["frame-a"]);
    const sent = JSON.parse(text) as { tokens: { id: string }[] };
    expect(sent.tokens.map((token) => token.id)).toEqual(["used", "base", "free", "space"]);
    expect(sent.tokens[0]).toEqual({ id: "used", name: "name.used", type: "color", value: { r: 6, g: 0, b: 0, a: 255 } });
    expect(sent.tokens).toEqual(summary.tokens);
    expect(aiRequestDataClasses(summary, false)).toContain("design-tokens");
    expect(summary.tokens.map((token) => tokenFactsText((key, params) => translate("en", key, params), token))).toEqual([
      "name.used · Color · #060000", "name.base · Color · #060000", "name.free · Color · #010000", "space.m · Spacing · 16 px",
    ]);
  });

  it("never sends private or hidden layers, their names, or a token only they use", async () => {
    const provider = new FakeProvider(() => ({ proposal_id: "p", summary: "", operations: [] }));
    setAiProviderFactoryForTests(async () => provider);
    for (const selectionIds of [[], ["frame-a"], ["frame-a", "frame-b", "frame-off", "off-deep"]]) {
      await runAiProposal({ profile: TEST_PROFILE, brief: "x", document: doc(), selectionIds, engine: new ProposalEngine() });
    }
    expect(provider.calls).toHaveLength(3);
    const serialized = JSON.stringify(provider.calls);
    expect(serialized).toContain("name-frame-a");
    for (const leak of ["frame-b", "frame-off", "off-inside", "off-deep", "HIDDEN", "secret", "off-only", "VENDOR"]) {
      expect(serialized, leak).not.toContain(leak);
    }
    const hiddenOnly = await runAiProposal({ profile: TEST_PROFILE, brief: "x", document: doc(), selectionIds: ["off-deep"], engine: new ProposalEngine() });
    expect(hiddenOnly.ok ? null : hiddenOnly.failure.kind).toBe("context_blocked");
    expect(provider.calls).toHaveLength(3);
  });

  it("says nothing of a token an instance gives only to a private part of its component", async () => {
    const document = doc([color("used", 5), color("part-only", 7)]);
    const page = document.manifest.pages[0]!;
    page.nodes[0]!.children.push(parseId("use"));
    page.nodes.push(node("use", "frame-a", { kind: "instance", component_ref: parseId("c"), overrides: { "part.token_bindings.fill": { token_id: "part-only" } } }));
    document.components = [{
      id: parseId("c"), name: "C", root_node_id: parseId("root"), overrides_whitelist: ["part.token_bindings.fill"],
      nodes: [node("root", null, { children: [parseId("part")] }), node("part", "root", { semantic_role: "private" })],
    }];
    const { text } = await buildAiContext(document, ["frame-a"]);
    expect((JSON.parse(text) as { tokens: { id: string }[] }).tokens.map((token) => token.id)).toEqual(["used"]);
  });

  it("keeps the size limit: whole tokens only, used ones first, and says how many were left out", async () => {
    const many = [...Array.from({ length: 400 }, (_unused, i) => color(`t${i}`, i % 255)), color("used", 9)];
    const { text, summary } = await buildAiContext(doc(many), ["frame-a"]);
    expect(text.length).toBeLessThanOrEqual(12_000);
    expect((JSON.parse(text) as { tokens: { id: string }[] }).tokens[0]!.id).toBe("used");
    expect(summary.tokensOmitted).toBeGreaterThan(0);
    expect(summary.tokenCount + summary.tokensOmitted).toBe(401);
  });
});
