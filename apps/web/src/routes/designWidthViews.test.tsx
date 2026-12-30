// M2-05.01: choosing a width range shows it over the canvas, "All widths" shows 390/768/1440 with a
// shared selection, and neither writes the document.
import * as React from "react";
import { beforeAll, describe, expect, it } from "vitest";
import { fireEvent, render, screen, waitFor } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { DocumentStore, parseId, toJson, type Document } from "@layouthero/core";
import type { RendererScene, RustRenderer } from "@layouthero/renderer";
import { Design } from "./Design.tsx";
import { applyCanvasCommand } from "../canvas/connectCanvas.ts";
import { boxDocument, boxNode } from "../export/layoutBoxes.test.util.ts";
import { setLocale } from "../i18n/index.ts";

const sceneFor = (doc: Document, width: number, height: number): RendererScene => ({
  revision: doc.manifest.revision,
  width,
  height,
  layoutContentHash: `${width}`,
  nodes: doc.manifest.pages[0]!.nodes.map((n) => ({
    id: n.id.value,
    kind: n.kind,
    x: n.geometry.x,
    y: n.geometry.y,
    width: n.geometry.width,
    height: n.geometry.height,
    painted: true,
  })),
  diagnostics: [],
  png: new Uint8Array(0),
  rgba: new Uint8Array(width * height * 4),
});

const fake = async (): Promise<RustRenderer> => ({
  project: sceneFor,
  projectShapes: sceneFor,
  projectWire: () => {
    throw new Error("unused");
  },
  projectShapesWire: () => {
    throw new Error("unused");
  },
  hitTest: () => null,
  dispose: () => {},
});

describe("width views on the canvas", () => {
  beforeAll(() => setLocale("en"));

  it("shows the chosen range and the three widths with one selection and no document change", async () => {
    const document = boxDocument([
      boxNode("root", null, ["head"], { geometry: { x: 0, y: 0, width: 1440, height: 200, rotation: 0 } }),
      boxNode("head", "root", [], { geometry: { x: 0, y: 0, width: 300, height: 40, rotation: 0 } }),
    ]);
    document.manifest.breakpoints = [{ id: parseId("phone"), name: "Phone", min_width: 0, max_width: 768 }];
    const store = new DocumentStore({ document });
    const before = toJson(store.getDocument());
    const user = userEvent.setup();
    render(
      <Design
        document={store.getDocument()}
        pageId={document.manifest.pages[0]!.id.value}
        initialSelection={["head"]}
        onCommand={(batch) => applyCanvasCommand(store, batch)}
        loadRenderer={fake}
      />,
    );

    await user.selectOptions(screen.getByRole("combobox", { name: "Editing" }), "phone");
    expect(await screen.findByTestId("width-view-390")).toBeInTheDocument();
    expect(screen.queryByTestId("width-view-768")).toBeNull();
    await user.click(screen.getByTestId("width-views-close"));
    expect(screen.queryByTestId("width-views")).toBeNull();
    await user.click(screen.getByTestId("width-range-show"));
    expect(screen.getByTestId("width-views")).toBeInTheDocument();
    await user.selectOptions(screen.getByRole("combobox", { name: "Editing" }), "");
    expect(screen.queryByTestId("width-views")).toBeNull();

    screen.getByRole("button", { name: "All widths" }).focus();
    await user.keyboard("{Enter}");
    for (const width of [390, 768, 1440]) {
      expect(await screen.findByTestId(`width-view-${width}-selected-head`)).toBeInTheDocument();
    }
    // A click on the screen background in one view changes the selection in all of them.
    fireEvent.click(screen.getByTestId("width-view-frame-768"), { clientX: 500, clientY: 150 }); // jsdom boxes are 0 sized: these are scene px
    await waitFor(() => expect(screen.queryByTestId("width-view-390-selected-head")).toBeNull());
    for (const width of [390, 768, 1440]) {
      expect(screen.getByTestId(`width-view-${width}-selected-root`)).toBeInTheDocument();
    }
    // Opened from the covered toolbar, the view has the focus and Escape returns to the canvas.
    expect(screen.getByTestId("width-views")).toHaveFocus();
    await user.keyboard("{Escape}");
    expect(screen.queryByTestId("width-views")).toBeNull();

    expect(toJson(store.getDocument())).toBe(before);
    expect(store.getHistorySnapshot().past).toHaveLength(0);
  });

  it("shows in W and H what the range view draws, and stores none of it", async () => {
    // A layer that fills the frame and is as tall as its content: 40 px in a wide frame, 90 in a narrow one.
    const laid = (doc: Document, width: number, height: number): RendererScene => {
      const scene = sceneFor(doc, width, height);
      const root = doc.manifest.pages[0]!.nodes[0]!.geometry.width;
      return { ...scene, nodes: scene.nodes.map((box) => (box.id === "head" ? { ...box, width: root, height: root > 768 ? 40 : 90 } : box)) };
    };
    const document = boxDocument([
      boxNode("root", null, ["head"], { geometry: { x: 0, y: 0, width: 1440, height: 200, rotation: 0 } }),
      boxNode("head", "root", [], { geometry: { x: 0, y: 0, width: 300, height: 40, rotation: 0 }, size_mode: ["fill", "hug"] }),
    ]);
    document.manifest.breakpoints = [{ id: parseId("phone"), name: "Phone", min_width: 0, max_width: 768 }];
    const store = new DocumentStore({ document });
    const before = toJson(store.getDocument());
    const user = userEvent.setup();
    render(
      <Design
        document={store.getDocument()}
        pageId={document.manifest.pages[0]!.id.value}
        initialSelection={["head"]}
        onCommand={(batch) => applyCanvasCommand(store, batch)}
        loadRenderer={async () => ({ ...(await fake()), project: laid, projectShapes: laid })}
      />,
    );
    const size = () => ["width", "height"].map((field) => window.document.querySelector<HTMLInputElement>(`[data-geometry-field="${field}"]`)?.value);
    await waitFor(() => expect(size()).toEqual(["1440", "40"]));

    await user.selectOptions(screen.getByRole("combobox", { name: "Editing" }), "phone");
    await waitFor(() => expect(size()).toEqual(["390", "90"]));
    await user.click(screen.getByTestId("width-views-close"));
    await waitFor(() => expect(size()).toEqual(["1440", "40"]));
    expect(toJson(store.getDocument())).toBe(before);
  });
});
