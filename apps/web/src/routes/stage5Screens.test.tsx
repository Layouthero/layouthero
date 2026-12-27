// Stage 5, the screens beside the canvas: what a person came for is first, one thing is said once.
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { cleanup, fireEvent, render, screen, within } from "@testing-library/react";
import { DocumentStore, createOwnerActor, parseId, type Document } from "@layouthero/core";
import { LocalProjectContext, type LocalProject } from "../components/LocalProjectContext";
import { PagePicture } from "../components/PagePicture.tsx";
import { setLocale } from "../i18n/index.ts";
import { instantiateStarterKit } from "../kits/starterKits.ts";
import { Deliver } from "./Deliver";
import { ExportAreasCard } from "./ExportAreasCard";

beforeEach(() => setLocale("pl"));
afterEach(cleanup);

function projectOf(document: Document): LocalProject {
  return {
    opened: { projectId: "proj" },
    commands: new DocumentStore({ document, defaultActor: createOwnerActor("owner-1") }),
    session: { getNamedPoints: () => [], markDirty: () => undefined, save: async () => ({ ok: true }), listAssets: async () => ({ ok: true, value: { assets: [], rejected: [] } }) },
  } as unknown as LocalProject;
}

describe("Deliver, stage 5", () => {
  it("puts the packages first, the website with the only strong button, and the single files under a title", async () => {
    render(
      <LocalProjectContext.Provider value={projectOf(instantiateStarterKit("kit-saas", "s5"))}>
        <Deliver />
      </LocalProjectContext.Provider>,
    );
    const files = await screen.findByTestId("export-files");
    const roles = Array.from(files.querySelectorAll<HTMLElement>("[data-role]"));
    expect(roles.map((row) => row.dataset.role)).toEqual(["web", "react", "tailwind", "handoff", "project"]);
    expect(roles.map((row) => within(row).getByRole("button").classList.contains("lh-button--primary"))).toEqual([true, false, false, false, false]);
    // Each says what it is for; the pictures are on the same list.
    expect(within(files).getAllByRole("heading", { level: 3 }).map((heading) => heading.textContent)).toEqual(["Do pokazania w internecie", "Dla programisty", "Do dalszej pracy"]);
    expect(files.querySelector(".lh-export-advice")).toBeNull();
    fireEvent.click(within(files).getByRole("button", { name: "Wybierz ramki do obrazów PNG i PDF" }));
    expect(screen.getByRole("heading", { name: "Obrazy PNG i PDF" })).toHaveFocus();
    expect(files.querySelector("details")).not.toHaveAttribute("open");
    // The site is described in words a person knows; the name of the file is on its button.
    expect(roles[0]).toHaveTextContent("Strona WWW");
    expect(within(roles[0]!).getByRole("button", { hidden: true }).title).toMatch(/-web-bundle\.zip$/);
  });

  it("says next to the website how wide it always is, and asks for new files only when there are some", async () => {
    render(
      <LocalProjectContext.Provider value={projectOf(instantiateStarterKit("kit-saas", "s5"))}>
        <Deliver />
      </LocalProjectContext.Provider>,
    );
    await screen.findByTestId("export-files");
    const width = /\.lh-document \{ position: relative; width: (\d+)px/.exec(screen.getByTestId("code-viewer").textContent!)![1]!;
    expect(screen.getByTestId("web-fixed-width").textContent!.replace(/\s/g, "")).toContain(`${width}px`);
    expect(screen.getByTestId("deliver-generate-export")).toHaveTextContent("Odśwież pliki");
  });

  it("offers a page for different widths when a screen is drawn in more than one, and says how to get one when not", async () => {
    const document = instantiateStarterKit("kit-saas", "s5");
    const page = document.manifest.pages[0]!;
    const desk = page.nodes.find((node) => node.id.value === page.ordered_root_ids[0]!.value)!;
    const phone = { ...desk, id: parseId("phone-frame"), name: "Start / Telefon", children: [], geometry: { ...desk.geometry, x: desk.geometry.x + desk.geometry.width + 80, width: 390 } };
    page.nodes.push(phone);
    page.ordered_root_ids.push(phone.id);
    const open = () =>
      render(
        <LocalProjectContext.Provider value={projectOf(document)}>
          <Deliver />
        </LocalProjectContext.Provider>,
      );
    const first = open();
    expect((await screen.findByTestId("export-files")).querySelector("[data-role=web-fit]")).toBeNull();
    expect(screen.getByTestId("export-files")).toHaveTextContent("Nazwij ramki „Ekran / Telefon” i „Ekran / Komputer”");
    first.unmount();
    desk.name = "Start / Komputer";
    open();
    const row = (await screen.findByTestId("export-files")).querySelector<HTMLElement>("[data-role=web-fit]")!;
    expect(row).toHaveTextContent(`Start: 390, ${desk.geometry.width.toLocaleString("pl")} px`);
    expect(within(row).getByRole("button").title).toMatch(/-web-by-width\.zip$/);
    // The one that fits is first and recommended; the one that scrolls sideways stands under it with its warning.
    const web = screen.getByTestId("export-files").querySelector<HTMLElement>("[data-role=web]")!;
    expect(row.nextElementSibling).toBe(web);
    expect(within(row).getByRole("button")).toHaveClass("lh-button--primary");
    expect(row).toHaveTextContent("Polecana");
    expect(within(web).getByRole("button")).not.toHaveClass("lh-button--primary");
    expect(within(web).getByTestId("web-fixed-width")).toBeInTheDocument();
    fireEvent.click(screen.getByRole("button", { name: "Zobacz gotową stronę" }));
    expect(screen.getByRole("heading", { name: "Podgląd wyeksportowanej strony" })).toHaveFocus();
    expect(screen.getByTestId("export-preview")).toBeInTheDocument();
    expect(screen.getByRole("option", { name: "Start (na różne szerokości)" })).toBeInTheDocument();
  });

  it("says a note that is true for many layers once, with their names", async () => {
    render(
      <LocalProjectContext.Provider value={projectOf(instantiateStarterKit("kit-saas", "s5"))}>
        <Deliver />
      </LocalProjectContext.Provider>,
    );
    const notes = await screen.findAllByTestId("deliver-diagnostic");
    const texts = notes.map((note) => `${note.dataset.rule} ${note.querySelector(".lh-finding-message")!.textContent}`);
    expect(new Set(texts).size).toBe(texts.length);
    const order = notes.map((note) => ["error", "warning", "info"].indexOf(note.dataset.severity!));
    expect(order).toEqual([...order].sort());
  });

  it("makes an area of a frame with one press, and shows that it is on the list", () => {
    const project = projectOf(instantiateStarterKit("kit-saas", "s5"));
    render(<ExportAreasCard project={project} />);
    const page = project.commands.getDocument().manifest.pages[0]!;
    const frame = page.nodes.find((node) => node.id.value === page.ordered_root_ids[0]!.value)!;
    fireEvent.click(screen.getByRole("button", { name: `Dodaj ramkę ${frame.name}` }));
    const areas = project.commands.getDocument().manifest.pages[0]!.export_areas!;
    expect(areas).toHaveLength(1);
    expect(areas[0]).toMatchObject({ name: frame.name, rect: { x: frame.geometry.x, y: frame.geometry.y, width: frame.geometry.width, height: frame.geometry.height } });
    // The chosen frame can be pressed again: the second press takes it off the list.
    const chosen = screen.getByRole("button", { name: `Ramka ${frame.name} jest na liście. Zdejmij ją` });
    expect(chosen).toBeEnabled();
    fireEvent.click(chosen);
    expect(project.commands.getDocument().manifest.pages[0]!.export_areas ?? []).toHaveLength(0);
    for (let step = 0; step < 2; step += 1) expect(project.commands.undo({ expected_revision: project.commands.getRevision() }).ok).toBe(true);
    expect(project.commands.getDocument().manifest.pages[0]!.export_areas).toBeUndefined();
  });
});

describe("the picture of a page", () => {
  const picture = { key: "p:1", src: "data:image/png;base64,", width: 1000, height: 500, boxes: new Map([[parseId("a").value, { x: 100, y: 50, width: 200, height: 100 }], ["edge", { x: 990, y: 0, width: 100, height: 20 }]]), frames: [{ x: 0, y: 0, width: 500, height: 500 }] };

  it("marks a layer where the engine put it, with room around it, never outside the page", () => {
    render(<PagePicture picture={picture} failed={false} label="Strona 1" note="brak" marks={["a", "edge", "not-there"]} />);
    expect(screen.getByRole("img", { name: "Strona 1" })).toBeInTheDocument();
    expect(screen.getAllByTestId("page-frame-edge").map((edge) => [edge.style.left, edge.style.width, edge.style.height])).toEqual([["0%", "50%", "100%"]]);
    const [a, edge, ...rest] = screen.getAllByTestId("page-mark");
    expect(rest).toEqual([]);
    expect([a!.style.left, a!.style.top, a!.style.width, a!.style.height].map((value) => Math.round(parseFloat(value) * 10) / 10)).toEqual([9.4, 8.8, 21.2, 22.4]);
    expect(parseFloat(edge!.style.left) + parseFloat(edge!.style.width)).toBeCloseTo(100);
  });

  it("names the layers that are missing from it, at most four of them", () => {
    render(<PagePicture picture={{ ...picture, leftOut: ["A", "B", "C", "D", "E"] }} failed={false} label="Strona 1" note="brak" />);
    expect(screen.getByTestId("picture-left-out")).toHaveTextContent("Na tym obrazie brakuje warstw, których nie dało się narysować: A, B, C, D i 1 więcej.");
  });

  it("says so in words when the page cannot be drawn", () => {
    render(<PagePicture picture={null} failed label="Strona 1" note="Obrazu tej strony nie da się tu pokazać." />);
    expect(screen.getByText("Obrazu tej strony nie da się tu pokazać.")).toBeInTheDocument();
    expect(screen.queryByRole("img")).toBeNull();
  });
});
