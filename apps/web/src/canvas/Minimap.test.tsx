import { afterEach, expect, it } from "vitest";
import { cleanup, fireEvent, render, screen } from "@testing-library/react";
import { documentOf, layer } from "../test/realDoc.ts";
import { Minimap } from "./Minimap.tsx";

afterEach(cleanup);

it("the overview stands above the floating tools where the canvas is too narrow for both", () => {
  const page = documentOf("Map", [[layer("frame", "Desktop", [0, 0, 1440, 960])]]).manifest.pages[0]!;
  const shown = (width: number) => <Minimap page={page} sceneNodes={null} camera={{ x: 300, y: 200, zoom: 2 }} viewSize={{ width, height: 600 }} onCameraChange={() => {}} />;
  const { rerender } = render(shown(512));
  expect(screen.getByRole("application").hasAttribute("data-above-tools")).toBe(true);
  rerender(shown(900));
  expect(screen.getByRole("application").hasAttribute("data-above-tools")).toBe(false);
});

it("a hidden frame has no mark, and Page Down goes past it", () => {
  const page = documentOf("Map", [["One", "Two", "Three"].map((name, at) => layer("frame", name, [at * 2000, 0, 1440, 960]))]).manifest.pages[0]!;
  const hidden = { ...page, nodes: page.nodes.map((node) => (node.name === "Two" ? { ...node, visible: false } : node)) };
  const went: number[] = [];
  render(<Minimap page={hidden} sceneNodes={null} camera={{ x: 300, y: 200, zoom: 2 }} viewSize={{ width: 900, height: 600 }} onCameraChange={(camera) => went.push(Math.round(camera.x + 900 / 2 / camera.zoom))} />);
  const map = screen.getByRole("application");
  for (let press = 0; press < 3; press += 1) fireEvent.keyDown(map, { key: "PageDown" });
  // The middles of One, Three and One again.
  expect(went).toEqual([720, 4720, 720]);
});
