import { render } from "@testing-library/react";
import { describe, expect, it } from "vitest";
import { CommandIcon } from "./commandIcons.tsx";

describe("the file commands in the menus", () => {
  it.each(["open-file", "save-as"])("%s has a sign, so its name stands in the line of the others", (id) => {
    expect(render(<CommandIcon id={id} />).container.querySelector("svg")).not.toBeNull();
  });
});
