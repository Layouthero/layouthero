import { afterEach, expect, it } from "vitest";
import { cleanup, render, screen } from "@testing-library/react";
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
