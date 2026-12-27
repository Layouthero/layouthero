// Letters typed into a field stay until they are committed or given up. React puts a field on the page first and runs
// its effects a moment later, and any panel can be drawn again while somebody types. Neither may take letters away.
import * as React from "react";
import { createRoot } from "react-dom/client";
import { expect, it } from "vitest";
import { DocumentStore, parseId, type Document } from "@layouthero/core";
import { setLocale } from "../i18n/index.ts";
import { documentOf, layer, words } from "../test/realDoc.ts";
import { addVariantCommand, createComponentFromNodeCommand, createInstanceCommand, type ComponentCommandResult } from "./componentCommand.ts";
import { ComponentLibrarySection } from "./ComponentLibrarySection.tsx";
import { InspectorPanel } from "./InspectorPanel.tsx";
import { LayerTree } from "./LayerTree.tsx";

/** A page with a frame, a text and an instance of a component that has a variant. */
function made(): { document: Document; instance: string } {
  const held = new DocumentStore({
    document: documentOf("Typed", [[
      layer("frame", "card", [10, 10, 200, 100], { rgb: [1, 2, 3] }),
      layer("text", "title", [0, 0, 100, 20], { inside: "card", ...words("Hello") }),
      layer("frame", "box", [300, 10, 200, 100], { rgb: [1, 2, 3] }),
      layer("text", "note", [300, 200, 100, 20], words("Note")),
    ]], [], [{ id: parseId("brand"), name: "Brand", kind: { kind: "color" }, value: { r: 9, g: 9, b: 9, a: 255 }, alias: null }]),
  });
  const run = (built: ComponentCommandResult): void => {
    if (!built.ok) throw new Error(built.message);
    const result = held.applyBatch({ expected_revision: held.getRevision(), operations: built.batch.operations });
    if (!result.ok) throw new Error(result.error.message);
  };
  run(createComponentFromNodeCommand({ document: held.getDocument(), pageId: "page-1", sourceNodeId: "card", name: "Card" }));
  const component = held.getDocument().components[0]!.id.value;
  run(addVariantCommand({ document: held.getDocument(), componentId: component, name: "Sale", colour: { kind: "hex", hex: "#ff0000" }, axisName: "Kind" }));
  run(createInstanceCommand({ document: held.getDocument(), pageId: "page-1", componentId: component, x: 0, y: 400 }));
  const document = held.getDocument();
  return { document, instance: document.manifest.pages[0]!.nodes.find((node) => node.kind === "instance")!.id.value };
}

/** Nothing is stored here: a field that is left with letters in it tries to store them. */
const nothing = () => ({ ok: false as const, error: { code: "refused", message: "Nothing is stored here" } }) as never;
const { document: doc, instance } = made();
const inspector = (id: string) => () => <InspectorPanel document={doc} pageId="page-1" selection={[id]} onCommand={nothing} onSelectionChange={() => {}} />;
const PANELS: Record<string, () => React.ReactElement> = {
  "the forms of a component": () => <ComponentLibrarySection document={doc} pageId="page-1" selectedNode={null} onCommand={nothing} report={() => {}} />,
  "the inspector of a frame": inspector("box"),
  "the inspector of a text": inspector("note"),
  "the inspector of an instance": inspector(instance),
  "the list of layers": () => <LayerTree document={doc} pageId="page-1" selection={[]} onCommand={nothing} onSelectionChange={() => {}} />,
};
const TYPED = "7";
const wait = (ms: number) => new Promise((resolve) => setTimeout(resolve, ms));
const fieldsOf = (host: HTMLElement) =>
  [...host.querySelectorAll<HTMLInputElement | HTMLTextAreaElement>("input, textarea")].filter((field) => !field.disabled && !field.readOnly && ["text", "textarea", "search"].includes(field.type));
const nameOf = (host: HTMLElement, field: HTMLElement) => field.getAttribute("aria-label") ?? host.querySelector(`label[for="${CSS.escape(field.id)}"]`)?.textContent ?? field.closest("label")?.textContent ?? field.id;

it.each(Object.keys(PANELS))("%s: what is typed right after a field appears stays, also when the panel is drawn again", { timeout: 60_000 }, async (panel) => {
  setLocale("en");
  const scope = globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean };
  const before = scope.IS_REACT_ACT_ENVIRONMENT;
  scope.IS_REACT_ACT_ENVIRONMENT = false;
  const tried: string[] = [];
  const lost: string[] = [];
  try {
    for (let index = 0; ; index += 1) {
      const host = document.body.appendChild(document.createElement("div"));
      const root = createRoot(host);
      try {
        const field = await new Promise<HTMLInputElement | HTMLTextAreaElement | null>((resolve) => {
          const seen = new MutationObserver(() => {
            const all = fieldsOf(host);
            if (all.length === 0) return;
            seen.disconnect();
            const found = all[index];
            if (found) {
              Object.getOwnPropertyDescriptor(Object.getPrototypeOf(found) as object, "value")!.set!.call(found, TYPED);
              found.dispatchEvent(new Event("input", { bubbles: true }));
            }
            resolve(found ?? null);
          });
          seen.observe(host, { childList: true, subtree: true });
          root.render(PANELS[panel]!());
        });
        if (!field) break;
        const name = nameOf(host, field);
        tried.push(name);
        await wait(15);
        if (field.value !== TYPED) lost.push(`${name}: the letters went, there is "${field.value}"`);
        root.render(PANELS[panel]!());
        await wait(15);
        if (!field.isConnected) lost.push(`${name}: another field took its place`);
      } finally {
        root.unmount();
        host.remove();
      }
    }
  } finally {
    scope.IS_REACT_ACT_ENVIRONMENT = before;
  }
  expect(tried.length, tried.join(", ")).toBeGreaterThan(panel === "the list of layers" ? 0 : 4);
  expect(lost).toEqual([]);
});
