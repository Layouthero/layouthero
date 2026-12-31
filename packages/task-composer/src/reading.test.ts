// What a screen reader hears in the context of a request (`export.reading.1`): the record goes with its layer, but
// never the words of a private or hidden layer, or of anything inside one, whatever the caller leaves out.
import { describe, expect, it } from "vitest";
import { parseDocumentJson } from "@layouthero/core";
import cases from "../../core/src/__fixtures__/screen-reader-cases.json";
import { buildContextPreview } from "./index";

describe("the context of a request", () => {
  it("carries the records of public layers only", async () => {
    const parsed = parseDocumentJson(JSON.stringify(cases.document));
    if (!parsed.ok) throw new Error(parsed.error.message);
    const document = parsed.value;
    const preview = await buildContextPreview({
      document,
      selection: { frameIds: document.manifest.pages[0]!.ordered_root_ids.map((id) => id.value), includeThumbnails: false },
    });
    const sent = preview.items.filter((item) => item.kind === "field" && item.field === "accessibility");
    const ids = sent.map((item) => item.node_id!);
    expect(ids).toContain("face");
    expect(ids.filter((id) => cases.withheld.agent.includes(id))).toEqual([]);
  });
});
