// `components.width-variant.1` on the screens: the set's window chooses the axis that follows the width, the
// instance says when the width chooses, and a change that stops a set from switching says so first.
import * as React from "react";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { render, screen, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { DocumentStore, fromJson, type Document } from "@layouthero/core";
import cases from "../../../../packages/core/src/__fixtures__/width-variant-cases.json";
import { setLocale } from "../i18n/index.ts";
import { commandErrorText } from "../i18n/commandErrors.ts";
import { applyCanvasCommand } from "./connectCanvas.ts";
import { ComponentSetPanel } from "./ComponentSetPanel.tsx";
import { InstanceSetControls } from "./InstanceSetControls.tsx";
import { WidthRangesSection } from "./WidthRangesSection.tsx";

function start(withAxis: boolean, width = 400): DocumentStore {
  const raw = structuredClone(cases.drawn[0]!.document) as unknown as {
    manifest: { breakpoints: unknown[]; pages: { nodes: { id: string; geometry: { width: number } }[] }[]; required_features: string[] };
    component_sets: { width_axis?: string }[];
  };
  raw.manifest.breakpoints.push({ id: "big", name: "Wide", min_width: 600, max_width: null });
  raw.manifest.pages[0]!.nodes.find((node) => node.id === "frame")!.geometry.width = width;
  if (!withAxis) delete raw.component_sets[0]!.width_axis;
  return new DocumentStore({ document: fromJson(JSON.stringify(raw)) });
}

let store: DocumentStore;
function Harness({ children }: { children: (document: Document, onCommand: (batch: never) => never) => React.ReactNode }) {
  const [document, setDocument] = React.useState(() => store.getDocument());
  const onCommand = (batch: never) => {
    const result = applyCanvasCommand(store, batch);
    if (result.ok) setDocument(store.getDocument());
    return result as never;
  };
  return <>{children(document, onCommand as never)}</>;
}

const panel = () => render(<Harness>{(document, onCommand) => <ComponentSetPanel document={document} componentId="bd" onCommand={onCommand as never} onOpen={() => {}} report={() => {}} />}</Harness>);
const instance = (id: string) =>
  render(<Harness>{(document) => <InstanceSetControls document={document} node={document.manifest.pages[0]!.nodes.find((node) => node.id.value === id)!} disabled={false} onChange={() => {}} />}</Harness>);
const ranges = () =>
  render(<Harness>{(document, onCommand) => <WidthRangesSection part="manage" document={document} pageId="page" node={null} rangeId={null} onRangeChange={() => {}} onCommand={onCommand as never} open onOpenChange={() => {}} />}</Harness>);
const set = () => store.getDocument().component_sets![0]!;

describe("a set that follows the width", () => {
  beforeAll(() => setLocale("en"));
  afterAll(() => setLocale("pl"));

  it("does not say the width draws another variant when that one cannot take what stands in the slot", () => {
    type Raw = { components: { id: string; slots?: unknown[] }[] };
    const raw = structuredClone(cases.drawn[5]!.document) as unknown as Raw;
    store = new DocumentStore({ document: fromJson(JSON.stringify(raw)) });
    const before = instance("held");
    expect(before.container.textContent).toContain("The width of its frame (Phone) draws it with Phone.");
    before.unmount();
    delete raw.components.find((component) => component.id === "holderp")!.slots;
    store = new DocumentStore({ document: fromJson(JSON.stringify(raw)) });
    const said = instance("held").container.textContent;
    expect(said).not.toContain("draws it with");
    expect(said).toContain("The width of its frame (Phone) calls for Phone, but that variant cannot take the layers in its slot. It keeps this one.");
  });

  it("is chosen in the set's window, which names the ranges with and without a value", async () => {
    store = start(false);
    const user = userEvent.setup();
    panel();
    await user.selectOptions(screen.getByRole("combobox", { name: "Follows the width" }), "Size");
    expect(set().width_axis).toBe("Size");
    const said = screen.getByTestId("set-width").textContent;
    expect(said).toContain("Ranges with a value of this name: Phone.");
    expect(said).toContain("Ranges without one, where instances keep their usual variant: Wide.");
    expect(said).toContain("An instance with another value of Size than Desktop keeps it at every width.");
    await user.selectOptions(screen.getByRole("combobox", { name: "Follows the width" }), "");
    expect(set().width_axis).toBeUndefined();
  });

  it("says in the instance panel when the width chooses", () => {
    store = start(true);
    instance("plain").unmount();
    instance("plain");
    expect(screen.getByTestId("instance-width")).toHaveTextContent("The width of its frame (Phone) draws it with Phone.");
  });

  it("says in the instance panel that a value chosen by hand stays", () => {
    store = start(true);
    instance("hand");
    expect(screen.getByTestId("instance-width")).toHaveTextContent("Its own value of Size stays at every width.");
  });

  it("says where the width would choose when it does not choose now", () => {
    store = start(true, 900);
    instance("plain");
    expect(screen.getByTestId("instance-width")).toHaveTextContent("The width chooses Size in: Phone.");
  });

  it("asks before a range is renamed away from the value", async () => {
    store = start(true);
    const user = userEvent.setup();
    ranges();
    await user.click(screen.getByTestId("width-range-phone-edit"));
    const name = screen.getByTestId("width-range-phone-name");
    await user.clear(name);
    await user.type(name, "Small{Enter}");
    expect(store.getDocument().manifest.breakpoints![0]!.name).toBe("Phone");
    const dialog = screen.getByRole("dialog");
    expect(dialog).toHaveTextContent("This stops 1 set from changing with the width: Button (Phone).");
    await user.click(within(dialog).getByRole("button", { name: "Rename range" }));
    expect(store.getDocument().manifest.breakpoints![0]!.name).toBe("Small");
  });

  it("says it before a range is deleted", async () => {
    store = start(true);
    const user = userEvent.setup();
    ranges();
    await user.click(screen.getByTestId("width-range-phone-edit"));
    await user.click(screen.getByTestId("width-range-phone-delete"));
    expect(screen.getByRole("dialog")).toHaveTextContent("This stops 1 set from changing with the width: Button (Phone).");
    expect(store.getDocument().manifest.breakpoints!.length).toBe(2);
  });

  it("asks before a value of the axis is renamed away from the range", async () => {
    store = start(true);
    const user = userEvent.setup();
    panel();
    const value = screen.getByRole("textbox", { name: "Size: value Phone" });
    await user.clear(value);
    await user.type(value, "Narrow{Enter}");
    expect(set().axes[0]!.values).toContain("Phone");
    const dialog = screen.getByRole("dialog");
    expect(dialog).toHaveTextContent("This stops 1 set from changing with the width: Button (Phone).");
    await user.click(within(dialog).getByRole("button", { name: "Change anyway" }));
    expect(set().axes[0]!.values).toContain("Narrow");
  });

  it("says the refusals of the axis in the person's language", () => {
    for (const locale of ["en", "pl"] as const) {
      setLocale(locale);
      for (const message of ["set 'Button': the width axis 'Gone' is not an axis of the set", "set 'Button': the axis 'State' has states and cannot follow the width"]) {
        const text = commandErrorText({ code: "VALIDATION", message });
        expect(text).not.toContain("axis '");
        expect(text).toContain("Button");
      }
    }
    setLocale("en");
  });
});
