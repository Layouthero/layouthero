// What the file's name, its state and the question look like and say.
import { readFileSync } from "node:fs";
import { resolve } from "node:path";
import { render, screen, within } from "@testing-library/react";
import * as React from "react";
import { beforeEach, describe, expect, it } from "vitest";
import { DiskFileStatus } from "./DiskFileStatus.tsx";
import { DiskConflictDialog } from "./DiskConflictDialog.tsx";
import { Menu } from "./Menu.tsx";
import { resetLocaleCacheForTests } from "../i18n/index.ts";

beforeEach(() => {
  localStorage.setItem("layouthero:locale-v1", "en");
  resetLocaleCacheForTests();
});

const nothing = () => {};

describe("the file in the top bar", () => {
  it.each(["saved", "notWritten", "notConnected"] as const)("shows the name once (%s)", (kind) => {
    const { container } = render(<DiskFileStatus state={{ kind, fileName: "landing.lhproj" }} onAllow={nothing} />);
    expect(container.textContent!.split("landing.lhproj")).toHaveLength(2);
  });
});

describe("the changed-on-disk question", () => {
  const dialog = () => {
    render(<DiskConflictDialog fileName="landing.lhproj" onKeepMine={nothing} onSaveAs={nothing} onOpenDisk={nothing} onCancel={nothing} />);
    return screen.getByRole("dialog");
  };

  it("says its title once, and what each button loses", () => {
    const shown = dialog();
    expect(shown.textContent!.split("was changed outside LayoutHero")).toHaveLength(2);
    expect(within(shown).getByRole("button", { name: "Keep mine" })).toHaveAccessibleDescription(/disk version is lost/);
    expect(within(shown).getByRole("button", { name: "Open the disk version" })).toHaveAccessibleDescription(/named point/);
    expect(within(shown).getByRole("button", { name: "Save as…" })).toHaveAccessibleDescription("Writes a new file and leaves the changed one as it is. Nothing is lost.");
    expect(shown.textContent).not.toContain("Downloads a copy");
  });
});

describe("a hint in a menu", () => {
  it("stands apart from the name of the command", () => {
    render(<Menu label="More" items={[{ id: "save-as", label: "Save as…", hint: "Downloads a copy", onSelect: nothing }]} />);
    screen.getByRole("button", { name: "More" }).click();
    return screen.findByRole("menuitem").then((item) => {
      expect(item.querySelector(".lh-menu-hint")).toHaveTextContent("Downloads a copy");
      expect(item.textContent).not.toContain("—");
    });
  });
});

describe("class names of the disk file", () => {
  it.each(["lh-disk-file-status", "lh-disk-file-name", "lh-disk-conflict", "lh-menu-hint"])("%s has a style", (name) => {
    expect(readFileSync(resolve(__dirname, "../index.css"), "utf8")).toMatch(new RegExp(`\\.${name}(?![\\w-])`));
  });
});
