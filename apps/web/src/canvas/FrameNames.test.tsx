import { afterEach, describe, expect, it, vi } from "vitest";
import { cleanup, fireEvent, render, screen } from "@testing-library/react";
import type { Page } from "@layouthero/core";
import { documentOf, layer } from "../test/realDoc.ts";
import { FrameNames, frameEdges, frameNames, pinnedName, visibleRoots } from "./FrameNames.tsx";

afterEach(cleanup);

const page = documentOf("Names", [
  [
    layer("frame", "Desktop", [0, 0, 1000, 800], {}),
    layer("frame", "Inside", [10, 10, 100, 100], { inside: "Desktop" }),
    layer("rect", "Loose shape", [0, 900, 100, 100], {}),
    layer("frame", "Phone", [1200, 0, 390, 844], {}),
    layer("frame", "Far away", [9000, 0, 390, 844], {}),
  ],
]).manifest.pages[0]! as Page;
const box = (id: string) => {
  const { x, y, width, height } = page.nodes.find((node) => node.id.value === id)!.geometry;
  return { x, y, width, height };
};
const view = { width: 1000, height: 600 };

describe("edges of frames on the canvas", () => {
  it("each frame in view has one, also with its upper edge above the view; loose shapes and frames far away have none", () => {
    expect(frameEdges(visibleRoots(page), { x: -40, y: 20, zoom: 0.5 }, box, view)).toEqual([
      { id: "Desktop", left: 20, top: -10, width: 500, height: 400 },
      { id: "Phone", left: 620, top: -10, width: 195, height: 422 },
    ]);
  });

  it("lies on whole pixels of the screen around the frame, so it never covers a row of the picture", () => {
    const uneven = (id: string) => (id === "Desktop" ? { x: 10.3, y: 10.6, width: 100.5, height: 50 } : null);
    const edge = (grid?: { dpr: number; left: number; top: number }) => frameEdges(visibleRoots(page), { x: 0, y: 0, zoom: 1 }, uneven, view, grid)[0];
    expect(edge()).toEqual({ id: "Desktop", left: 10, top: 10, width: 101, height: 51 });
    expect(edge({ dpr: 2, left: 0, top: 0 })).toEqual({ id: "Desktop", left: 10, top: 10.5, width: 101, height: 50.5 });
    // The view itself may begin between two pixels of the screen.
    expect(edge({ dpr: 1, left: 0.5, top: 0 })).toEqual({ id: "Desktop", left: 9.5, top: 10, width: 102, height: 51 });
  });

  it("is not drawn across a layer that lies on the rim, nor around a turned frame", () => {
    const covered = documentOf("Covered", [
      [
        layer("frame", "Under a shape", [0, 0, 200, 200], {}),
        layer("frame", "Over a shape", [300, 0, 200, 200], {}),
        layer("frame", "Turned", [600, 0, 200, 200], {}),
        layer("rect", "On the rim", [150, 50, 100, 20], {}),
        layer("rect", "Inside", [350, 50, 100, 20], {}),
      ],
    ]).manifest.pages[0]! as Page;
    covered.nodes.find((node) => node.name === "Turned")!.geometry.rotation = 10;
    const boxes = (id: string) => covered.nodes.find((node) => node.id.value === id)!.geometry;
    expect(frameEdges(visibleRoots(covered), { x: 0, y: 0, zoom: 1 }, boxes, view).map(({ id }) => id)).toEqual(["Over a shape"]);
  });
});

describe("the name of a frame seen from close up", () => {
  const tools = [
    { left: 12, top: 12, right: 330, bottom: 44 },
    { left: 800, top: 12, right: 990, bottom: 44 },
    { left: 300, top: 540, right: 700, bottom: 588 },
  ];
  const pinned = (camera: { x: number; y: number; zoom: number }, covers = tools) => {
    const found = pinnedName(visibleRoots(page), camera, box, view, covers);
    return found && [found.node.name, found.left, found.top, found.width];
  };

  it("stands between the widths and the zoom: that of the frame in the middle of the view", () => {
    expect(pinned({ x: 100, y: 200, zoom: 2 })).toEqual(["Desktop", 338, 12, 454]);
    expect(pinned({ x: 1200, y: 200, zoom: 2 })).toEqual(["Phone", 338, 12, 454]);
  });

  it("is not there while the name at the edge is in view, beside every frame, and without room", () => {
    expect(pinned({ x: 0, y: -40, zoom: 1 })).toBeNull();
    expect(pinned({ x: 600, y: 200, zoom: 1 })).toBeNull(); // the gap between the two frames is in the middle
    expect(pinned({ x: 100, y: 200, zoom: 2 }, [tools[0]!, { ...tools[1]!, left: 420 }])).toBeNull();
    expect(pinned({ x: 100, y: 740, zoom: 1 })).toBeNull(); // 60 of its points are left at the top
  });

  it("selects its frame", () => {
    const chosen = vi.fn();
    const rect = vi.spyOn(Element.prototype, "getBoundingClientRect");
    rect.mockImplementation(function (this: Element) {
      return (this.matches(".tools") ? DOMRect.fromRect({ x: 12, y: 12, width: 300, height: 32 }) : DOMRect.fromRect({ x: 0, y: 0, width: 1000, height: 600 })) as DOMRect;
    });
    render(
      <div className="lh-canvas-root">
        <div className="lh-canvas-topbar"><span className="tools" /></div>
        <div role="application">
          <FrameNames page={page} camera={{ x: 100, y: 200, zoom: 2 }} boxForNode={box} view={view} selection={[]} onSelectionChange={chosen} />
        </div>
      </div>,
    );
    fireEvent.click(screen.getByRole("button", { name: "Desktop" }));
    expect(chosen).toHaveBeenCalledWith(["Desktop"]);
    rect.mockRestore();
  });
});

describe("P2-B-09: names of frames on the canvas", () => {
  it("only frames on the page itself that are in view, at their upper edge", () => {
    const names = frameNames(visibleRoots(page), { x: -40, y: -80, zoom: 0.5 }, box, view);
    expect(names.map(({ node, left, top, width, size }) => [node.name, left, top, width, size])).toEqual([
      ["Desktop", 20, 40, 500, "1000 × 800"],
      ["Phone", 620, 40, 195, "390 × 844"],
    ]);
  });

  it("no names when frames are a few points wide, or their edge is above the view", () => {
    expect(frameNames(visibleRoots(page), { x: -40, y: -80, zoom: 0.02 }, box, view)).toEqual([]);
    expect(frameNames(visibleRoots(page), { x: -40, y: 20, zoom: 0.5 }, box, view)).toEqual([]);
  });

  it("a name under the tools is left out: on the frame it would lie on the drawing", () => {
    const camera = { x: -40, y: -80, zoom: 0.5 };
    const top = { left: 0, top: 12, right: 330, bottom: 44 };
    expect(frameNames(visibleRoots(page), camera, box, view, [top]).map(({ node, top: at }) => [node.name, at])).toEqual([["Phone", 40]]);
    // The tools end above the name: both are there.
    expect(frameNames(visibleRoots(page), camera, box, view, [{ ...top, top: 0, bottom: 18 }]).map(({ node }) => node.name)).toEqual(["Desktop", "Phone"]);
  });

  it("a name that would hide a small layer or much of the frame above is left out: far out, the screens are seen and not the names", () => {
    const screens = documentOf("Screens", [
      [
        layer("frame", "Upper", [0, 0, 400, 400], {}),
        layer("frame", "Lower", [0, 440, 400, 400], {}),
        layer("frame", "Right", [440, 440, 400, 400], {}),
        layer("rect", "Mark", [500, 410, 40, 20], {}),
      ],
    ]).manifest.pages[0]! as Page;
    const boxes = (id: string) => screens.nodes.find((node) => node.id.value === id)!.geometry;
    const at = (zoom: number) => frameNames(visibleRoots(screens), { x: -100, y: -400, zoom }, boxes, { width: 1000, height: 800 }).map(({ node }) => node.name);
    expect(at(0.5)).toEqual(["Upper", "Lower"]); // the name of "Right" would lie on the mark
    expect(at(0.1)).toEqual(["Upper"]); // 18 of the 40 points of "Upper" would be under the name of "Lower"
  });

  it("a name stays in view when its frame begins to the left of it, while enough of the frame is in view", () => {
    const names = (x: number) => frameNames(visibleRoots(page), { x, y: -80, zoom: 0.5 }, box, view).find(({ node }) => node.name === "Desktop");
    expect(names(-40)).toMatchObject({ left: 20, shift: 0 });
    expect(names(100)).toMatchObject({ left: -50, shift: 58, room: 534 });
    expect(names(900)).toMatchObject({ left: -450, shift: 458, room: 134 });
    expect(names(960)).toBeUndefined();
    render(<FrameNames page={page} camera={{ x: 100, y: -80, zoom: 0.5 }} boxForNode={box} view={view} selection={[]} onSelectionChange={() => {}} />);
    expect(screen.getByRole("button", { name: /Desktop/ }).style.left).toBe("58px");
  });

  it("the name of a narrow frame may be longer than the frame while nothing stands beside it", () => {
    const phones = documentOf("Phones", [
      [
        layer("frame", "Landing / Mobile", [0, 0, 390, 844], {}),
        layer("frame", "Details / Mobile", [600, 0, 390, 844], {}),
        layer("rect", "Mark", [1300, -60, 50, 200], {}),
      ],
    ]).manifest.pages[0]! as Page;
    const boxes = (id: string) => phones.nodes.find((node) => node.id.value === id)!.geometry;
    const rooms = (width: number, covers: Parameters<typeof frameNames>[4] = []) => frameNames(visibleRoots(phones), { x: -50, y: -400, zoom: 0.2 }, boxes, { width, height: 600 }, covers).map(({ width: own, room }) => [own, room]);
    // 10 to 130: up to the next frame. 130 to 270: up to the mark.
    expect(rooms(1000)).toEqual([[78, 112], [78, 132]]);
    expect(rooms(220)).toEqual([[78, 112], [78, 82]]);
    expect(rooms(180)).toEqual([[78, 112], [78, 78]]);
    expect(rooms(1000, [{ left: 230, right: 300, top: 60, bottom: 70 }])).toEqual([[78, 112], [78, 92]]);
  });

  it("a hidden frame has no name", () => {
    const hidden = { ...page, nodes: page.nodes.map((node) => (node.name === "Phone" ? { ...node, visible: false } : node)) };
    expect(frameNames(visibleRoots(hidden), { x: -40, y: -80, zoom: 0.5 }, box, view).map(({ node }) => node.name)).toEqual(["Desktop"]);
  });

  it("one stop for the keyboard; arrows move, Enter selects, Shift adds", () => {
    const select = vi.fn();
    const id = (name: string) => page.nodes.find((node) => node.name === name)!.id.value;
    render(
      <FrameNames page={page} camera={{ x: -40, y: -80, zoom: 0.5 }} boxForNode={box} view={view} selection={[id("Desktop")]} onSelectionChange={select} />,
    );
    const [desktop, phone] = screen.getAllByRole("button");
    expect([desktop!.tabIndex, phone!.tabIndex]).toEqual([0, -1]);
    expect(desktop!.getAttribute("aria-pressed")).toBe("true");
    desktop!.focus();
    fireEvent.keyDown(desktop!, { key: "ArrowRight" });
    expect(document.activeElement).toBe(phone);
    fireEvent.keyDown(phone!, { key: "Enter" });
    expect(select).toHaveBeenLastCalledWith([id("Phone")]);
    fireEvent.click(phone!, { shiftKey: true });
    expect(select).toHaveBeenLastCalledWith([id("Desktop"), id("Phone")]);
  });
});
