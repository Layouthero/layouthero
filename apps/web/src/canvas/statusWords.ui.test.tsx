// 0.3.6: no status message from the instance inspector shows an id or a dotted key.
import * as React from "react";
import { describe, expect, it } from "vitest";
import { fireEvent, render, screen, within } from "@testing-library/react";
import { parseId, type Component, type Document } from "@layouthero/core";
import { ComponentInstanceInspector } from "./ComponentInstanceInspector.tsx";
import { StoreHarness, createApi, makeNode } from "./dsUi.fixture.tsx";

function card(): Component {
  return {
    id: parseId("tpl-1234abcd-card"),
    name: "Card",
    root_node_id: parseId("tpl-1234abcd-root"),
    nodes: [
      makeNode("tpl-1234abcd-root", "frame", null, { name: "Card root", children: [parseId("tpl-1234abcd-box")] }),
      makeNode("tpl-1234abcd-box", "rect", "tpl-1234abcd-root", { name: "Box" }),
    ],
    overrides_whitelist: ["tpl-1234abcd-box.paint"],
  };
}

function document(): Document {
  const instance = makeNode("use", "instance", null, {
    component_ref: parseId("tpl-1234abcd-card"),
    overrides: { "tpl-1234abcd-box.paint": { kind: "solid", r: 10, g: 160, b: 64, a: 255 } },
  });
  return {
    manifest: {
      format_version: 1, document_id: parseId("doc"), project_id: parseId("proj"), title: "T",
      created_at: "0", updated_at: "0", active_branch: null, revision: 1,
      pages: [{ id: parseId("page-1"), name: "Page", ordered_root_ids: [parseId("use")], nodes: [instance] }],
    },
    tokens: [], components: [card()],
  };
}

describe("instance inspector status messages", () => {
  it("walks set and reset without showing an id or a dotted key", () => {
    const api = createApi(document());
    render(
      <StoreHarness api={api}>
        {(p) => (
          <ComponentInstanceInspector
            document={p.document}
            pageId="page-1"
            node={p.document.manifest.pages[0]!.nodes.find((n) => n.id.value === "use")!}
            disabled={false}
            onCommand={p.onCommand}
            onPreview={p.onPreview}
            onError={p.onError}
            onInfo={p.onInfo}
          />
        )}
      </StoreHarness>,
    );
    const tree = screen.getByTestId("instance-look-tree");
    fireEvent.click(within(tree).getByRole("treeitem", { name: /^Box/ }));
    const plain = [...screen.getByTestId("instance-look-surface").querySelectorAll(".lh-colour-code")].at(-1) as HTMLInputElement;
    fireEvent.change(plain, { target: { value: "#2080D8" } });
    fireEvent.blur(plain);
    screen.getByRole("button", { name: "Resetuj" }).click();
    expect(api.infos.length).toBeGreaterThanOrEqual(2);
    for (const message of [...api.infos, ...api.errors]) {
      expect(message, message).not.toContain("tpl-");
      expect(message, message).not.toMatch(/tpl-[a-z0-9-]+\.[a-z_]+/);
      expect(message, message).not.toMatch(/[a-z0-9-]+\.[a-z_]+\.[a-z_]+/);
    }
    expect(api.infos.some((message) => message.includes("Zmienione na tej instancji"))).toBe(true);
    expect(api.infos.some((message) => message.includes("Zresetowano na tej instancji"))).toBe(true);
  });
});
