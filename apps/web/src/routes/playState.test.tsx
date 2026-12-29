// Prototype preview variant changes and dissolve (M6-05): session-only values, Back and Restart,
// announcements, interrupting a transition, reduced motion, broken links. The rasterizer and the
// Web Animations API are fakes; real pixels and real animations are covered in Chromium.
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { fireEvent, act, render, screen, waitFor } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { MemoryRouter, Route, Routes } from "react-router-dom";
import { parseId, toJson, type Component, type Document, type DocumentStore, type Node, type PrototypeLink } from "@layouthero/core";
import { LocalProjectContext } from "../components/LocalProjectContext";
import { Play, type PlayRasterize } from "./Play";
import type { PlayVariants } from "../play/playNavigation";
import { createPlanTestKit, type PlanTestKit } from "../test/planProject";

let kit: PlanTestKit;

function node(id: string, name: string, kind: Node["kind"], parent: string | null, children: string[] = []): Node {
  return {
    id: parseId(id), kind, name, parent_id: parent ? parseId(parent) : null, children: children.map(parseId),
    visible: true, locked: false, geometry: { x: 0, y: 0, width: 200, height: 120, rotation: 0 },
    layout: { kind: "none" }, size_mode: ["fixed", "fixed"], min: [0, 0], max: [1000, 1000],
    paint: { kind: "none" }, asset_ref: null, component_ref: null, overrides: {}, semantic_role: null,
  } as unknown as Node;
}

const toggle: Component = {
  id: parseId("toggle"), name: "Toggle", root_node_id: parseId("toggle-root"),
  nodes: [node("toggle-root", "root", "frame", null)], overrides_whitelist: [],
  variant_axes: [{ name: "state", values: ["off", "on"], default_value: "off" }],
  variants: [
    { combination: { state: "off" }, properties: {} },
    { combination: { state: "on" }, properties: {} },
  ],
};

const DISSOLVE = { kind: "dissolve", duration_ms: 400, easing: "linear" } as const;
const link = (id: string, source: string, target: string, extra: Partial<PrototypeLink> = {}): PrototypeLink => ({
  id: parseId(id), source_node_id: parseId(source), trigger: "click", target_frame_id: parseId(target), ...extra,
});
const setState = (id: string, source: string, value: string, extra: Partial<PrototypeLink> = {}) =>
  link(id, source, "fa", {
    action: "set_variant",
    variant_change: { instance_node_id: parseId("sw"), values: { state: value } },
    ...extra,
  });

/** Frame A holds two buttons and the instance "Lampka"; frame B is a second screen. */
function doc(links: PrototypeLink[]): Document {
  const instance = { ...node("sw", "Lampka", "instance", "fa"), component_ref: parseId("toggle") };
  const nodes = [
    node("fa", "Ramka A", "frame", null, ["on", "go", "sw"]), node("on", "Włącz", "rect", "fa"),
    node("go", "Dalej", "rect", "fa"), instance,
    node("fb", "Ramka B", "frame", null, ["ret"]), node("ret", "Wróć", "rect", "fb"),
  ];
  return {
    manifest: {
      format_version: 1, document_id: parseId("doc-1"), project_id: parseId("proj-1"), title: "T",
      created_at: "2026-12-21T00:00:00Z", updated_at: "2026-12-21T00:00:00Z",
      pages: [{
        id: parseId("p1"), name: "Strona", nodes, ordered_root_ids: ["fa", "fb"].map(parseId),
        prototype: { start_frame_id: parseId("fa"), links },
      }],
      active_branch: null, revision: 1,
    },
    tokens: [], components: [toggle],
  } as unknown as Document;
}

const drawn: Array<[string, PlayVariants]> = [];
const rasterize: PlayRasterize = async (frameId, variants) => {
  drawn.push([frameId, variants]);
  const box = (x: number) => ({ x, y: 10, width: 40, height: 20 });
  return {
    ok: true,
    raster: {
      frameId,
      src: `data:image/png;base64,${frameId}:${Object.entries(variants).map(([instance, values]) => `${instance}=${Object.values(values).join("/")}`).join(",")}`,
      width: 200, height: 120, scale: 2,
      nodeRects: frameId === "fa" ? { on: box(10), go: box(60) } : { ret: box(10) },
    },
  };
};

async function renderPlay(document: Document, raster: PlayRasterize = rasterize) {
  const entry = await kit.project("p1", {});
  const project = { ...entry.project, commands: { getDocument: () => document, getSnapshot: () => document } as unknown as DocumentStore };
  return render(
    <LocalProjectContext.Provider value={project}>
      <MemoryRouter initialEntries={["/p/p1/play"]}>
        <Routes>
          <Route path="/p/:projectId/play" element={<Play rasterize={raster} />} />
        </Routes>
      </MemoryRouter>
    </LocalProjectContext.Provider>,
  );
}

interface FakeAnimation {
  frames: unknown;
  options: KeyframeAnimationOptions;
  cancelled: boolean;
  onfinish: (() => void) | null;
  cancel: () => void;
}
const animations: FakeAnimation[] = [];
let reducedMotion = false;

const lastState = () => drawn[drawn.length - 1]![1].sw?.state ?? "off";
const live = () => screen.getByTestId("play-live");
const ghosts = () => window.document.querySelectorAll(".lh-play-ghost");
const press = async (user: ReturnType<typeof userEvent.setup>, id: string) => user.click(await screen.findByTestId(`play-hotspot-${id}`));

describe("Play with variant changes and transitions", () => {
  beforeEach(() => {
    window.localStorage.clear();
    kit = createPlanTestKit("layouthero-play-state");
    drawn.length = 0;
    animations.length = 0;
    reducedMotion = false;
    vi.stubGlobal("matchMedia", (query: string) => ({
      matches: reducedMotion && query.includes("prefers-reduced-motion"), media: query,
      addEventListener: () => undefined, removeEventListener: () => undefined,
    }));
    HTMLElement.prototype.animate = function (frames: unknown, options: unknown) {
      const fake: FakeAnimation = {
        frames, options: options as KeyframeAnimationOptions, cancelled: false, onfinish: null,
        cancel: () => void (fake.cancelled = true),
      };
      animations.push(fake);
      return fake as unknown as Animation;
    };
  });
  afterEach(async () => {
    vi.unstubAllGlobals();
    delete (HTMLElement.prototype as { animate?: unknown }).animate;
    await kit.dispose();
  });

  it("changes the drawn variant only in the session, announces it, and Back and Restart undo it", async () => {
    const user = userEvent.setup();
    const document = doc([setState("von", "on", "on"), link("nav", "go", "fb"), link("back", "ret", "fa")]);
    const before = toJson(document);
    await renderPlay(document);
    await press(user, "von");
    await waitFor(() => expect(lastState()).toBe("on"));
    expect(live()).toHaveTextContent("Zmieniono wariant: Lampka, state = on.");
    expect(screen.getByTestId("play-hotspot-von")).toHaveFocus();

    // The same values again are not a step.
    await press(user, "von");
    await user.click(screen.getByTestId("play-back"));
    // The values are back at rest; the frame is already drawn for them, so the picture
    // comes from the cache and no new draw is made.
    await waitFor(() => expect(live()).toHaveTextContent("Zmieniono wariant: Lampka, state = off."));
    expect(live()).toHaveTextContent("Zmieniono wariant: Lampka, state = off.");
    expect(screen.getByTestId("play-back")).toBeDisabled();

    // Values survive navigation; Restart clears them.
    await press(user, "von");
    await press(user, "nav");
    await waitFor(() => expect(screen.getByTestId("play-frame-name")).toHaveTextContent("Ramka B"));
    await press(user, "back");
    // The values survived: the frame draws them again, from the cache if it was drawn before.
    await waitFor(() => expect(screen.getByTestId("play-frame-img").getAttribute("src")).toContain("fa:sw=on"));
    await user.click(screen.getByTestId("play-restart"));
    await waitFor(() => expect(screen.getByTestId("play-frame-img").getAttribute("src")).toBe("data:image/png;base64,fa:"));
    expect(toJson(document)).toBe(before);
  });

  it("is reachable from the keyboard", async () => {
    const user = userEvent.setup();
    await renderPlay(doc([setState("von", "on", "on")]));
    const hotspot = await screen.findByTestId("play-hotspot-von");
    expect(hotspot).toHaveAccessibleName("Zmień wariant Lampka: state = on (Włącz)");
    hotspot.focus();
    await user.keyboard("{Enter}");
    await waitFor(() => expect(lastState()).toBe("on"));
  });

  it("a new action halfway through a dissolve finishes it at its end state first", async () => {
    const user = userEvent.setup();
    await renderPlay(doc([setState("von", "on", "on", { transition: DISSOLVE }), link("nav", "go", "fb", { transition: DISSOLVE })]));
    await press(user, "von");
    await waitFor(() => expect(animations).toHaveLength(1));
    expect(animations[0]!.options).toMatchObject({ duration: 400, easing: "linear", fill: "forwards" });
    expect(animations[0]!.frames).toEqual([{ opacity: 1 }, { opacity: 0 }]);
    // The screen below is already at the end state; the copy offers nothing to focus or find.
    expect(lastState()).toBe("on");
    expect(ghosts()).toHaveLength(1);
    expect(ghosts()[0]!.querySelectorAll("button, [data-testid], [data-link-opener]")).toHaveLength(0);
    expect(ghosts()[0]).toHaveAttribute("aria-hidden", "true");

    await press(user, "nav");
    expect(animations[0]!.cancelled).toBe(true);
    await waitFor(() => expect(animations).toHaveLength(2));
    expect(ghosts()).toHaveLength(1);
    expect(ghosts()[0]!.querySelector("img")).toHaveAttribute("src", "data:image/png;base64,fa:sw=on");
    expect(screen.getByTestId("play-frame-img")).toHaveAttribute("data-frame-id", "fb");

    act(() => animations[1]!.onfinish!());
    expect(ghosts()).toHaveLength(0);
  });

  it("a dissolve to another variant waits for the picture of the new state, then fades", async () => {
    const user = userEvent.setup();
    let finish: () => void = () => undefined;
    const slow = new Promise<void>((resolve) => (finish = resolve));
    await renderPlay(doc([setState("von", "on", "on", { transition: DISSOLVE })]), async (frameId, variants) => {
      const result = await rasterize(frameId, variants);
      if (variants.sw?.state === "on") await slow;
      return result;
    });
    await press(user, "von");
    await waitFor(() => expect(lastState()).toBe("on"));
    // The copy of the old state stands still over the old picture: nothing fades to it.
    expect(ghosts()).toHaveLength(1);
    expect(screen.getByTestId("play-frame-img").getAttribute("src")).not.toContain("sw=on");
    expect(animations).toHaveLength(0);

    await act(async () => finish());
    await waitFor(() => expect(animations).toHaveLength(1));
    expect(screen.getByTestId("play-frame-img").getAttribute("src")).toContain("sw=on");
  });

  it("a change of an instance on an overlay draws the overlay again, not the screen under it", async () => {
    const user = userEvent.setup();
    const document = doc([
      link("open", "go", "fb", { action: "open_overlay", overlay: { modal: true, position: "center" } } as Partial<PrototypeLink>),
      { ...setState("von", "ret", "on"), target_frame_id: parseId("fb") },
    ]);
    // The lamp lies in the overlay.
    const nodes = document.manifest.pages[0]!.nodes;
    const at = (id: string) => nodes.find((entry) => entry.id.value === id)!;
    at("fa").children = at("fa").children.filter((child) => child.value !== "sw");
    at("fb").children.push(parseId("sw"));
    at("sw").parent_id = parseId("fb");
    await renderPlay(document);
    await press(user, "open");
    await screen.findByTestId("play-hotspot-von");
    const before = drawn.length;
    await press(user, "von");
    await waitFor(() => expect(lastState()).toBe("on"));
    await act(async () => {});
    expect(drawn.slice(before).map(([frameId]) => frameId)).toEqual(["fb"]);
  });

  it("Back during a dissolve drops it at once", async () => {
    const user = userEvent.setup();
    await renderPlay(doc([setState("von", "on", "on", { transition: DISSOLVE })]));
    await press(user, "von");
    await waitFor(() => expect(animations).toHaveLength(1));
    await user.click(screen.getByTestId("play-back"));
    expect(animations[0]!.cancelled).toBe(true);
    expect(ghosts()).toHaveLength(0);
    // Back to the rest values: already drawn, so the picture comes from the cache.
    await waitFor(() => expect(live()).toHaveTextContent("Zmieniono wariant: Lampka, state = off."));
  });

  it("with reduced motion the change is instant and ends in the same state", async () => {
    reducedMotion = true;
    const user = userEvent.setup();
    await renderPlay(doc([setState("von", "on", "on", { transition: DISSOLVE })]));
    await press(user, "von");
    await waitFor(() => expect(lastState()).toBe("on"));
    expect(animations).toHaveLength(0);
    expect(ghosts()).toHaveLength(0);
  });

  it("shows a stale variant change as inactive with its reason", async () => {
    await renderPlay(doc([setState("von", "on", "maybe")]));
    const hotspot = await screen.findByTestId("play-hotspot-von");
    expect(hotspot).toHaveAttribute("aria-disabled", "true");
    // The closed list says that there is a problem in it.
    expect(screen.getByTestId("play-list-toggle")).toHaveAccessibleName(/problemy: 1/);
    fireEvent.click(screen.getByTestId("play-list-toggle"));
    expect(screen.getByTestId("play-hotspot-item-von")).toBeDisabled();
    expect(screen.getByTestId("play-hotspot-item-von")).toHaveAccessibleDescription("Komponent nie ma takiej wartości wariantu.");
    expect(screen.getByTestId("play-diagnostics")).toHaveTextContent("Łącze z warstwy „Włącz”: komponent nie ma takiej wartości wariantu.");
  });
});
