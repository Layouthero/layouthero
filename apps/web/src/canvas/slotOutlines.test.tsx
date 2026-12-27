import { describe, expect, it, vi } from "vitest";
import { fireEvent, render, screen } from "@testing-library/react";
import { setLocale } from "../i18n/index.ts";
import { cardFromLayers } from "./slot.fixture.ts";
import { slotOutlines, SlotOutlines } from "./SlotOutlines.tsx";
import { makeSlotCommand } from "./slotSourceCommand.ts";
import { DocumentStore } from "@layouthero/core";

function withSlot() {
  const { document, componentId, instanceId } = cardFromLayers();
  const made = makeSlotCommand({ document, pageId: "page-1", componentId, ids: ["actions"], wrap: false });
  if (!made.ok) throw new Error(made.message);
  const store = new DocumentStore({ document });
  store.applyBatch({ expected_revision: document.manifest.revision, operations: made.operations });
  const after = store.getDocument();
  return { document: after, page: after.manifest.pages[0]!, instanceId, slotId: after.components[0]!.slots![0]!.id! };
}

const view = { width: 800, height: 600 };

describe("C066: the outline of an empty slot", () => {
  it("stands where the engine puts the frame, at least 24 px wide and high on the screen", () => {
    const { document, page, instanceId, slotId } = withSlot();
    const scene = (shows: boolean) => [
      { id: instanceId, x: 100, y: 100, width: 200, height: 120, painted: true, slots: [{ id: slotId, x: 110, y: 160, width: 180, height: 0, shows }] },
    ];
    const boxes = (id: string) => (id === instanceId ? { x: 100, y: 100, width: 200, height: 120 } : null);
    expect(slotOutlines(document, page, scene(false), { x: 0, y: 0, zoom: 1 }, boxes, view)).toMatchObject([
      { instanceId, slotId, name: "Actions", left: 110, top: 148, width: 180, height: 24 },
    ]);
    expect(slotOutlines(document, page, scene(true), { x: 0, y: 0, zoom: 1 }, boxes, view)).toEqual([]);
    // It goes along with an instance that is being dragged.
    const moved = () => ({ x: 150, y: 100, width: 200, height: 120 });
    expect(slotOutlines(document, page, scene(false), { x: 0, y: 0, zoom: 1 }, moved, view)[0]!.left).toBe(160);
    expect(slotOutlines(document, page, scene(false), { x: 0, y: 0, zoom: 0.05 }, boxes, view)[0]).toMatchObject({ width: 24, height: 24 });
  });

  it("opens Add from its name, which is a button", () => {
    setLocale("en");
    const onAdd = vi.fn();
    render(<SlotOutlines outlines={[{ instanceId: "i", slotId: "s", name: "Actions", left: 0, top: 0, width: 40, height: 24, rotation: 0 }]} selection={["i"]} onAdd={onAdd} />);
    const button = screen.getByRole("button", { name: "Add to slot Actions" });
    expect(button).toHaveAttribute("tabindex", "0");
    fireEvent.click(button);
    expect(onAdd).toHaveBeenCalledWith("i");
    setLocale("pl");
  });
});
