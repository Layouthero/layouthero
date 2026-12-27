// The model is sent nothing of a layer that a person does not see, whatever the layer itself stores.
import { describe, expect, it } from "vitest";
import { DocumentStore, parseId, type Node, type Operation, type Token } from "@layouthero/core";
import { buildAiContext, privateLayerIds } from "./aiContext.ts";
import { documentOf, layer, words } from "../test/realDoc.ts";

const onOff = (id: string, value: boolean): Token => ({ id: parseId(id), name: id, kind: { kind: "boolean" }, value, alias: null }) as Token;

describe("what the assistant sends and an on/off variable", () => {
  it("sends nothing of a frame the variable hides, and the frame it shows", async () => {
    const nodes = [
      layer("frame", "Zebra plan", [0, 0, 200, 100]),
      layer("text", "Zebra figure", [8, 8, 100, 40], { ...(words("Zebra secret copy", 16) as Partial<Node>), inside: "Zebra plan" }),
      layer("frame", "Offer", [0, 200, 200, 100], { visible: false }),
      layer("text", "Price", [8, 8, 100, 40], { ...(words("Shown copy", 16) as Partial<Node>), inside: "Offer" }),
    ];
    const [hidden, , shown] = nodes;
    const store = new DocumentStore({ document: documentOf("Hidden", [nodes], [], [onOff("no", false), onOff("yes", true)]) });
    const bound = store.applyBatch({
      expected_revision: store.getRevision(),
      operations: [
        { kind: "BindToken", node_id: hidden!.id, property: "visible", token_id: parseId("no") },
        { kind: "BindToken", node_id: shown!.id, property: "visible", token_id: parseId("yes") },
      ] as Operation[],
    });
    expect(bound).toMatchObject({ ok: true });
    const document = store.getDocument();
    expect(privateLayerIds(document)).toHaveLength(2);
    const context = await buildAiContext(document, []);
    expect(context.text).not.toContain("Zebra");
    expect(context.text).toContain("Shown copy");
  });
});
