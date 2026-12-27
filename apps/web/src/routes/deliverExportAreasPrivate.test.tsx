import * as React from "react";
import { describe, expect, it, vi } from "vitest";
import { fireEvent, render, screen, waitFor } from "@testing-library/react";
import {
  DocumentStore,
  FORMAT_VERSION,
  createOwnerActor,
  parseId,
  type Document,
  type Node,
} from "@layouthero/core";
import type { RustRenderer } from "@layouthero/renderer";
import type { LocalProject } from "../components/LocalProjectContext";
import { ExportAreasCard } from "./ExportAreasCard";

function makeRect(semanticRole: Node["semantic_role"]): Node {
  return {
    id: parseId("inside"),
    kind: "rect",
    name: "Inside",
    parent_id: null,
    children: [],
    visible: true,
    locked: false,
    geometry: { x: 20, y: 10, width: 120, height: 80, rotation: 0 },
    layout: { kind: "none" },
    size_mode: ["fixed", "fixed"],
    min: [0, 0],
    max: [10000, 10000],
    paint: { kind: "solid", r: 220, g: 40, b: 40, a: 255 },
    asset_ref: null,
    component_ref: null,
    overrides: {},
    semantic_role: semanticRole,
  };
}

function makeDoc(): Document {
  const rect = makeRect("private");
  return {
    manifest: {
      format_version: FORMAT_VERSION,
      document_id: parseId("doc-private-areas"),
      project_id: parseId("proj-private-areas"),
      title: "Private areas",
      created_at: "2026-12-19T12:00:00.000Z",
      updated_at: "2026-12-19T12:00:00.000Z",
      pages: [
        {
          id: parseId("page-1"),
          name: "Page 1",
          nodes: [rect],
          ordered_root_ids: [rect.id],
        },
      ],
      active_branch: null,
      revision: 1,
    },
    tokens: [],
    components: [],
  };
}

function makeProject(listAssets: () => Promise<unknown> = async () => ({ ok: true, value: { assets: [], rejected: [] } })): LocalProject {
  const commands = new DocumentStore({ document: structuredClone(makeDoc()), defaultActor: createOwnerActor("owner-1") });
  const session = {
    getNamedPoints: () => [],
    markDirty: vi.fn(),
    save: async () => ({ ok: true }),
    listAssets,
  } as unknown as LocalProject["session"];
  return {
    opened: { projectId: "proj-private-areas" } as LocalProject["opened"],
    commands,
    session,
  };
}

function mockRenderer(): { renderer: RustRenderer; seen: Document[] } {
  const seen: Document[] = [];
  const renderer: RustRenderer = {
    project: () => { throw new Error("unused"); },
    projectWire: () => { throw new Error("unused"); },
    projectShapes: (doc, width, height) => {
      seen.push(doc);
      const tag = new Uint8Array([137, 80, 78, 71, 13, 10, 26, 10, seen.length, 1, 2]);
      return {
        revision: doc.manifest.revision,
        width,
        height,
        layoutContentHash: `mock-${width}x${height}`,
        nodes: [],
        diagnostics: [],
        png: tag,
        rgba: new Uint8Array(width * height * 4),
      };
    },
    projectShapesWire: () => { throw new Error("unused"); },
    hitTest: () => null,
    dispose: vi.fn(),
  };
  return { renderer, seen };
}

function addArea(name: string, x: string, y: string, width: string, height: string) {
  fireEvent.change(screen.getByLabelText("Nazwa obszaru"), { target: { value: name } });
  fireEvent.change(screen.getByLabelText("X"), { target: { value: x } });
  fireEvent.change(screen.getByLabelText("Y"), { target: { value: y } });
  fireEvent.change(screen.getByLabelText("Szerokość"), { target: { value: width } });
  fireEvent.change(screen.getByLabelText("Wysokość"), { target: { value: height } });
  fireEvent.click(screen.getByRole("button", { name: "Dodaj obszar" }));
}

describe("ExportAreasCard private-layers choice", () => {
  it("leaves private layers out by default", async () => {
    const { renderer, seen } = mockRenderer();
    render(<ExportAreasCard project={makeProject()} loadRenderer={async () => renderer} />);
    addArea("Hero", "20", "10", "120", "80");
    fireEvent.click(screen.getByTestId("export-area-take"));
    await waitFor(() => expect(screen.getByTestId("export-area-result")).toBeTruthy());
    const drawn = seen.map((doc) => doc.manifest.pages[0]!.nodes.map((node) => node.semantic_role));
    expect(drawn.every((roles) => !roles.includes("private"))).toBe(true);
  });

  it("does not start a run when the choice changed while assets were being read", async () => {
    let releaseAssets: ((value: unknown) => void) | undefined;
    const listAssets = vi.fn(() =>
      new Promise<unknown>((resolve) => { releaseAssets = resolve; }),
    );
    const { renderer } = mockRenderer();
    const project = makeProject(listAssets);
    const view = render(<ExportAreasCard project={project} loadRenderer={async () => renderer} includePrivate />);
    addArea("Hero", "20", "10", "120", "80");
    fireEvent.click(screen.getByTestId("export-area-take"));
    await waitFor(() => expect(listAssets).toHaveBeenCalled());
    // The choice flips before the asset read returns: the run must not start at all.
    view.rerender(<ExportAreasCard project={project} loadRenderer={async () => renderer} includePrivate={false} />);
    releaseAssets!({ ok: true, value: { assets: [], rejected: [] } });
    await new Promise((resolve) => setTimeout(resolve, 50));
    expect(screen.queryByTestId("export-area-result")).not.toBeInTheDocument();
    expect(screen.queryByTestId("export-area-status")).not.toBeInTheDocument();
  });
});
