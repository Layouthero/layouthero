import * as React from "react";
import { beforeEach, describe, expect, it } from "vitest";
import { cleanup, fireEvent, render, screen } from "@testing-library/react";
import { DocumentStore, parseId, type Document } from "@layouthero/core";
import { setLocale } from "../i18n/index.ts";
import { documentOf, layer, words } from "../test/realDoc.ts";
import { addVariantCommand, createComponentFromNodeCommand, type ComponentCommandResult } from "./componentCommand.ts";
import { VariantRuleForm } from "./VariantRuleForm.tsx";

const store = () =>
  new DocumentStore({
    document: documentOf("Rules", [[
      layer("frame", "card", [10, 10, 200, 100], { rgb: [1, 2, 3] }),
      layer("text", "title", [0, 0, 100, 20], { inside: "card", ...words("Hello") }),
    ]], [], [{ id: parseId("brand"), name: "Brand", kind: { kind: "color" }, value: { r: 9, g: 9, b: 9, a: 255 }, alias: null }]),
  });

/** The form on a stored document, as in the library: every save is one batch. */
function open() {
  const held = store();
  const doc = () => held.getDocument() as Document;
  const run = (built: ComponentCommandResult): boolean => {
    if (!built.ok) throw new Error(built.message);
    const result = held.applyBatch({ expected_revision: held.getRevision(), operations: built.batch.operations });
    if (!result.ok) throw new Error(result.error.message);
    return true;
  };
  const made = createComponentFromNodeCommand({ document: doc(), pageId: "page-1", sourceNodeId: "card", name: "Card" });
  run(made);
  const id = doc().components[0]!.id.value;
  run(addVariantCommand({ document: doc(), componentId: id, name: "Sale", colour: { kind: "hex", hex: "#ff0000" }, axisName: "Kind" }));
  const View = () => {
    const [, again] = React.useReducer((count: number) => count + 1, 0);
    return <VariantRuleForm document={doc()} component={doc().components[0]!} run={(built) => { const ok = run(built); again(); return ok; }} />;
  };
  render(<View />);
  const rules = (value: string) => doc().components[0]!.variants!.find(({ combination }) => combination.Kind === value)!.properties;
  return { held, rules, title: doc().components[0]!.nodes.find(({ kind }) => kind === "text")!.id.value };
}
const pick = (label: string, option: string) => {
  const select = screen.getByLabelText<HTMLSelectElement>(label);
  const found = [...select.options].find(({ text }) => text.trim() === option);
  if (!found) throw new Error(`${label} has ${[...select.options].map(({ text }) => text).join(", ")}`);
  fireEvent.change(select, { target: { value: found.value } });
};
const save = () => fireEvent.click(screen.getByRole("button", { name: "Save the variant change" }));

describe("what a variant changes", () => {
  beforeEach(() => {
    cleanup();
    setLocale("en");
  });

  it("is chosen in ordinary fields: the text and the visibility of a layer, without a key or JSON", () => {
    const { held, rules, title } = open();
    pick("Kind", "Sale");
    pick("Layer", "title");
    pick("Property", "Text");
    expect(screen.getByLabelText("Text")).toHaveValue("Hello");
    fireEvent.change(screen.getByLabelText("Text"), { target: { value: "true" } });
    save();
    // Read as JSON this text was a yes or no, and the rule was refused.
    expect(rules("Sale")).toMatchObject({ [`${title}.text.characters`]: "true" });
    pick("Property", "Visibility");
    pick("Visibility", "Hidden");
    save();
    expect(rules("Sale")).toMatchObject({ [`${title}.visible`]: false });
    expect(held.undo().ok).toBe(true);
    expect(rules("Sale")).not.toHaveProperty(`${title}.visible`);
    expect(screen.queryByText(/JSON/)).toBeNull();
  });

  it("shows the color that is set, and a token takes the place of a color", () => {
    const { rules } = open();
    pick("Kind", "Sale");
    expect(screen.getByLabelText("Color")).toHaveValue("#FF0000");
    const code = screen.getByLabelText("Color");
    fireEvent.change(code, { target: { value: "#00ff00" } });
    fireEvent.blur(code);
    save();
    expect(rules("Sale")).toEqual({ paint: { solid: { r: 0, g: 255, b: 0, a: 255 } } });
    pick("Color from token", "Brand");
    save();
    expect(rules("Sale")).toEqual({ "token_bindings.fill": { token_id: "brand" } });
    expect(screen.getByTestId("variant-rules")).toHaveTextContent("Brand");
  });

  it("is listed by name and can be taken back", () => {
    const { rules } = open();
    expect(screen.queryByTestId("variant-rules")).toBeNull();
    pick("Kind", "Sale");
    expect(screen.getByTestId("variant-rules")).toHaveTextContent("#FF0000");
    fireEvent.click(screen.getByRole("button", { name: /^Delete the change:/ }));
    expect(rules("Sale")).toEqual({});
    expect(screen.queryByTestId("variant-rules")).toBeNull();
  });
});
