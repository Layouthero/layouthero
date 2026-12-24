// Prototype preview overlays (M6-05): stack, Esc order, focus, inert background, Back and Restart.
// Rendering is replaced by a fake rasterizer; pixels and real layout are covered in Chromium.
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { fireEvent, render, screen, waitFor } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { MemoryRouter, Route, Routes } from "react-router-dom";
import { parseId, type Document, type DocumentStore, type Node, type PrototypeLink, type PrototypeOverlay } from "@layouthero/core";
import { LocalProjectContext } from "../components/LocalProjectContext";
import { Play, type PlayRasterize } from "./Play";
import { overlayWidthPercent } from "../play/OverlayLayer";
import { createPlanTestKit, type PlanTestKit } from "../test/planProject";

let kit: PlanTestKit;

function node(id: string, name: string, parent: string | null, children: string[] = []): Node {
  return {
    id: parseId(id), kind: parent ? "rect" : "frame", name, parent_id: parent ? parseId(parent) : null,
    children: children.map(parseId), visible: true, locked: false,
    geometry: { x: 0, y: 0, width: 200, height: 120, rotation: 0 },
    layout: { kind: "none" }, size_mode: ["fixed", "fixed"], min: [0, 0], max: [1000, 1000],
    paint: { kind: "none" }, asset_ref: null, component_ref: null, overrides: {}, semantic_role: null,
  } as unknown as Node;
}

const link = (id: string, source: string, target: string, extra: Partial<PrototypeLink> = {}): PrototypeLink => ({
  id: parseId(id), source_node_id: parseId(source), trigger: "click", target_frame_id: parseId(target), ...extra,
});
const open = (overlay: Partial<PrototypeOverlay> = {}): Partial<PrototypeLink> => ({
  action: "open_overlay",
  overlay: { modal: true, position: "center", ...overlay },
});

/** Screen A → screen B, B opens frame M, M closes itself. */
function doc(links: PrototypeLink[]): Document {
  const nodes = [
    node("fa", "Ramka A", null, ["go"]), node("go", "Dalej", "fa"),
    node("fb", "Ramka B", null, ["more"]), node("more", "Więcej", "fb"),
    node("fm", "Okno", null, ["x"]), node("x", "Zamknij", "fm"),
  ];
  return {
    manifest: {
      format_version: 1, document_id: parseId("doc-1"), project_id: parseId("proj-1"), title: "T",
      created_at: "2026-12-21T00:00:00Z", updated_at: "2026-12-21T00:00:00Z",
      pages: [{
        id: parseId("p1"), name: "Strona", nodes, ordered_root_ids: ["fa", "fb", "fm"].map(parseId),
        prototype: { start_frame_id: parseId("fa"), links },
      }],
      active_branch: null, revision: 1,
    },
    tokens: [], components: [],
  } as unknown as Document;
}

const rects: Record<string, string> = { fa: "go", fb: "more", fm: "x" };
const rasterize: PlayRasterize = async (frameId) => ({
  ok: true,
  raster: {
    frameId, src: "data:image/png;base64,iVBORw0KGgo=", width: 200, height: 120, scale: 2,
    nodeRects: { [rects[frameId]!]: { x: 20, y: 30, width: 60, height: 24 } },
  },
});

async function renderPlay(document: Document) {
  const entry = await kit.project("p1", {});
  const project = { ...entry.project, commands: { getDocument: () => document, getSnapshot: () => document } as unknown as DocumentStore };
  return render(
    <LocalProjectContext.Provider value={project}>
      <MemoryRouter initialEntries={[{ pathname: "/p/p1/play", state: { returnTo: "/p/p1/design/overview" } }]}>
        <Routes>
          <Route path="/p/:projectId/play" element={<Play rasterize={rasterize} />} />
          <Route path="*" element={<p>poza</p>} />
        </Routes>
      </MemoryRouter>
    </LocalProjectContext.Provider>,
  );
}

const flow = (overlay: Partial<PrototypeOverlay> = {}) =>
  doc([
    link("ab", "go", "fb"),
    link("open", "more", "fm", open(overlay)),
    link("close", "x", "fm", { action: "close_overlay" }),
  ]);

const frameName = () => screen.getByTestId("play-frame-name");
const dialog = () => screen.queryByRole("dialog");
const baseWrap = () => screen.getByTestId("play-frame-img").parentElement!;

async function toModal(user: ReturnType<typeof userEvent.setup>) {
  await user.click(await screen.findByTestId("play-hotspot-ab"));
  await waitFor(() => expect(frameName()).toHaveTextContent("Ramka B"));
  await user.click(await screen.findByTestId("play-hotspot-open"));
  return screen.findByRole("dialog", { name: "Nakładka: Okno" });
}

describe("Play with overlays", () => {
  beforeEach(() => {
    window.localStorage.clear();
    kit = createPlanTestKit("layouthero-play-overlay");
  });
  afterEach(async () => {
    await kit.dispose();
  });

  it("shows where one can press: for a moment after a press beside the links, and while the list is open", async () => {
    const user = userEvent.setup();
    await renderPlay(flow());
    const link = await screen.findByTestId("play-hotspot-ab");
    const stage = screen.getByTestId("play-stage");
    expect(stage).not.toHaveAttribute("data-hint");
    expect(stage).not.toHaveAttribute("data-links");
    await user.click(screen.getByTestId("play-frame-img"));
    expect(stage).toHaveAttribute("data-hint");
    await waitFor(() => expect(stage).not.toHaveAttribute("data-hint"), { timeout: 2000 });

    // The list keeps the places in sight; the row under the pointer marks its own.
    await user.click(screen.getByTestId("play-list-toggle"));
    expect(stage).toHaveAttribute("data-links", "shown");
    await user.hover(screen.getByTestId("play-hotspot-item-ab"));
    expect(link).toHaveAttribute("data-pointed");
    await user.unhover(screen.getByTestId("play-hotspot-item-ab"));
    expect(link).not.toHaveAttribute("data-pointed");

    // A press on a link does its work and marks nothing.
    await user.click(link);
    await waitFor(() => expect(frameName()).toHaveTextContent("Ramka B"));
    expect(stage).not.toHaveAttribute("data-hint");
  });

  it("A → B → modal: dialog takes focus, the screen is inert, Esc closes it first and then leaves", async () => {
    const user = userEvent.setup();
    await renderPlay(flow());
    await user.click(await screen.findByTestId("play-list-toggle"));
    const modal = await toModal(user);
    expect(modal).toHaveAttribute("aria-modal", "true");
    expect(modal).toHaveFocus();
    // The title names what is on the screen: the frame and what lies on it.
    expect(frameName()).toHaveTextContent("Nakładka Okno na ramce „Ramka B”");
    expect(baseWrap()).toHaveAttribute("inert");
    expect(screen.getByTestId("play-hotspot-list")).toHaveAttribute("inert");

    // Tab stays inside the dialog: its hotspot, its close button, the hotspot again.
    const hotspot = await screen.findByTestId("play-hotspot-close");
    await user.tab();
    expect(hotspot).toHaveFocus();
    await user.tab();
    expect(screen.getByTestId("play-overlay-close")).toHaveFocus();
    await user.tab();
    expect(hotspot).toHaveFocus();
    await user.tab({ shift: true });
    expect(screen.getByTestId("play-overlay-close")).toHaveFocus();

    await user.keyboard("{Escape}");
    expect(dialog()).not.toBeInTheDocument();
    expect(frameName()).toHaveTextContent("Ramka B");
    await waitFor(() => expect(screen.getByTestId("play-hotspot-open")).toHaveFocus());
    expect(baseWrap()).not.toHaveAttribute("inert");

    await user.keyboard("{Escape}");
    expect(screen.getByText("poza")).toBeInTheDocument();
  });

  it("the close link closes; Back undoes the close, then the open; Restart clears the stack", async () => {
    const user = userEvent.setup();
    await renderPlay(flow());
    await toModal(user);
    await user.click(await screen.findByTestId("play-hotspot-close"));
    expect(dialog()).not.toBeInTheDocument();

    await user.click(screen.getByTestId("play-back")); // undoes the close
    expect(await screen.findByRole("dialog")).toBeInTheDocument();
    await user.click(screen.getByTestId("play-back")); // undoes the open
    expect(dialog()).not.toBeInTheDocument();
    expect(frameName()).toHaveTextContent("Ramka B");

    await user.click(await screen.findByTestId("play-hotspot-open"));
    await user.click(screen.getByTestId("play-restart"));
    await waitFor(() => expect(frameName()).toHaveTextContent("Ramka A"));
    expect(dialog()).not.toBeInTheDocument();
    expect(screen.getByTestId("play-restart")).toBeDisabled();
    await user.click(screen.getByTestId("play-end"));
    expect(screen.getByText("poza")).toBeInTheDocument();
  });

  it("a non-modal overlay leaves the screen active; the backdrop closes only when asked to", async () => {
    const user = userEvent.setup();
    await renderPlay(flow({ modal: false, close_on_outside_click: true }));
    const overlay = await toModal(user);
    expect(overlay).toHaveAttribute("aria-modal", "false");
    expect(baseWrap()).not.toHaveAttribute("inert");
    await user.click(screen.getByTestId("play-frame-img")); // outside the dialog
    expect(dialog()).not.toBeInTheDocument();
  });

  it("a modal backdrop click does nothing without close_on_outside_click and closes with it", async () => {
    const user = userEvent.setup();
    const first = await renderPlay(flow());
    await toModal(user);
    await user.click(screen.getByTestId("play-overlay-layer"));
    expect(dialog()).toBeInTheDocument();
    first.unmount();

    await renderPlay(flow({ close_on_outside_click: true }));
    await toModal(user);
    await user.click(screen.getByTestId("play-overlay-layer"));
    expect(dialog()).not.toBeInTheDocument();
  });

  it("an after_delay overlay does not reopen after it was closed", async () => {
    const user = userEvent.setup();
    await renderPlay(doc([link("auto", "go", "fm", { ...open(), trigger: "after_delay", delay_ms: 100 })]));
    await screen.findByRole("dialog", {}, { timeout: 2000 });
    await user.keyboard("{Escape}");
    await new Promise((resolve) => setTimeout(resolve, 300));
    expect(dialog()).not.toBeInTheDocument();
  });

  it("a close link with nothing open is disabled", async () => {
    await renderPlay(doc([link("close", "go", "fa", { action: "close_overlay" })]));
    expect(await screen.findByTestId("play-hotspot-close")).toHaveAttribute("aria-disabled", "true");
    fireEvent.click(await screen.findByTestId("play-list-toggle"));
    expect(screen.getByTestId("play-hotspot-item-close")).toBeDisabled();
  });
});

describe("overlayWidthPercent", () => {
  it("draws to the scale of the screen and shrinks a larger overlay to fit", () => {
    expect(overlayWidthPercent({ width: 100, height: 50 }, { width: 400, height: 800 })).toBe(25);
    expect(overlayWidthPercent({ width: 800, height: 400 }, { width: 400, height: 800 })).toBe(100);
    expect(overlayWidthPercent({ width: 200, height: 800 }, { width: 400, height: 400 })).toBe(25);
  });
});
