// Prototype preview: stored start frame, hotspot links (click, hover, after_delay), keyboard,
// dangling targets and diagnostics. Rendering is replaced by a fake rasterizer; the pixels are
// covered by the Chromium test (playPrototype.browser.test.ts).
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { fireEvent, render, screen, waitFor } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { MemoryRouter, Route, Routes } from "react-router-dom";
import { parseId, type Document, type DocumentStore, type Node, type PrototypeLink } from "@layouthero/core";
import { LocalProjectContext } from "../components/LocalProjectContext";
import { Play, type PlayRasterize } from "./Play";
import { playDiagnostics } from "../play/hotspots";
import { createPlanTestKit, type PlanTestKit } from "../test/planProject";

let kit: PlanTestKit;

function node(id: string, kind: "frame" | "rect", parent: string | null, children: string[] = []): Node {
  return {
    id: parseId(id), kind, name: id === "btn" ? "Przycisk" : id === "fa" ? "Ramka A" : id === "fb" ? "Ramka B" : id,
    parent_id: parent ? parseId(parent) : null, children: children.map(parseId), visible: true, locked: false,
    geometry: { x: 0, y: 0, width: 200, height: 120, rotation: 0 },
    layout: { kind: "none" }, size_mode: ["fixed", "fixed"], min: [0, 0], max: [1000, 1000],
    paint: { kind: "none" }, asset_ref: null, component_ref: null, overrides: {}, semantic_role: null,
  } as unknown as Node;
}

function link(id: string, trigger: PrototypeLink["trigger"], target: string, delay?: number): PrototypeLink {
  return {
    id: parseId(id), source_node_id: parseId("btn"), trigger, target_frame_id: parseId(target),
    ...(delay !== undefined ? { delay_ms: delay } : {}),
  };
}

function doc(options: { start?: string; links?: PrototypeLink[]; frames?: string[] }): Document {
  const frames = options.frames ?? ["fa", "fb"];
  const nodes = [
    ...frames.map((id) => node(id, "frame", null, id === "fa" ? ["btn"] : [])),
    node("btn", "rect", "fa"),
  ];
  return {
    manifest: {
      format_version: 1, document_id: parseId("doc-1"), project_id: parseId("proj-1"), title: "T",
      created_at: "2026-12-21T00:00:00Z", updated_at: "2026-12-21T00:00:00Z",
      pages: [{
        id: parseId("p1"), name: "Strona", nodes, ordered_root_ids: frames.map(parseId),
        ...(options.links ? { prototype: { ...(options.start ? { start_frame_id: parseId(options.start) } : {}), links: options.links } } : {}),
      }],
      active_branch: null, revision: 1,
    },
    tokens: [], components: [],
  } as unknown as Document;
}

const rasterize: PlayRasterize = async (frameId) => ({
  ok: true,
  raster: {
    frameId, src: "data:image/png;base64,iVBORw0KGgo=", width: 200, height: 120, scale: 2,
    ...(frameId === "fa" ? {
      nodeRects: { btn: { x: 20, y: 30, width: 60, height: 24 } },
      layerLinks: [{ nodeId: "fa", layerId: "fa", name: "Ramka A", url: "page:page-1", x: 0, y: 0, width: 200, height: 120, destination: { kind: "frame" as const, frameId: "fb", targetNodeId: undefined, targetName: "Ramka B" } }],
    } : {}),
  },
});

async function renderPlay(document: Document, search = "") {
  const entry = await kit.project("p1", {});
  const project = { ...entry.project, commands: { getDocument: () => document, getSnapshot: () => document } as unknown as DocumentStore };
  return render(
    <LocalProjectContext.Provider value={project}>
      <MemoryRouter initialEntries={[{ pathname: "/p/p1/play", search, state: { returnTo: "/p/p1/design/overview" } }]}>
        <Routes>
          <Route path="/p/:projectId/play" element={<Play rasterize={rasterize} />} />
          <Route path="*" element={<p>poza</p>} />
        </Routes>
      </MemoryRouter>
    </LocalProjectContext.Provider>,
  );
}

const frameName = () => screen.getByTestId("play-frame-name");

describe("Play with prototype links", () => {
  beforeEach(() => {
    window.localStorage.clear();
    kit = createPlanTestKit("layouthero-play-prototype");
  });
  afterEach(async () => {
    await kit.dispose();
  });

  it("starts at the stored start frame, a mouse click on the hotspot opens the target, Back returns", async () => {
    const user = userEvent.setup();
    await renderPlay(doc({ start: "fa", links: [link("l1", "click", "fb")] }));
    await waitFor(() => expect(frameName()).toHaveTextContent("Ramka: Ramka A"));
    const hotspot = await screen.findByTestId("play-hotspot-l1");
    // Positioned in percent of the frame: 20/200, 30/120, 60/200, 24/120.
    expect(hotspot).toHaveStyle({ left: "10%", top: "25%", width: "30%", height: "20%" });
    await user.click(hotspot);
    await waitFor(() => expect(frameName()).toHaveTextContent("Ramka: Ramka B"));
    expect(screen.queryByTestId("play-hotspot-l1")).not.toBeInTheDocument();
    await user.click(screen.getByTestId("play-back"));
    await waitFor(() => expect(frameName()).toHaveTextContent("Ramka: Ramka A"));
    expect(await screen.findByTestId("play-hotspot-l1")).toBeInTheDocument();
  });

  it("a site link around a prototype hotspot comes first in the DOM, so the hotspot wins under the pointer", async () => {
    await renderPlay(doc({ start: "fa", links: [link("l1", "click", "fb")] }));
    await waitFor(() => expect(frameName()).toHaveTextContent("Ramka: Ramka A"));
    const layerLink = await screen.findByTestId("play-layerlink-fa");
    const hotspot = screen.getByTestId("play-hotspot-l1");
    expect(layerLink.compareDocumentPosition(hotspot) & Node.DOCUMENT_POSITION_FOLLOWING).not.toBe(0);
    expect(layerLink.tabIndex).toBeGreaterThanOrEqual(0);
    expect(hotspot.tabIndex).toBeGreaterThanOrEqual(0);
  });

  it("following a site link moves focus to the frame that opened", async () => {
    const user = userEvent.setup();
    await renderPlay(doc({ start: "fa", links: [link("l1", "click", "fb")] }));
    await user.click(await screen.findByTestId("play-layerlink-fa"));
    await waitFor(() => expect(frameName()).toHaveTextContent("Ramka: Ramka B"));
    expect(document.activeElement).toBe(frameName());
  });

  it("?frame= overrides the stored start frame", async () => {
    await renderPlay(doc({ start: "fa", links: [link("l1", "click", "fb")] }), "?frame=fb");
    await waitFor(() => expect(frameName()).toHaveTextContent("Ramka: Ramka B"));
  });

  it("Tab reaches the hotspot with a focus target and Enter activates it", async () => {
    const user = userEvent.setup();
    await renderPlay(doc({ start: "fa", links: [link("l1", "click", "fb")] }));
    const hotspot = await screen.findByTestId("play-hotspot-l1");
    // Size, the list switch, What the preview shows, End preview, then the layer link around it (Back and Restart are disabled)
    for (let i = 0; i < 6; i += 1) await user.tab();
    expect(document.activeElement).toBe(hotspot);
    expect(hotspot).toHaveAccessibleName("Przejdź do: Ramka B (Przycisk)");
    await user.keyboard("{Enter}");
    await waitFor(() => expect(frameName()).toHaveTextContent("Ramka: Ramka B"));
  });

  it("a hover link fires when the pointer enters, after the grace period", async () => {
    const user = userEvent.setup();
    await renderPlay(doc({ start: "fa", links: [link("l1", "hover", "fb")] }));
    const hotspot = await screen.findByTestId("play-hotspot-l1");
    await new Promise((resolve) => setTimeout(resolve, 350));
    await user.hover(hotspot);
    await waitFor(() => expect(frameName()).toHaveTextContent("Ramka: Ramka B"));
  });

  it("an after_delay link fires once after its delay", async () => {
    await renderPlay(doc({ start: "fa", links: [link("l1", "after_delay", "fb", 150)] }));
    await waitFor(() => expect(frameName()).toHaveTextContent("Ramka: Ramka A"));
    expect(frameName()).toHaveTextContent("Ramka: Ramka A");
    await waitFor(() => expect(frameName()).toHaveTextContent("Ramka: Ramka B"), { timeout: 2000 });
  });

  it("a deleted target keeps its hotspot, blocked, and is reported", async () => {
    const user = userEvent.setup();
    await renderPlay(doc({ start: "fa", links: [link("l1", "click", "fb")], frames: ["fa"] }));
    const hotspot = await screen.findByTestId("play-hotspot-l1");
    expect(hotspot).toHaveAttribute("data-blocked", "true");
    await user.click(hotspot);
    expect(frameName()).toHaveTextContent("Ramka: Ramka A");
    fireEvent.click(screen.getByTestId("play-list-toggle"));
    const diagnostics = screen.getByTestId("play-diagnostics");
    expect(diagnostics.querySelector('[data-code="dangling_target"]')).toHaveTextContent("Przycisk");
    // The list of the links says it in words: an id tells nobody what is missing.
    const row = screen.getByTestId("play-hotspot-item-l1");
    expect(row).toHaveTextContent("usunięta ramka");
    expect(row).not.toHaveTextContent("fb");
  });

  it("without a stored start frame it begins at the first frame; the choice says why it is there", async () => {
    const first = await renderPlay(doc({}));
    expect(await screen.findByTestId("play-start")).toHaveTextContent("Projekt nie ma ramki startowej");
    first.unmount();
    await renderPlay(doc({}), "?choose");
    expect(await screen.findByTestId("play-chooser")).toBeInTheDocument();
    expect(screen.getByTestId("play-chooser-note")).toHaveAttribute("data-code", "no_start_frame");
  });

  it("the line about the start says how the frame was really found", async () => {
    // Frame B is the closest to the width of the test window; frame A is a phone.
    const sized = (options: Parameters<typeof doc>[0]) => {
      const document = doc(options);
      for (const item of document.manifest.pages[0]!.nodes) {
        if (item.id.value === "fa") item.geometry = { ...item.geometry, width: 390, height: 844 };
        if (item.id.value === "fb") item.geometry = { ...item.geometry, width: window.innerWidth, height: 700 };
      }
      return document;
    };
    const lineOf = async (document: Document, search: string, frame: string) => {
      const view = await renderPlay(document, search);
      await waitFor(() => expect(frameName()).toHaveTextContent(`Ramka: ${frame}`));
      const text = screen.queryByTestId("play-start")?.querySelector("p")?.textContent ?? null;
      view.unmount();
      return text;
    };
    // No address: the closest one, and only here the width is the reason.
    expect(await lineOf(sized({}), "", "Ramka B")).toBe("Projekt nie ma ramki startowej, więc podgląd zaczyna od najbliższej szerokości tego okna: „Ramka B”.");
    // The address names the frame, also when it is the closest one.
    expect(await lineOf(sized({}), "?frame=fa", "Ramka A")).toBe("Podgląd zaczyna od „Ramka A”. Projekt nie ma ramki startowej.");
    expect(await lineOf(sized({}), "?frame=fb", "Ramka B")).toBe("Podgląd zaczyna od „Ramka B”. Projekt nie ma ramki startowej.");
    // A stored start frame needs no line: opened by itself, by the address, or passed over by the address.
    expect(await lineOf(sized({ start: "fa", links: [] }), "", "Ramka A")).toBeNull();
    expect(await lineOf(sized({ start: "fa", links: [] }), "?frame=fa", "Ramka A")).toBeNull();
    expect(await lineOf(sized({ start: "fa", links: [] }), "?frame=fb", "Ramka B")).toBeNull();
    // A deleted start frame is the reason only when the address names no other.
    expect(await lineOf(sized({ start: "gone", links: [] }), "", "Ramka B")).toBe("Ramka startowa została usunięta, więc podgląd zaczyna od „Ramka B”.");
    expect(await lineOf(sized({ start: "gone", links: [] }), "?frame=fa", "Ramka A")).toBe("Podgląd zaczyna od „Ramka A”. Projekt nie ma ramki startowej.");
    // The address names a frame that is gone: nothing starts, the choice is offered.
    await renderPlay(sized({}), "?frame=gone");
    expect(await screen.findByTestId("play-frame-missing")).toBeInTheDocument();
    expect(screen.getByTestId("play-chooser")).toBeInTheDocument();
    expect(screen.queryByTestId("play-start")).toBeNull();
  });

  it("a frame without hotspots falls back to the brief list", async () => {
    await renderPlay(doc({ start: "fa", links: [link("l1", "click", "fb")] }), "?frame=fb");
    await waitFor(() => expect(frameName()).toHaveTextContent("Ramka: Ramka B"));
    fireEvent.click(screen.getByTestId("play-list-toggle"));
    expect(screen.queryByTestId("play-hotspot-list")).not.toBeInTheDocument();
    expect(screen.getByTestId("play-transitions")).toBeInTheDocument();
  });
});

describe("playDiagnostics", () => {
  it("reports an unsupported trigger and a deleted start frame without throwing", () => {
    const d = doc({ start: "gone", links: [link("l1", "click", "fb")] });
    (d.manifest.pages[0]!.prototype!.links[0] as { trigger: string }).trigger = "swipe";
    expect(playDiagnostics(d).map((entry) => entry.code)).toEqual(["dangling_start_frame", "invalid_trigger"]);
  });
});
