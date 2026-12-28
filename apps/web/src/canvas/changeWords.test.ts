import { afterEach, expect, it } from "vitest";
import { parseId, type Component, type Document, type Node } from "@layouthero/core";
import { resetLocaleCacheForTests, setLocale, translateNow } from "../i18n/index.ts";
import { changeName, changesText, choicesText, refusedChangeText } from "./changeWords.ts";

const component = {
  id: parseId("tpl-1234abcd-card"), name: "Card", root_node_id: parseId("tpl-1234abcd-root"), overrides_whitelist: [],
  nodes: [{ id: parseId("tpl-1234abcd-root"), name: "Back", kind: "frame" }, { id: parseId("tpl-1234abcd-box"), name: "Box", kind: "rect" }] as unknown as Node[],
  properties: [{ id: "tpl-1234abcd-title", name: "Title", type: "text", default: "Hi", targets: [] }],
} as unknown as Component;
const document = { components: [component] } as unknown as Document;
const t = translateNow;

afterEach(() => resetLocaleCacheForTests());

it("names a change by its layer or property, and never by an id", () => {
  setLocale("en");
  expect(changeName(t, document, component, "tpl-1234abcd-box.surface.fills")).toBe("Fill of Box");
  expect(changeName(t, document, component, "paint")).toBe("Color of Back");
  expect(changeName(t, document, component, "tpl-1234abcd-title")).toBe("Property Title");
  expect(changeName(t, document, component, "showIcon")).toBe("Property showIcon");
  for (const key of ["tpl-99aabbcc-gone", "tpl-99aabbcc-gone.paint", "tpl-99aabbcc-gone/tpl-99aabbcc-x.paint"]) expect(changeName(t, document, component, key)).not.toContain("99aabbcc");
});

it("says why a change is refused without a key or an id", () => {
  setLocale("en");
  const refused = { code: "override_unsupported", field: "override.tpl-1234abcd-box.paint", params: { field: "tpl-1234abcd-box.paint", target: "Link" }, reason: "raw" };
  expect(refusedChangeText(t, document, component, refused)).toBe("“Link” does not allow the change “Color of Box”.");
  expect(refusedChangeText(t, document, component, { code: "variant_axis_missing", field: "variant.Size", params: { axis: "Size", target: "Link" } })).toBe("“Link” has no choice called “Size”.");
});

it("lists choices and own changes in words, the long list counted", () => {
  setLocale("en");
  expect(choicesText({ Size: "M", State: "Hover" })).toBe("Size: M, State: Hover");
  expect(choicesText({})).toBe("—");
  expect(changesText(t, document, component, {})).toBeNull();
  expect(changesText(t, document, component, { a: 1, b: 1, c: 1, d: 1, e: 1, f: 1, g: 1 })).toBe("Property a, Property b, Property c, Property d, Property e and 2 more");
});
