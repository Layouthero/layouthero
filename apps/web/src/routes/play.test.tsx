import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { fireEvent, render, screen, waitFor, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { MemoryRouter, Route, Routes, useLocation } from "react-router-dom";
import { DocumentStore, createOwnerActor, parseId } from "@layouthero/core";
import { LocalProjectContext } from "../components/LocalProjectContext";
import { Play, type PlayRasterize } from "./Play";
import { playBrief, playDocument } from "../play/playFixture.test.util";
import { createPlanTestKit, type PlanTestKit } from "../test/planProject";

let kit: PlanTestKit;
const FRAMES = [
  { id: "fa", name: "Ramka A" },
  { id: "fb", name: "Ramka B" },
];

const rasterize: PlayRasterize = async (frameId) => ({
  ok: true,
  raster: { frameId, src: "data:image/png;base64,iVBORw0KGgo=", width: 200, height: 120, scale: 2 },
});

function Where() {
  const location = useLocation();
  return <p data-testid="where">{location.pathname}{location.search}</p>;
}

async function renderPlay(options: {
  search?: string;
  brief?: unknown;
  frames?: readonly { id: string; name: string }[];
  raster?: PlayRasterize;
  store?: DocumentStore;
}) {
  const entry = await kit.project("p1", { storedBrief: options.brief });
  const project = { ...entry.project, commands: options.store ?? { getDocument: () => playDocument(options.frames ?? FRAMES), getSnapshot: () => playDocument(options.frames ?? FRAMES) } as unknown as DocumentStore };
  return render(
    <LocalProjectContext.Provider value={project}>
      <MemoryRouter initialEntries={[{ pathname: "/p/p1/play", search: options.search ?? "", state: { returnTo: "/p/p1/design/overview?node=fa" } }]}>
        <Routes>
          <Route path="/p/:projectId/play" element={<><Play rasterize={options.raster ?? rasterize} /><Where /></>} />
          <Route path="*" element={<Where />} />
        </Routes>
      </MemoryRouter>
    </LocalProjectContext.Provider>,
  );
}

describe("Play route (prototype preview)", () => {
  beforeEach(() => {
    window.localStorage.clear();
    kit = createPlanTestKit("layouthero-play-route");
  });
  afterEach(async () => {
    await kit.dispose();
  });

  it("names the layers that are missing from the frame it shows", async () => {
    await renderPlay({ search: "?frame=fa", raster: async (frameId) => ({ ok: true, raster: { frameId, src: "data:image/png;base64,iVBORw0KGgo=", width: 200, height: 120, scale: 2, leftOut: ["Badge", "Logo"] } }) });
    expect(await screen.findByTestId("picture-left-out")).toHaveTextContent("Badge, Logo");
  });

  it("walks transitions, goes Back, restarts and ends with Escape to where it was opened", async () => {
    const user = userEvent.setup();
    await renderPlay({ search: "?frame=fa", brief: playBrief({ home: "fa", detail: "fb", ghost: "f-gone" }) });
    const name = await screen.findByTestId("play-frame-name");
    expect(name).toHaveTextContent("Ramka: Ramka A");
    expect(await screen.findByTestId("play-frame-img")).toHaveAttribute("data-frame-id", "fa");
    expect(screen.getByTestId("play-live")).toHaveTextContent("Ramka: Ramka A. Przejścia: 1.");
    expect(screen.getByTestId("play-back")).toBeDisabled();
    expect(screen.getByTestId("play-restart")).toBeDisabled();

    const open = screen.getByRole("button", { name: "Otwórz szczegóły → Szczegóły" });
    // Keyboard: it starts at the frame's name. Back and "Restart" are disabled, so Tab goes through the
    // size, the list switch, the help and "End preview", the choice of the start frame, then to the first transition.
    expect(document.activeElement).toBe(name);
    for (const control of ["play-size", "play-list-toggle", "play-help", "play-end", "play-start-keep", "play-start-choose"]) {
      await user.tab();
      expect(document.activeElement).toBe(screen.getByTestId(control));
    }
    await user.tab();
    expect(document.activeElement).toBe(open);
    await user.keyboard("{Enter}");
    await waitFor(() => expect(screen.getByTestId("play-frame-name")).toHaveTextContent("Ramka: Ramka B"));
    expect(document.activeElement).toBe(screen.getByTestId("play-frame-name"));
    expect(screen.getByTestId("play-live")).toHaveTextContent("Ramka: Ramka B. Przejścia: 1.");
    await waitFor(() => expect(screen.getByTestId("play-frame-img")).toHaveAttribute("data-frame-id", "fb"));

    // Cycle: B leads back to A through its own transition, and Back retraces the walk.
    await user.click(screen.getByRole("button", { name: "Wróć do listy → Lista" }));
    await waitFor(() => expect(screen.getByTestId("play-frame-name")).toHaveTextContent("Ramka A"));
    await user.click(screen.getByTestId("play-back"));
    await waitFor(() => expect(screen.getByTestId("play-frame-name")).toHaveTextContent("Ramka B"));
    await user.click(screen.getByTestId("play-restart"));
    await waitFor(() => expect(screen.getByTestId("play-frame-name")).toHaveTextContent("Ramka A"));
    expect(screen.getByTestId("play-back")).toBeDisabled();

    fireEvent.keyDown(window, { key: "Escape" });
    await waitFor(() => expect(screen.getByTestId("where")).toHaveTextContent("/p/p1/design/overview?node=fa"));
  });

  it("on a phone the bar is one row: back, restart, the name, more, close; the rest opens from 'more' and Escape closes that first", async () => {
    vi.stubGlobal("matchMedia", (query: string) => ({ matches: query.includes("max-width"), addEventListener: () => undefined, removeEventListener: () => undefined }));
    try {
      const user = userEvent.setup();
      await renderPlay({ search: "?frame=fa", brief: playBrief({ home: "fa", detail: "fb", ghost: "f-gone" }) });
      const name = await screen.findByTestId("play-frame-name");
      const bar = name.closest("header")!;
      expect(within(bar).getAllByRole("button").map((button) => button.textContent)).toEqual(["Wstecz", "Od początku", "Więcej opcji podglądu", "Zakończ podgląd"]);
      const more = screen.getByTestId("play-more");
      expect(more).toHaveAttribute("aria-expanded", "false");
      await user.click(more);
      expect(more).toHaveAttribute("aria-expanded", "true");
      await user.selectOptions(screen.getByTestId("play-size"), "actual");
      expect(screen.getByTestId("play-size")).toHaveValue("actual");

      // Escape closes the panel, not the preview, and gives the keyboard back.
      await user.keyboard("{Escape}");
      expect(screen.queryByTestId("play-more-panel")).toBeNull();
      expect(document.activeElement).toBe(more);
      expect(screen.getByTestId("where")).toHaveTextContent("/p/p1/play");

      await user.click(more);
      const open = screen.queryByRole("complementary", { name: "Lista linków" }) !== null;
      await user.click(screen.getByTestId("play-list-toggle"));
      expect(screen.queryByTestId("play-more-panel")).toBeNull();
      expect(screen.queryByRole("complementary", { name: "Lista linków" }) !== null).toBe(!open);

      await user.click(more);
      await user.click(screen.getByTestId("play-stage"));
      expect(screen.queryByTestId("play-more-panel")).toBeNull();
      await user.keyboard("{Escape}");
      await waitFor(() => expect(screen.getByTestId("where")).toHaveTextContent("/p/p1/design/overview?node=fa"));
    } finally {
      vi.unstubAllGlobals();
    }
  });

  it("shows blocked transitions disabled with the reason and states what is not supported", async () => {
    await renderPlay({ search: "?frame=fa", brief: playBrief({ home: "fa", detail: "fb", ghost: "f-gone" }) });
    await screen.findByTestId("play-frame-name");
    const ghost = screen.getByTestId("play-transition-act-ghost");
    expect(ghost).toBeDisabled();
    expect(ghost).toHaveAccessibleName("Idź do usuniętego → Usunięty");
    expect(ghost).toHaveAccessibleDescription(/MISSING_FRAME/);
    expect(screen.getByTestId("play-reason-act-ghost")).toHaveAttribute("data-code", "MISSING_FRAME");
    expect(screen.getByTestId("play-transition-act-none")).toBeDisabled();
    expect(screen.getByTestId("play-reason-act-none")).toHaveAttribute("data-code", "NO_FRAME");
    const dangling = screen.getByTestId("play-transition-act-dangling");
    expect(dangling).toBeDisabled();
    expect(screen.getByTestId("play-reason-act-dangling")).toHaveTextContent("DANGLING_TRANSITION");
    // Clicking a disabled one changes nothing.
    fireEvent.click(ghost);
    expect(screen.getByTestId("play-frame-name")).toHaveTextContent("Ramka A");
    // What the preview does not do is said once, behind its button; Escape closes that first.
    expect(screen.queryByTestId("play-limits")).toBeNull();
    fireEvent.click(screen.getByRole("button", { name: "Co pokazuje podgląd" }));
    expect(screen.getByTestId("play-limits")).toHaveTextContent(/Z animacji pokazuje tylko przenikanie\./);
    fireEvent.keyDown(window, { key: "Escape" });
    expect(screen.queryByTestId("play-limits")).toBeNull();
    expect(screen.getByTestId("play-frame-name")).toBeInTheDocument();
  });

  it("the choice offers the linked frames, and a click opens that frame", async () => {
    await renderPlay({ search: "?choose", brief: playBrief({ home: "fa", detail: "fb", ghost: "f-gone" }) });
    const chooser = await screen.findByTestId("play-chooser");
    const links = within(chooser).getAllByRole("link");
    expect(links.map((link) => link.textContent)).toEqual([" Lista Ramka: Ramka A", " Szczegóły Ramka: Ramka B"]);
    await userEvent.click(links[1]!);
    await waitFor(() => expect(screen.getByTestId("play-frame-name")).toHaveTextContent("Ramka B"));
    expect(screen.getByTestId("where")).toHaveTextContent("?frame=fb");
  });

  it("with no screen linked to a frame offers the frames of the project", async () => {
    await renderPlay({ search: "?choose", brief: playBrief({ home: null, detail: null, ghost: null }) });
    const links = within(await screen.findByTestId("play-chooser")).getAllByRole("link");
    expect(links.map((link) => link.textContent)).toEqual([" Ramka A", " Ramka B"]);
    expect(screen.queryByTestId("play-empty")).not.toBeInTheDocument();
  });

  it("shows a picture of every frame to start from, and says in one line why there is a choice", async () => {
    const drawn: string[] = [];
    await renderPlay({
      search: "?choose",
      brief: playBrief({ home: null, detail: null, ghost: null }),
      raster: async (frameId, variants) => {
        drawn.push(frameId);
        return frameId === "fb" ? { ok: false, error: "FRAME_NO_SIZE" } : rasterize(frameId, variants);
      },
    });
    const chooser = await screen.findByTestId("play-chooser");
    await waitFor(() => expect(within(chooser).getByTestId("play-choose-fa").querySelector("img")).toHaveAttribute("src", "data:image/png;base64,iVBORw0KGgo="));
    // A frame that cannot be drawn says so and can still be chosen.
    expect(await within(chooser).findByText("Nie udało się narysować tej ramki")).toBeInTheDocument();
    expect(drawn).toEqual(["fa", "fb"]);
    expect(within(chooser).getByRole("link", { name: "Ramka A" })).toBeInTheDocument();
    expect(screen.getByTestId("play-chooser-note")).toHaveTextContent("Projekt nie ma ramki startowej.");
    expect(screen.queryByTestId("play-diagnostics")).not.toBeInTheDocument();
  });

  it("without a start frame begins at the first one, and one press keeps it: stored, saved, undone in one step", async () => {
    const store = new DocumentStore({ document: playDocument(FRAMES), defaultActor: createOwnerActor("owner-1") });
    const start = () => store.getDocument().manifest.pages[0]!.prototype?.start_frame_id?.value;
    await renderPlay({ store });
    expect(await screen.findByTestId("play-frame-name")).toHaveTextContent("Ramka: Ramka A");
    expect(screen.queryByTestId("play-chooser")).toBeNull();
    expect(screen.queryByTestId("play-diagnostics")).toBeNull();
    const line = screen.getByTestId("play-start");
    expect(line).toHaveTextContent("Projekt nie ma ramki startowej, więc podgląd zaczyna od „Ramka A”.");
    expect(start()).toBeUndefined();

    // Another one: chosen by its picture, then kept.
    await userEvent.click(within(line).getByRole("link", { name: "Wybierz inną" }));
    await userEvent.click(within(await screen.findByTestId("play-chooser")).getByRole("link", { name: "Ramka B" }));
    await waitFor(() => expect(screen.getByTestId("play-frame-name")).toHaveTextContent("Ramka: Ramka B"));
    await userEvent.click(screen.getByRole("button", { name: "Zawsze zaczynaj od tej" }));
    expect(start()).toBe("fb");
    expect(screen.queryByTestId("play-start")).toBeNull();
    expect(screen.getByTestId("play-live")).toHaveTextContent("Podgląd zaczyna się teraz zawsze od „Ramka B”.");
    expect(screen.getByTestId("play-frame-name")).toHaveFocus();
    expect(store.undo({ expected_revision: store.getRevision() }).ok).toBe(true);
    expect(start()).toBeUndefined();
  });

  // A file written before removing a layer took its links with it.
  it("names no id for a link whose layer or instance is gone, and lets the person remove it", async () => {
    const document = playDocument(FRAMES);
    const page = document.manifest.pages[0]!;
    const layer = (id: string, parent: string, kind: string) => ({
      ...structuredClone(page.nodes[0]!), id: parseId(id), kind, name: kind === "rect" ? "" : id, parent_id: parseId(parent), children: [],
    }) as (typeof page.nodes)[number];
    page.nodes.push(layer("zz-button", "fa", "rect"));
    page.nodes[0]!.children.push(parseId("zz-button"));
    page.prototype = {
      start_frame_id: parseId("fa"),
      links: [
        { id: parseId("l-source"), source_node_id: parseId("zz-gone-layer"), trigger: "click", target_frame_id: parseId("fb") },
        { id: parseId("l-switch"), source_node_id: parseId("zz-button"), trigger: "click", target_frame_id: parseId("fa"), action: "set_variant", variant_change: { instance_node_id: parseId("zz-gone-instance"), values: { tone: "b" } } },
        { id: parseId("l-target"), source_node_id: parseId("zz-button"), trigger: "hover", target_frame_id: parseId("zz-gone-frame") },
      ],
    };
    const store = new DocumentStore({ document, defaultActor: createOwnerActor("owner-1") });
    await renderPlay({ store, search: "?frame=fa" });
    await userEvent.click(await screen.findByTestId("play-list-toggle"));
    const problems = await screen.findByTestId("play-diagnostics");
    expect(window.document.body.textContent).not.toContain("zz-gone");
    expect(window.document.body.textContent).toContain("usunięta warstwa");
    expect(window.document.body.textContent).toContain("warstwa bez nazwy");
    const links = () => store.getDocument().manifest.pages[0]!.prototype?.links.map((link) => link.id.value);
    for (const id of ["l-source", "l-switch", "l-target"]) await userEvent.click(within(problems).getByTestId(`play-diag-remove-${id}`));
    expect(links()).toEqual([]);
    expect(screen.queryByTestId("play-diagnostics")).not.toBeInTheDocument();
    expect(store.undo({ expected_revision: store.getRevision() }).ok).toBe(true);
    expect(links()).toEqual(["l-target"]);
  });

  it("starts at once when the project has exactly one frame", async () => {
    await renderPlay({ frames: [FRAMES[0]!] });
    expect(await screen.findByTestId("play-frame-name")).toHaveTextContent("Ramka: Ramka A");
    expect(screen.queryByTestId("play-chooser")).not.toBeInTheDocument();
    expect(screen.queryByTestId("play-diagnostics")).not.toBeInTheDocument();
    expect(screen.getByTestId("where")).toHaveTextContent("/p/p1/play");
  });

  it("a frame parameter that does not exist says so and still lets the user choose", async () => {
    await renderPlay({ search: "?frame=zniknela", brief: playBrief({ home: "fa", detail: "fb", ghost: null }) });
    expect(await screen.findByTestId("play-frame-missing")).toHaveTextContent("zniknela");
    expect(screen.getByTestId("play-chooser")).toBeInTheDocument();
  });

  it("a frame that no screen links to plays without transitions and says why", async () => {
    await renderPlay({ search: "?frame=fb", brief: playBrief({ home: "fa", detail: null, ghost: null }) });
    await screen.findByTestId("play-frame-name");
    // Nothing leads on, so the frame has the whole window until the list is asked for.
    expect(screen.queryByTestId("play-no-screen")).toBeNull();
    fireEvent.click(screen.getByTestId("play-list-toggle"));
    expect(screen.getByTestId("play-no-screen")).toBeInTheDocument();
  });

  it("reports a renderer failure instead of showing a stale or empty frame", async () => {
    await renderPlay({
      search: "?frame=fa",
      brief: playBrief({ home: "fa", detail: "fb", ghost: null }),
      raster: async () => ({ ok: false, error: "FRAME_NO_SIZE" }),
    });
    expect(await screen.findByTestId("play-render-error")).toHaveTextContent("ramka nie ma wymiarów");
    expect(screen.queryByTestId("play-frame-img")).not.toBeInTheDocument();
  });

  it("Plan offers the preview next to its flows and opens it for this project", async () => {
    await kit.render("p1", { storedBrief: playBrief({ home: "fa", detail: "fb", ghost: null }) });
    const entry = screen.getByTestId("plan-open-prototype");
    expect(entry).toHaveAccessibleName("Podgląd prototypu");
    expect(entry).toHaveAttribute("href", "/p/p1/play");
  });
});
