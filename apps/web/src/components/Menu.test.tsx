// @vitest-environment jsdom
import { cleanup, render, screen } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { afterEach, describe, expect, it } from "vitest";
import { ContextMenu, Menu, type MenuItem } from "./Menu.tsx";

afterEach(cleanup);

const items: MenuItem[] = ["Copy", "Paste", "Delete"].map((label) => ({ id: label, label, onSelect: () => undefined }));

function Opened() {
  return <ContextMenu label="Layer" items={items} anchor={{ x: 0, y: 0 }} onClose={() => closed.push("closed")} />;
}
const closed: string[] = [];

describe("a press beside the items of a menu", () => {
  it("leaves the keys of the menu working, and Escape gives the focus back to its button", async () => {
    const user = userEvent.setup();
    render(<Menu label="Shapes" items={items} />);
    await user.click(screen.getByRole("button", { name: "Shapes" }));
    await user.click(screen.getByRole("menu"));
    expect(screen.getByRole("menu").contains(document.activeElement)).toBe(true);
    await user.keyboard("{ArrowDown}");
    expect(document.activeElement?.textContent).toBe("Copy");
    await user.click(screen.getByRole("menu"));
    await user.keyboard("{ArrowUp}");
    expect(document.activeElement?.textContent).toBe("Delete");
    await user.click(screen.getByRole("menu"));
    await user.keyboard("{Escape}");
    expect(screen.queryByRole("menu")).toBeNull();
    expect(document.activeElement).toBe(screen.getByRole("button", { name: "Shapes" }));
  });

  it("does the same for a menu opened at a point", async () => {
    const user = userEvent.setup();
    render(<Opened />);
    await user.click(screen.getByRole("menu"));
    await user.keyboard("{Escape}");
    expect(closed).toEqual(["closed"]);
  });
});
