// V5-F08: guides dragged from the rulers, moved, locked and removed, through the real CanvasViewport handlers.
import * as React from "react";
import { beforeEach, describe, expect, it } from "vitest";
import { act, cleanup, fireEvent, render, screen, waitFor } from "@testing-library/react";
import { DocumentStore, PINNED_FONT_ID, parseId, type Document, type Guide, type Node } from "@layouthero/core";
import type { RendererScene, RustRenderer } from "@layouthero/renderer";
import { CanvasViewport } from "./CanvasViewport.tsx";
import { applyCanvasCommand } from "./connectCanvas.ts";
import { setLocale, translateNow } from "../i18n/index.ts";
import { resetPreferencesCacheForTests, setKeymap } from "../preferences.ts";
import { boxDocument, boxNode } from "../export/layoutBoxes.test.util.ts";

const sceneFor = (doc: Document, width: number, height: number): RendererScene => ({
  revision: doc.manifest.revision,
  width,
  height,
  layoutContentHash: String(doc.manifest.revision),
  nodes: doc.manifest.pages[0]!.nodes.map((n) => ({ id: n.id.value, kind: n.kind, ...n.geometry, painted: true })),
  diagnostics: [],
  png: new Uint8Array(0),
  rgba: new Uint8Array(width * height * 4),
});
const fake = async (): Promise<RustRenderer> => ({
  project: sceneFor,
  projectShapes: sceneFor,
  projectWire: () => { throw new Error("unused"); },
  projectShapesWire: () => { throw new Error("unused"); },
  hitTest: () => null,
  dispose: () => {},
});

const guide = (id: string, axis: "x" | "y", position: number, more: Partial<Guide> = {}): Guide => ({ id: parseId(id), axis, position, ...more });

// One frame of 600 x 400 at (100, 200); the canvas to its right is empty.
function startDocument(pageGuides: Guide[] = [], frameGuides: Guide[] = [], rotation = 0): Document {
  const frame = boxNode("frame", null, [], {
    geometry: { x: 100, y: 200, width: 600, height: 400, rotation },
    ...(frameGuides.length > 0 ? { guides: frameGuides } : {}),
  } as Partial<Node>);
  const document = boxDocument([frame]);
  document.manifest.pages[0]!.ordered_root_ids = [frame.id];
  if (pageGuides.length > 0) document.manifest.pages[0]!.guides = pageGuides;
  return document;
}

const document_ = () => window.document;
let store: DocumentStore;
let selections: string[][];
let show: () => void;
/** Undo as the editor does it: the canvas is given the document again. */
const undo = () => act(() => {
  store.undo();
  show();
});

function Harness({ zoom, untranslated }: { zoom: number; untranslated: boolean }) {
  const [doc, setDoc] = React.useState(() => store.getDocument());
  const [selection, setSelection] = React.useState<string[]>([]);
  selections.push(selection);
  show = () => setDoc(store.getDocument());
  return (
    <CanvasViewport
      document={doc}
      pageId={doc.manifest.pages[0]!.id.value}
      tool="select"
      onToolChange={() => {}}
      selection={selection}
      onSelectionChange={setSelection}
      initialCamera={{ x: 0, y: 0, zoom }}
      loadRenderer={fake}
      onCommand={(batch) => {
        const result = untranslated ? store.applyBatch(batch) : applyCanvasCommand(store, batch);
        if (result.ok) setDoc(store.getDocument());
        return result;
      }}
    />
  );
}

async function open(document: Document, zoom = 1, untranslated = false): Promise<HTMLElement> {
  store = new DocumentStore({ document });
  selections = [];
  render(<Harness zoom={zoom} untranslated={untranslated} />);
  const view = screen.getByRole("application", { name: "Design canvas" });
  view.getBoundingClientRect = () => ({ x: 0, y: 0, left: 0, top: 0, right: 2000, bottom: 1500, width: 2000, height: 1500, toJSON: () => ({}) }) as DOMRect;
  fireEvent.click(screen.getByRole("button", { name: "Rulers" }));
  // The scene is there once the status of the canvas no longer says that it is loading.
  await waitFor(() => expect(document_().querySelector("[data-frame-name]")).not.toBeNull());
  // The names of the frames may come first; until then the canvas takes no press.
  await waitFor(() => expect(screen.queryByTestId("canvas-loading")).toBeNull());
  return view;
}

type At = [number, number];
const press = (view: HTMLElement, [clientX, clientY]: At) => fireEvent.pointerDown(view, { button: 0, pointerId: 1, clientX, clientY });
const moveTo = (view: HTMLElement, [clientX, clientY]: At) => fireEvent.pointerMove(view, { pointerId: 1, buttons: 1, clientX, clientY });
const release = (view: HTMLElement, [clientX, clientY]: At) => fireEvent.pointerUp(view, { pointerId: 1, clientX, clientY });
function drag(view: HTMLElement, from: At, to: At): void {
  press(view, from);
  moveTo(view, to);
  release(view, to);
}
function key(view: HTMLElement, name: string, more: { shiftKey?: boolean } = {}): void {
  fireEvent.keyDown(view, { key: name, ...more });
  fireEvent.keyUp(view, { key: name, ...more });
}

const page = () => store.getDocument().manifest.pages[0]!;
const pageGuides = () => (page().guides ?? []).map((g) => [g.axis, g.position]);
const frameGuides = () => (page().nodes[0]!.guides ?? []).map((g) => [g.axis, g.position]);
const revision = () => store.getDocument().manifest.revision;

beforeEach(() => {
  window.localStorage.clear();
  resetPreferencesCacheForTests();
  setLocale("en");
});

describe("V5-F08: a guide dragged from a ruler", () => {
  it("is a guide of the page where it is let go over empty canvas", async () => {
    const view = await open(startDocument());
    drag(view, [5, 700], [900, 700]); // from the left ruler: a vertical guide
    expect(pageGuides()).toEqual([["x", 900]]);
    expect(frameGuides()).toEqual([]);
    undo();
    expect(pageGuides()).toEqual([]);
  });

  it("is a guide of the frame it is let go over, counted from the frame's corner", async () => {
    const view = await open(startDocument(), 2);
    drag(view, [600, 5], [600, 500]); // from the top ruler, to (300, 250) on the canvas
    expect(frameGuides()).toEqual([["y", 50]]);
    expect(pageGuides()).toEqual([]);
  });

  it("is counted along the frame's own sides when the frame is turned", async () => {
    const view = await open(startDocument([], [], 90));
    // The frame turns around (400, 400). Its own point (150, 400) stands at (400, 150) on the canvas.
    drag(view, [5, 150], [400, 150]);
    expect(frameGuides()).toEqual([["x", 50]]);
  });

  it("is not added by a click on the ruler, by Escape, or when let go on its ruler", async () => {
    const view = await open(startDocument());
    const before = revision();
    drag(view, [5, 700], [5, 700]);
    drag(view, [5, 700], [12, 640]);
    press(view, [5, 700]);
    moveTo(view, [900, 700]);
    fireEvent.keyDown(view, { key: "Escape" });
    release(view, [900, 700]);
    expect(revision()).toBe(before);
    expect(pageGuides()).toEqual([]);
  });

  // A merge keeps two guides whose ids differ; a counted id would be the same for both people.
  it("has an id of its own, also when two people each drag one in the same document", async () => {
    const base = startDocument();
    const dragged = async (from: At, to: At) => {
      drag(await open(structuredClone(base)), from, to);
      cleanup();
      return store.getDocument();
    };
    const mine = await dragged([5, 700], [900, 700]); // a vertical guide
    const theirs = await dragged([900, 5], [900, 700]); // a horizontal one
    // A merge keeps guides with different ids (the merge tests of the two copies); here each gets its own.
    const both = [mine, theirs].flatMap((document) => document.manifest.pages[0]!.guides ?? []);
    expect(both.map((g) => [g.axis, g.position])).toEqual([["x", 900], ["y", 700]]);
    expect(new Set(both.map((g) => g.id.value)).size).toBe(2);
  });

  it("shows where it will stand and marks the frame that will get it", async () => {
    const view = await open(startDocument());
    press(view, [5, 300]);
    moveTo(view, [160, 300]);
    await waitFor(() => expect(view.querySelector('[data-guide-axis="x"][data-guide-position="160"]')).not.toBeNull());
    expect(view.querySelector('[data-testid="canvas-drop"]')?.getAttribute("data-drop-target")).toBe("frame");
    release(view, [160, 300]);
    expect(view.querySelector('[data-testid="canvas-drop"]')).toBeNull();
  });
});

describe("V5-F08: a guide over a layer", () => {
  // A layer 4 px wide at x = 900, on the empty canvas, with a guide on its left edge.
  const narrow = () => {
    const document = startDocument([guide("p", "x", 900)]);
    const box = boxNode("narrow", null, [], { kind: "rect", geometry: { x: 900, y: 300, width: 4, height: 100, rotation: 0 } } as Partial<Node>);
    document.manifest.pages[0]!.nodes.push(box);
    document.manifest.pages[0]!.ordered_root_ids.push(box.id);
    return document;
  };
  const xOf = (id: string) => page().nodes.find((node) => node.id.value === id)!.geometry.x;
  const chosen = () => selections.at(-1);
  const overGuide = (view: HTMLElement) => view.className.includes("lh-canvas-view--guide-");

  it("leaves the press to the layer that is chosen, however narrow", async () => {
    const view = await open(narrow());
    drag(view, [850, 250], [950, 450]); // a box drawn around it chooses it
    expect(chosen()).toEqual(["narrow"]);
    fireEvent.pointerMove(view, { pointerId: 1, clientX: 902, clientY: 350 });
    expect(overGuide(view)).toBe(false);
    drag(view, [902, 350], [950, 350]);
    expect(xOf("narrow")).toBe(948);
    expect(pageGuides()).toEqual([["x", 900]]);
  });

  it("is taken itself while the layer under it is not chosen", async () => {
    const view = await open(narrow());
    fireEvent.pointerMove(view, { pointerId: 1, clientX: 902, clientY: 350 });
    expect(overGuide(view)).toBe(true);
    drag(view, [902, 350], [950, 350]);
    expect(pageGuides()).toEqual([["x", 950]]);
    expect(xOf("narrow")).toBe(900);
  });

  it("gives a click to a layer under it that is not chosen, and keeps a drag", async () => {
    const view = await open(narrow());
    press(view, [902, 350]);
    release(view, [902, 350]);
    expect(chosen()).toEqual(["narrow"]);
    expect(view.querySelector("[data-guide-selected]")).toBeNull();
    expect(pageGuides()).toEqual([["x", 900]]);
  });

  it("adds that layer to the chosen ones by a click with Shift", async () => {
    const view = await open(narrow());
    press(view, [300, 300]);
    release(view, [300, 300]);
    fireEvent.pointerDown(view, { button: 0, pointerId: 1, clientX: 902, clientY: 350, shiftKey: true });
    fireEvent.pointerUp(view, { pointerId: 1, clientX: 902, clientY: 350, shiftKey: true });
    expect(chosen()).toEqual(["frame", "narrow"]);
  });

  it("when locked, leaves a layer under it to the pointer: it is chosen and dragged there", async () => {
    const document = narrow();
    document.manifest.pages[0]!.guides = [guide("g", "x", 900, { locked: true })];
    const view = await open(document);
    drag(view, [902, 350], [952, 350]);
    expect(chosen()).toEqual(["narrow"]);
    expect(xOf("narrow")).toBe(950);
    expect(pageGuides()).toEqual([["x", 900]]);
  });

  it("opens the text field by a double click on a text under it, and a press in the field stays there", async () => {
    const words = boxNode("words", null, [], {
      kind: "text", geometry: { x: 850, y: 250, width: 100, height: 40, rotation: 0 }, text: { characters: "Hi", font_size: 16, font_id: PINNED_FONT_ID },
    } as Partial<Node>);
    const document = narrow();
    document.manifest.pages[0]!.nodes.push(words);
    document.manifest.pages[0]!.ordered_root_ids.push(words.id);
    const view = await open(document);
    for (let click = 0; click < 2; click += 1) {
      press(view, [900, 260]);
      release(view, [900, 260]);
    }
    fireEvent.doubleClick(view, { clientX: 900, clientY: 260 });
    const field = view.querySelector<HTMLElement>("[data-inline-editor]")!;
    expect(field).not.toBeNull();
    fireEvent.pointerDown(field, { button: 0, pointerId: 1, clientX: 900, clientY: 260 });
    fireEvent.pointerMove(view, { pointerId: 1, buttons: 1, clientX: 950, clientY: 260 });
    fireEvent.pointerUp(view, { pointerId: 1, clientX: 950, clientY: 260 });
    expect(chosen()).toEqual(["words"]);
    expect(pageGuides()).toEqual([["x", 900]]);
  });

  it("leaves a resize handle of the chosen layer that lies on it to the resize", async () => {
    // The right side of the layer, and so its handle, lies on the guide.
    const wide = narrow();
    wide.manifest.pages[0]!.nodes[1]!.geometry = { x: 700, y: 250, width: 200, height: 200, rotation: 0 };
    const view = await open(wide);
    press(view, [750, 300]);
    release(view, [750, 300]);
    expect(chosen()).toEqual(["narrow"]);
    drag(view, [900, 350], [960, 350]);
    expect(page().nodes.find((node) => node.id.value === "narrow")!.geometry.width).toBe(260);
    expect(pageGuides()).toEqual([["x", 900]]);
  });

  it("is taken itself over a chosen frame, which is the ground it stands on", async () => {
    const view = await open(startDocument([], [guide("f", "x", 50)]));
    press(view, [400, 300]);
    release(view, [400, 300]);
    expect(chosen()).toEqual(["frame"]);
    drag(view, [150, 400], [200, 400]);
    expect(frameGuides()).toEqual([["x", 100]]);
    expect(xOf("frame")).toBe(100);
  });
});

describe("V5-F08: a guide that is refused", () => {
  it("is told why when the page has 200 guides already", async () => {
    const full = Array.from({ length: 200 }, (_, i) => guide(`page-${i}`, "y", -1000 - i));
    const view = await open(startDocument(full));
    act(() => setLocale("pl"));
    drag(view, [5, 700], [900, 700]);
    expect(pageGuides()).toHaveLength(200);
    expect(screen.getByRole("status").textContent).toBe(translateNow("inspector.guides.full", { count: 200 }));
  });

  it("is told why in Polish, whoever sends the command", async () => {
    const document = startDocument([], [guide("f", "x", 50)]);
    document.manifest.pages[0]!.nodes[0]!.locked = true;
    // The core's own message, English, as a caller that does not translate would hand it on.
    const view = await open(document, 1, true);
    act(() => setLocale("pl"));
    drag(view, [150, 400], [200, 400]);
    expect(frameGuides()).toEqual([["x", 50]]);
    expect(screen.getByRole("status").textContent).toBe(translateNow("cmdErr.LOCKED"));
  });
});

describe("V5-F08: the grids of a turned frame", () => {
  it("are turned with it around its middle", async () => {
    const turned = startDocument([], [], 30);
    turned.manifest.pages[0]!.nodes[0]!.layout_grids = [{ id: parseId("s"), kind: "square", size: 50, visible: true }];
    const view = await open(turned);
    const grid = view.querySelector<HTMLElement>('[data-layout-grid-id="s"]')!;
    expect(grid.style.transform).toBe("rotate(30deg)");
    expect(grid.style.transformOrigin).toBe("400px 400px");
  });
});

describe("V5-F08: a guide that is on the canvas", () => {
  it("moves with a drag and keeps its owner when it crosses a frame", async () => {
    const view = await open(startDocument([guide("g", "x", 900)]));
    drag(view, [901, 300], [300, 300]); // over the frame
    expect(pageGuides()).toEqual([["x", 300]]);
    expect(frameGuides()).toEqual([]);
    undo();
    expect(pageGuides()).toEqual([["x", 900]]);
  });

  it("of a frame keeps its frame when it is dragged out of it", async () => {
    const view = await open(startDocument([], [guide("g", "y", 100)]));
    drag(view, [300, 300], [300, 900]);
    expect(frameGuides()).toEqual([["y", 700]]);
    expect(pageGuides()).toEqual([]);
  });

  it("is removed when it is dragged back to its ruler", async () => {
    const view = await open(startDocument([guide("g", "x", 900)]));
    drag(view, [900, 700], [8, 700]);
    expect(pageGuides()).toEqual([]);
    undo();
    expect(pageGuides()).toEqual([["x", 900]]);
  });

  it("is chosen by a click, then moved by the arrows and removed by Delete, one undo step each", async () => {
    const view = await open(startDocument([guide("g", "x", 900)]));
    drag(view, [900, 700], [900, 700]);
    expect(view.querySelector('[data-guide-id="g"][data-guide-selected]')).not.toBeNull();
    key(view, "ArrowRight");
    key(view, "ArrowLeft", { shiftKey: true });
    key(view, "ArrowUp"); // along the guide: nothing moves
    expect(pageGuides()).toEqual([["x", 891]]);
    undo();
    expect(pageGuides()).toEqual([["x", 901]]);
    key(view, "Delete");
    expect(pageGuides()).toEqual([]);
  });

  it("held arrow key moves it as one undo step", async () => {
    const view = await open(startDocument([guide("g", "y", 900)]));
    drag(view, [700, 900], [700, 900]);
    const before = revision();
    for (let i = 0; i < 5; i += 1) fireEvent.keyDown(view, { key: "ArrowDown", repeat: i > 0 });
    fireEvent.keyUp(view, { key: "ArrowDown" });
    expect(pageGuides()).toEqual([["y", 905]]);
    expect(revision()).toBe(before + 1);
  });

  it("is left where it is when it is locked", async () => {
    const view = await open(startDocument([guide("g", "x", 900, { locked: true })]));
    const before = revision();
    drag(view, [900, 700], [1200, 700]);
    drag(view, [900, 700], [8, 700]);
    key(view, "ArrowRight");
    key(view, "Delete");
    expect(revision()).toBe(before);
    expect(screen.getByRole("status").textContent).toContain("locked");
  });

  it("is let go by Escape and by choosing a layer", async () => {
    const view = await open(startDocument([guide("g", "x", 900)]));
    drag(view, [900, 700], [900, 700]);
    key(view, "Escape");
    expect(view.querySelector("[data-guide-selected]")).toBeNull();
    drag(view, [900, 700], [900, 700]);
    drag(view, [300, 300], [300, 300]); // the frame
    expect(selections.at(-1)).toEqual(["frame"]);
    expect(view.querySelector("[data-guide-selected]")).toBeNull();
  });
});

describe("V5-F08: the keys of a chosen guide and a person's own keys", () => {
  const chosen = async (): Promise<HTMLElement> => {
    const view = await open(startDocument([guide("g", "x", 900)]));
    drag(view, [900, 700], [900, 700]);
    expect(view.querySelector("[data-guide-selected]")).not.toBeNull();
    return view;
  };

  it("leaves an arrow or Delete that the person gave to another command", async () => {
    setKeymap({ profile: "custom", overrides: { "nudge-right": "Mod+Alt+R", "fit-page": "ArrowRight", delete: "Mod+Alt+D", outline: "Delete" } });
    const view = await chosen();
    key(view, "ArrowRight");
    key(view, "Delete");
    key(view, "Backspace");
    expect(pageGuides()).toEqual([["x", 900]]);
  });

  it("still moves and removes with keys a person only swapped between moving and removing", async () => {
    setKeymap({ profile: "custom", overrides: { "nudge-right": "ArrowLeft", "nudge-left": "ArrowRight" } });
    const view = await chosen();
    key(view, "ArrowRight");
    expect(pageGuides()).toEqual([["x", 901]]);
    key(view, "Delete");
    expect(pageGuides()).toEqual([]);
  });
});
