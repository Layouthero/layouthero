// 0.3.6: after a push the person gets the notice, and it counts only the values really pushed.
import * as React from "react";
import { describe, expect, it } from "vitest";
import { fireEvent, render, screen } from "@testing-library/react";
import { parseId, type Component, type Document } from "@layouthero/core";
import { ComponentInstanceInspector } from "./ComponentInstanceInspector.tsx";
import { StoreHarness, createApi, makeNode } from "./dsUi.fixture.tsx";

function card(): Component {
  return {
    id: parseId("card"),
    name: "Card",
    root_node_id: parseId("card-root"),
    nodes: [
      makeNode("card-root", "frame", null, { children: [parseId("box")] }),
      makeNode("box", "rect", "card-root"),
    ],
    overrides_whitelist: ["box.paint"],
  };
}

function document(): Document {
  const instance = makeNode("use", "instance", null, {
    component_ref: parseId("card"),
    overrides: {
      "box.paint": { kind: "solid", r: 10, g: 160, b: 64, a: 255 },
      "ghost.paint": { kind: "solid", r: 200, g: 30, b: 30, a: 255 },
    },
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

describe("push notice", () => {
  it("counts only the values really pushed, not the ones that stay", () => {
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
    fireEvent.click(screen.getByTestId("inst-push-open"));
    fireEvent.click(screen.getByTestId("inst-push-confirm"));
    expect(api.infos).toContain("Przekazano 1 wartość do Card.");
    const instance = api.store.getDocument().manifest.pages[0]!.nodes[0]!;
    expect(Object.keys(instance.overrides)).toEqual(["ghost.paint"]);
  });
});
