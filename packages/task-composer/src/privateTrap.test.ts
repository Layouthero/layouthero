// What the assistant sends of a project whose secret is reached by one way at a time.
import { expect, it } from "vitest";
import { withheldLayerIds } from "@layouthero/core";
import { MARKER, TRAP_PLACES, TRAP_WAYS, privateTrap } from "../../core/src/privateTrap.fixture";
import { buildContextPreview } from "./context-preview";

it.each(Object.keys(TRAP_WAYS).flatMap((way) => TRAP_PLACES.map((place) => [way, place] as const)))("sends nothing of the secret: %s, %s", async (way, place) => {
  const document = privateTrap(way, place);
  const frameIds = document.manifest.pages[0]!.ordered_root_ids.map((id) => id.value);
  // The assistant names every withheld layer, Review only the frames a person cleared and what is private inside others.
  for (const excludedLayerIds of [withheldLayerIds(document), withheldLayerIds(document).filter((id) => id.endsWith("-frame") || !id.startsWith("zanzibar") || !place.startsWith("inside"))]) {
    const { items } = await buildContextPreview({ document, selection: { frameIds, relevantTokens: true }, excludedLayerIds });
    expect(items.length).toBeGreaterThan(0);
    const told = items.filter((item) => MARKER.test(JSON.stringify({ ...item, digest: undefined }))).map((item) => `${item.id}: ${JSON.stringify(item).match(MARKER)![0]}`);
    expect(told).toEqual([]);
  }
});

it("still sends the variables of the same layer when it is in sight", async () => {
  const silent: string[] = [];
  for (const way of Object.keys(TRAP_WAYS)) {
    const document = privateTrap(way, "in sight");
    const layer = document.manifest.pages[0]!.nodes.find((node) => node.id.value === "zanzibar-layer");
    const variables = document.tokens.filter((token) => MARKER.test(token.id.value)).map((token) => token.id.value);
    if (!layer || variables.length === 0) continue;
    const { tokens } = await buildContextPreview({ document, selection: { frameIds: ["zanzibar-layer"], relevantTokens: true }, excludedLayerIds: withheldLayerIds(document) });
    const sent = tokens.map((item) => item.token_id);
    if (!variables.every((id) => sent.includes(id))) silent.push(way);
  }
  expect(silent).toEqual([]);
});
