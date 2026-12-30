// The code of a text in a variable font of the project.
import { describe, expect, it } from "vitest";
import { DocumentStore, parseId, projectFaceId, type Document } from "@layouthero/core";
import { cardDocument } from "./cases.fixture.ts";
import { codeOfFrame } from "./generate.ts";
import { readChanges } from "./changes.ts";
import { planEdit } from "./operations.ts";
import { withHandDetach } from "../handDetach.ts";
import { withOwnSize } from "../ownSizeByHand.ts";

const SHA = "a".repeat(64);

/** The card with its title in a variable font of the project that goes from weight 1 to 900. */
function set(): Document {
  const made = cardDocument();
  made.fonts = [{ sha256: SHA, family: "Box Axes", name: "box.ttf", weight: 400, weight_range: [1, 900], license: "OFL", source: { kind: "file" } }];
  const title = made.manifest.pages[0]!.nodes.find((node) => node.id.value === "title")!;
  title.text = { ...title.text!, font_id: projectFaceId(SHA, 400) };
  return made;
}

const code = (document: Document) => {
  const made = codeOfFrame(document, "card");
  if (!made.ok) throw new Error(made.reason);
  return made.code;
};

function planned(document: Document, from: string, to: string) {
  const written = code(document);
  expect(written.css).toContain(from);
  return planEdit(document, written, readChanges(written, { html: written.html, css: written.css.replace(from, to) }));
}

function applied(document: Document, from: string, to: string) {
  const plan = planned(document, from, to);
  expect(plan.findings).toEqual([]);
  const store = new DocumentStore({ document });
  const batch = withHandDetach(document, { expected_revision: document.manifest.revision, operations: plan.operations }).batch;
  expect(store.applyBatch(withOwnSize(document, batch))).toMatchObject({ ok: true });
  return store.getDocument().manifest.pages[0]!.nodes.find((node) => node.id.value === "title")!;
}

describe("the weight of a variable font in the code", () => {
  it.each([1, 50, 350, 900])("takes %i", (weight) => {
    expect(applied(set(), "font-weight: 400", `font-weight: ${weight}`).text!.font_id).toBe(projectFaceId(SHA, weight));
  });

  it("says in words that the font has no such weight", () => {
    const plan = planned(set(), "font-weight: 400", "font-weight: 950");
    expect(plan.operations).toEqual([]);
    expect(plan.findings.map((finding) => finding.code)).toEqual(["no_weight"]);
  });
});
