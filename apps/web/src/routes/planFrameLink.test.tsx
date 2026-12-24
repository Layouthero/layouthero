// M6-02.01: the product map link follows a real frame through a rename, and after the frame is
// deleted offers a repair without guessing another frame.
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { fireEvent, screen } from "@testing-library/react";
import { createStarterBrief, parseId, type Operation } from "@layouthero/core";
import { createPlanTestKit, waitForStoredBrief, type PlanTestKit } from "../test/planProject";
import { createFrameCommand } from "../canvas/frameCommand.ts";

let kit: PlanTestKit;

describe("Plan product map and real frames", () => {
  beforeEach(() => {
    window.localStorage.clear();
    kit = createPlanTestKit("layouthero-plan-frames");
  });
  afterEach(async () => {
    await kit.dispose();
  });

  it("keeps the link after a rename and offers repair after deletion", async () => {
    const { project } = await kit.project("proj-map", { storedBrief: createStarterBrief("Demo", []) });
    const commands = project.commands;
    const pageId = commands.getSnapshot().manifest.pages[0]!.id.value;
    const addFrame = (name: string, x: number) => {
      const built = createFrameCommand({ document: commands.getSnapshot() as never, pageId, name, geometry: { x, y: 0, width: 100, height: 100 } });
      if (!built.ok) throw new Error(built.message);
      expect(commands.applyBatch(built.batch).ok).toBe(true);
      return built.nodeId;
    };
    const apply = (operation: Operation) =>
      expect(commands.applyBatch({ expected_revision: commands.getRevision(), operations: [operation] }).ok).toBe(true);
    addFrame("Other", 0);
    const home = addFrame("Home", 200);

    const view = await kit.render("proj-map");
    fireEvent.click(screen.getByTestId("plan-mode-edit"));
    fireEvent.change(screen.getByTestId("screen-frame-screen-1"), { target: { value: home } });
    expect(screen.getByTestId("open-frame-screen-1")).toHaveAttribute("href", `/p/proj-map/design/${pageId}?node=${home}`);
    await waitForStoredBrief(kit.repository, "proj-map", (brief) =>
      (brief as { screens: Array<{ frameId: string | null }> }).screens[0]!.frameId === home,
    );
    view.unmount();

    apply({ kind: "UpdateNode", id: parseId(home), patch: { name: "Start page" } });
    const renamed = await kit.render("proj-map");
    fireEvent.click(screen.getByTestId("plan-mode-edit"));
    expect(screen.getByTestId("open-frame-screen-1")).toHaveTextContent("Start page");
    expect(screen.getByTestId("screen-frame-screen-1")).toHaveValue(home);
    renamed.unmount();

    apply({ kind: "DeleteNode", id: parseId(home) });
    await kit.render("proj-map");
    fireEvent.click(screen.getByTestId("plan-mode-edit"));
    expect(screen.getByTestId("missing-frame-screen-1")).toHaveTextContent("Połączonej ramki nie ma już w projekcie.");
    expect(screen.getByTestId("recreate-frame-screen-1")).toBeInTheDocument();
    expect(screen.queryByTestId("open-frame-screen-1")).toBeNull();
    fireEvent.click(screen.getByTestId("recreate-frame-screen-1"));
    expect(screen.queryByTestId("missing-frame-screen-1")).toBeNull();
    const created = (screen.getByTestId("screen-frame-screen-1") as HTMLSelectElement).value;
    expect(commands.getSnapshot().manifest.pages[0]!.nodes.some((n) => n.id.value === created)).toBe(true);
    expect(screen.getByTestId("open-frame-screen-1")).toBeInTheDocument();
  });
});
