// The words of instances and components are never in a request, so no answer may replace or drop them.
import { afterEach, describe, expect, it } from "vitest";
import { FORMAT_VERSION, parseId, type Component, type Document, type Node, type Operation } from "@layouthero/core";
import { ProposalEngine } from "@layouthero/proposal";
import { runAiProposal, type AiProposalSuccess } from "./aiPipeline.ts";
import { TEST_PROFILE, installFakeAi, resetFakeAi } from "./aiTest.fixture.ts";

afterEach(() => resetFakeAi());

const FACE = "inter-regular-4.0";
const body = (characters: string) => ({ characters, font_size: 16, font_id: FACE });
const id = parseId;

function layer(name: string, value: string, extra: Partial<Node> = {}): Node {
  return {
    id: id(value),
    kind: "frame",
    name,
    parent_id: null,
    children: [],
    visible: true,
    locked: false,
    geometry: { x: 0, y: 0, width: 200, height: 100, rotation: 0 },
    layout: { kind: "none" },
    size_mode: ["fixed", "fixed"],
    min: [0, 0],
    max: [10000, 10000],
    paint: { kind: "none" },
    asset_ref: null,
    component_ref: null,
    overrides: {},
    semantic_role: null,
    ...extra,
  } as Node;
}

function button(key: string, name: string, words: string): Component {
  return {
    id: id(`comp-${key}`),
    name,
    root_node_id: id(`${key}-root`),
    nodes: [
      layer(name, `${key}-root`, { children: [id(`${key}-label`)] }),
      layer(`${name} label`, `${key}-label`, { kind: "text", parent_id: id(`${key}-root`), text: body(words) }),
    ],
    overrides_whitelist: [`${key}-label.text.characters`, "paint"],
    properties: [{ name: "caption", type: "text", default: words, target: `${key}-label.text.characters` }],
    variant_axes: [{ name: "state", values: ["default", "off"], default_value: "default" }],
    variants: [
      { combination: { state: "default" }, properties: {} },
      { combination: { state: "off" }, properties: { [`${key}-label.text.characters`]: "Niedostępne" } },
    ],
  };
}

const paint = { solid: { r: 1, g: 2, b: 3, a: 255 } };
const OWN = { "btn-label.text.characters": "Zamów dzisiaj", paint };
const TYPED = { caption: "Do koszyka" };

function makeDoc(): Document {
  const iso = "2026-12-20T10:00:00.000Z";
  const instance = (name: string, value: string, overrides: Record<string, unknown>) =>
    layer(name, value, { kind: "instance", parent_id: id("frame-1"), component_ref: id("comp-btn"), overrides, variant: { state: "default" } });
  return {
    manifest: {
      format_version: FORMAT_VERSION,
      document_id: id("doc-inst"),
      project_id: id("proj-inst"),
      title: "Instances",
      created_at: iso,
      updated_at: iso,
      pages: [
        {
          id: id("page-1"),
          name: "Page 1",
          nodes: [
            layer("Hero", "frame-1", { children: [id("own"), id("typed")] }),
            instance("Buy", "own", { ...OWN }),
            instance("Cart", "typed", { ...TYPED }),
          ],
          ordered_root_ids: [id("frame-1")],
        },
      ],
      active_branch: null,
      revision: 1,
    },
    tokens: [],
    components: [button("btn", "Button", "Kup teraz")],
  };
}

const rename: Operation = { kind: "UpdateNode", id: id("frame-1"), patch: { name: "Góra" } };

async function propose(operations: Operation[]): Promise<AiProposalSuccess> {
  installFakeAi(() => ({ proposal_id: "p", summary: "Nowe", operations }));
  const result = await runAiProposal({ profile: TEST_PROFILE, brief: "Zmień przycisk", document: makeDoc(), selectionIds: ["frame-1"], engine: new ProposalEngine() });
  if (!result.ok) throw new Error(`${result.failure.kind}: ${result.failure.message} ${JSON.stringify(result.failure)}`);
  return result;
}

const newNodes = (words: string) => button("btn", "Button", words).nodes;
const variants = (words: string) => button("btn", "Button", "Kup teraz").variants!.map((entry) =>
  entry.combination.state === "off" ? { ...entry, properties: { "btn-label.text.characters": words } } : entry,
);

describe("words the model was not shown, outside a plain layer", () => {
  it.each<[string, Operation, string]>([
    ["a new override over one", { kind: "SetOverride", instance_id: id("own"), key: "btn-label.text.characters", value: "Zgadnięte" }, "Buy"],
    ["a new override over the component's", { kind: "SetOverride", instance_id: id("typed"), key: "btn-label.text.characters", value: "Zgadnięte" }, "Cart"],
    ["a text property", { kind: "SetOverride", instance_id: id("typed"), key: "caption", value: "Zgadnięte" }, "Cart"],
    ["a reset of one", { kind: "ResetOverride", instance_id: id("own"), key: "btn-label.text.characters" }, "Buy"],
    ["a component layer's words", { kind: "UpdateComponent", id: id("comp-btn"), patch: { node_patches: [{ id: id("btn-label"), patch: { text: body("Zgadnięte") } }] } }, "Button label"],
    ["replaced component layers", { kind: "UpdateComponent", id: id("comp-btn"), patch: { nodes: newNodes("Zgadnięte") }, confirm: true }, "Button label"],
    ["a variant's words", { kind: "UpdateComponent", id: id("comp-btn"), patch: { variants: variants("Zgadnięte") } }, "Button"],
  ])("%s is left out and the layer is named", async (_, operation, name) => {
    const made = await propose([operation, rename]);
    expect(made.proposal.operations).toEqual([rename]);
    expect(made.keptTexts).toEqual([{ name, reason: "unseen" }]);
  });

  it("the rest of a replaced override record is kept out with it, other fields stay", async () => {
    const made = await propose([{ kind: "UpdateNode", id: id("own"), patch: { name: "Zakup", overrides: { paint } } }]);
    expect(made.proposal.operations).toEqual([{ kind: "UpdateNode", id: id("own"), patch: { name: "Zakup" } }]);
    expect(made.keptTexts).toEqual([{ name: "Buy", reason: "unseen" }]);
  });

  it("a reset of everything resets what holds no words", async () => {
    const made = await propose([{ kind: "ResetOverride", instance_id: id("own") }]);
    expect(made.proposal.operations).toEqual([{ kind: "ResetOverride", instance_id: id("own"), key: "paint" }]);
    expect(made.keptTexts).toEqual([{ name: "Buy", reason: "unseen" }]);
  });

  it("a token cannot take an override with words away", async () => {
    const made = await propose([{ kind: "BindToken", node_id: id("own"), property: "fill", token_id: null, override_key: "btn-label.text.characters" }, rename]);
    expect(made.proposal.operations).toEqual([rename]);
    expect(made.keptTexts).toEqual([{ name: "Buy", reason: "unseen" }]);
  });

  it("leaves alone what keeps every word", async () => {
    const operations: Operation[] = [
      { kind: "SetOverride", instance_id: id("own"), key: "paint", value: { solid: { r: 9, g: 9, b: 9, a: 255 } } },
      { kind: "SetInstanceVariant", instance_id: id("typed"), variant: { state: "off" } },
      { kind: "UpdateComponent", id: id("comp-btn"), patch: { name: "Główny", node_patches: [{ id: id("btn-label"), patch: { name: "Napis" } }] } },
      { kind: "UpdateComponent", id: id("comp-btn"), patch: { variants: variants("Niedostępne") } },
      { kind: "CreateInstance", id: id("new"), component_id: id("comp-btn"), parent_id: id("frame-1") },
      { kind: "SetOverride", instance_id: id("new"), key: "caption", value: "Nowy" },
    ];
    const made = await propose(operations);
    expect(made.proposal.operations).toEqual(operations);
    expect(made.keptTexts).toEqual([]);
  });
});
