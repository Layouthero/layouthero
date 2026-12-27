// 0.3.6: the follow must never stop in silence. The scratch document cuts the real one; a cut that
// leaves a dangling reference must still follow, by pruning what names a layer that is gone, by
// following references to the end, or by playing the batch on the whole document.
import { describe, expect, it } from "vitest";
import {
  DocumentStore,
  componentLayersFromSource,
  createLibraryRelease,
  parseId,
  withFollowingComponents,
  type Component,
  type Document,
  type Node,
  type Operation,
} from "./index";

const node = (id: string, kind: Node["kind"], parent: string | null, children: string[] = [], extra: Partial<Node> = {}): Node => ({
  id: parseId(id), kind, name: id, parent_id: parent ? parseId(parent) : null, children: children.map((c) => parseId(c)),
  visible: true, locked: false, geometry: { x: 0, y: 0, width: 40, height: 40, rotation: 0 },
  layout: { kind: "none" }, size_mode: ["fixed", "fixed"], min: [0, 0], max: [1000, 1000],
  paint: { kind: "solid", r: 20, g: 40, b: 200, a: 255 }, asset_ref: null, component_ref: null,
  overrides: {}, semantic_role: null,
  ...extra,
});

/** A component and its source on the page, in step. */
function card() {
  const component: Component = {
    id: parseId("card"), name: "card", root_node_id: parseId("tpl-card-root"),
    nodes: [node("tpl-card-root", "frame", null, ["tpl-card-box"]), node("tpl-card-box", "rect", "tpl-card-root")],
    overrides_whitelist: [],
  };
  const sourceNodes = [
    node("src-tpl-card-root", "frame", null, ["src-tpl-card-box"], { name: "tpl-card-root" }),
    node("src-tpl-card-box", "rect", "src-tpl-card-root", [], { name: "tpl-card-box" }),
  ];
  return { component, sourceNodes };
}

function makeDocument(extra: Partial<Document> & { pageExtra?: Partial<Document["manifest"]["pages"][number]> } = {}): Document {
  const { component, sourceNodes } = card();
  const page: Document["manifest"]["pages"][number] = {
    id: parseId("page"), name: "Page",
    ordered_root_ids: [parseId("src-tpl-card-root")],
    nodes: sourceNodes,
    ...(extra.pageExtra ?? {}),
  };
  return {
    manifest: {
      format_version: 1, document_id: parseId("doc"), project_id: parseId("proj"), title: "T",
      created_at: "0", updated_at: "0", active_branch: null, revision: 1, pages: [page],
    },
    tokens: [], components: [component],
    ...extra,
  };
}

const recolour = (id: string): Operation => ({
  kind: "UpdateNode", id: parseId(id),
  patch: { paint: { kind: "solid", r: 10, g: 160, b: 64, a: 255 } },
});

const expectFollowed = (document: Document) => {
  const { batch, waiting } = withFollowingComponents(document, [recolour("src-tpl-card-box")]);
  console.log("WAITING", JSON.stringify(waiting));
  expect(waiting).toEqual([]);
  expect(batch).toHaveLength(2);
  expect((batch[1] as Extract<Operation, { kind: "UpdateComponent" }>).id.value).toBe("card");
};

describe("the follow with a cut document", () => {
  it("follows with a prototype link between two other frames", () => {
    const document = makeDocument({
      pageExtra: {
        prototype: {
          links: [{ id: parseId("link-1"), source_node_id: parseId("f1"), trigger: "click", target_frame_id: parseId("f2") }],
        },
      },
    });
    // The two frames the link names stand beside the source, not inside it.
    document.manifest.pages[0]!.nodes.push(node("f1", "frame", null), node("f2", "frame", null));
    document.manifest.pages[0]!.ordered_root_ids.push(parseId("f1"), parseId("f2"));
    expectFollowed(document);
  });

  it("follows with a start frame", () => {
    const document = makeDocument({ pageExtra: { prototype: { start_frame_id: parseId("f1"), links: [] } } });
    document.manifest.pages[0]!.nodes.push(node("f1", "frame", null));
    document.manifest.pages[0]!.ordered_root_ids.push(parseId("f1"));
    expectFollowed(document);
  });

  it("follows with a section naming other frames", () => {
    const document = makeDocument({
      pageExtra: { sections: [{ id: parseId("sec"), name: "Section", frame_ids: [parseId("f1"), parseId("f2")] }] },
    });
    document.manifest.pages[0]!.nodes.push(node("f1", "frame", null), node("f2", "frame", null));
    document.manifest.pages[0]!.ordered_root_ids.push(parseId("f1"), parseId("f2"));
    expectFollowed(document);
  });

  it("follows with an export area", () => {
    const document = makeDocument({
      pageExtra: { export_areas: [{ id: parseId("area"), name: "Area", rect: { x: 0, y: 0, width: 100, height: 100 } }] },
    });
    expectFollowed(document);
  });

  it("follows with a quality review naming another layer", () => {
    const document = makeDocument({
      quality_reviews: [{ rule: "contrast", node_id: parseId("f1"), fingerprint: "x", actor: "a", at: "0" }],
    });
    document.manifest.pages[0]!.nodes.push(node("f1", "frame", null));
    document.manifest.pages[0]!.ordered_root_ids.push(parseId("f1"));
    expectFollowed(document);
  });

  it("follows with an instance inside an instance inside an instance", () => {
    const inner: Component = {
      id: parseId("inner"), name: "inner", root_node_id: parseId("tpl-inner-root"),
      nodes: [node("tpl-inner-root", "frame", null, ["tpl-inner-box"]), node("tpl-inner-box", "rect", "tpl-inner-root")],
      overrides_whitelist: [],
    };
    const middle: Component = {
      id: parseId("middle"), name: "middle", root_node_id: parseId("tpl-middle-root"),
      nodes: [
        node("tpl-middle-root", "frame", null, ["tpl-middle-use"]),
        node("tpl-middle-use", "instance", "tpl-middle-root", [], { component_ref: parseId("inner") }),
      ],
      overrides_whitelist: [],
    };
    const { component, sourceNodes } = card();
    // The source holds an instance of `middle`, whose layers hold an instance of `inner`.
    const sourceWithInstance = [
      ...sourceNodes,
      node("src-tpl-card-middle", "instance", "src-tpl-card-root", [], { component_ref: parseId("middle"), name: "tpl-card-middle" }),
    ];
    sourceWithInstance[0]!.children.push(parseId("src-tpl-card-middle"));
    const document = makeDocument();
    document.manifest.pages[0]!.nodes = sourceWithInstance;
    // The candidate's template root gains the same instance layer, so the source stays in step.
    component.nodes[0]!.children.push(parseId("tpl-card-middle"));
    component.nodes.push(node("tpl-card-middle", "instance", "tpl-card-root", [], { component_ref: parseId("middle") }));
    // Order the list so one-level collection meets `inner` before `middle`.
    document.components = [inner, middle, component];
    expectFollowed(document);
  });

  it("follows with an instance whose value names a component to swap in", () => {
    const swapTarget: Component = {
      id: parseId("swap-target"), name: "swap-target", root_node_id: parseId("tpl-swap-root"),
      nodes: [node("tpl-swap-root", "frame", null, ["tpl-swap-box"]), node("tpl-swap-box", "rect", "tpl-swap-root")],
      overrides_whitelist: [],
    };
    const { component, sourceNodes } = card();
    // The source root holds an instance whose override names the component to swap in.
    const sourceWithInstance = [
      ...sourceNodes,
      node("src-tpl-card-swap", "instance", "src-tpl-card-root", [], {
        component_ref: parseId("dot"), name: "tpl-card-swap",
        overrides: { "tpl-card-root.swap": { value: parseId("swap-target") } },
      }),
    ];
    sourceWithInstance[0]!.children.push(parseId("src-tpl-card-swap"));
    component.nodes[0]!.children.push(parseId("tpl-card-swap"));
    component.nodes.push(node("tpl-card-swap", "instance", "tpl-card-root", [], {
      component_ref: parseId("dot"),
      overrides: { "tpl-card-root.swap": { value: parseId("swap-target") } },
    }));
    const dot: Component = {
      id: parseId("dot"), name: "dot", root_node_id: parseId("tpl-dot-root"),
      nodes: [node("tpl-dot-root", "rect", null)],
      overrides_whitelist: [],
    };
    const document = makeDocument();
    document.manifest.pages[0]!.nodes = sourceWithInstance;
    document.components = [swapTarget, dot, component];
    expectFollowed(document);
  });

  it("follows with a slot that has allowed components", () => {
    const dot: Component = {
      id: parseId("dot"), name: "dot", root_node_id: parseId("tpl-dot-root"),
      nodes: [node("tpl-dot-root", "rect", null)],
      overrides_whitelist: [],
    };
    const { component } = card();
    component.slots = [{ name: "content", node_id: parseId("tpl-card-box"), allowed_kinds: ["instance"], allowed_components: [parseId("dot")] }];
    const document = makeDocument();
    document.components = [dot, component];
    expectFollowed(document);
  });

  it("follows with a library that has a published release", () => {
    const other: Component = {
      id: parseId("other"), name: "other", root_node_id: parseId("tpl-other-root"),
      nodes: [node("tpl-other-root", "rect", null)],
      overrides_whitelist: [],
    };
    const document = makeDocument();
    document.components = [other, ...document.components];
    document.library = { pin: null, releases: [createLibraryRelease("1.0.0", document.components, null)] };
    expectFollowed(document);
  });

describe("the follow on 200 random small documents", () => {
  /** A fixed-seed generator, so a failure names its document. */
  const mulberry32 = (seed: number) => () => {
    seed |= 0; seed = (seed + 0x6d2b79f5) | 0;
    let t = Math.imul(seed ^ (seed >>> 15), 1 | seed);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };

  it("the cut document follows exactly as the whole one does", () => {
    const rand = mulberry32(0x036);
    for (let trial = 0; trial < 200; trial++) {
      const { component, sourceNodes } = card();
      const nodes: Node[] = [...sourceNodes];
      const roots: string[] = ["src-tpl-card-root"];
      const extras: string[] = [];
      if (rand() < 0.5) { nodes.push(node("f1", "frame", null), node("f2", "frame", null)); roots.push("f1", "f2"); extras.push("link"); }
      if (rand() < 0.3) extras.push("start");
      if (rand() < 0.3 && extras.includes("link")) extras.push("section");
      if (rand() < 0.3) extras.push("area");
      if (rand() < 0.3) extras.push("review");
      if (rand() < 0.4) extras.push("nested");
      if (rand() < 0.3) extras.push("slot");
      if (rand() < 0.3) extras.push("library");
      const onSecondPage = rand() < 0.3;
      const pages: Document["manifest"]["pages"] = [{
        id: parseId("page"), name: "Page",
        ordered_root_ids: roots.map((id) => parseId(id)),
        nodes,
        ...(extras.includes("start") ? { prototype: { start_frame_id: parseId("f1"), links: extras.includes("link") ? [{ id: parseId("link-1"), source_node_id: parseId("f1"), trigger: "click" as const, target_frame_id: parseId("f2") }] : [] } } : extras.includes("link") ? { prototype: { links: [{ id: parseId("link-1"), source_node_id: parseId("f1"), trigger: "click" as const, target_frame_id: parseId("f2") }] } } : {}),
        ...(extras.includes("section") ? { sections: [{ id: parseId("sec"), name: "Section", frame_ids: [parseId("f1"), parseId("f2")] }] } : {}),
        ...(extras.includes("area") ? { export_areas: [{ id: parseId("area"), name: "Area", rect: { x: 0, y: 0, width: 100, height: 100 } }] } : {}),
      }];
      if (onSecondPage) pages.push({
        id: parseId("page-2"), name: "Page 2",
        ordered_root_ids: [parseId("other-frame")],
        nodes: [node("other-frame", "frame", null, ["other-rect"]), node("other-rect", "rect", "other-frame")],
      });
      const components: Component[] = [component];
      if (extras.includes("nested")) {
        const inner: Component = { id: parseId("inner"), name: "inner", root_node_id: parseId("tpl-inner-root"), nodes: [node("tpl-inner-root", "frame", null, ["tpl-inner-box"]), node("tpl-inner-box", "rect", "tpl-inner-root")], overrides_whitelist: [] };
        const middle: Component = { id: parseId("middle"), name: "middle", root_node_id: parseId("tpl-middle-root"), nodes: [node("tpl-middle-root", "frame", null, ["tpl-middle-use"]), node("tpl-middle-use", "instance", "tpl-middle-root", [], { component_ref: parseId("inner") })], overrides_whitelist: [] };
        components.push(inner, middle);
        component.nodes[0]!.children.push(parseId("tpl-card-middle"));
        component.nodes.push(node("tpl-card-middle", "instance", "tpl-card-root", [], { component_ref: parseId("middle"), name: "tpl-card-middle" }));
        nodes[0]!.children.push(parseId("src-tpl-card-middle"));
        nodes.push(node("src-tpl-card-middle", "instance", "src-tpl-card-root", [], { component_ref: parseId("middle"), name: "tpl-card-middle" }));
      }
      if (extras.includes("slot")) {
        const dot: Component = { id: parseId("dot"), name: "dot", root_node_id: parseId("tpl-dot-root"), nodes: [node("tpl-dot-root", "rect", null)], overrides_whitelist: [] };
        components.push(dot);
        component.slots = [{ name: "content", node_id: parseId("tpl-card-box"), allowed_kinds: ["instance"], allowed_components: [parseId("dot")] }];
      }
      const document: Document = {
        manifest: { format_version: 1, document_id: parseId("doc"), project_id: parseId("proj"), title: "T", created_at: "0", updated_at: "0", active_branch: null, revision: 1, pages },
        tokens: [], components,
        ...(extras.includes("review") ? { quality_reviews: [{ rule: "contrast", node_id: parseId("f1"), fingerprint: "x", actor: "a", at: "0" }] } : {}),
        ...(extras.includes("library") ? { library: { pin: null, releases: [createLibraryRelease("1.0.0", components, null)] } } : {}),
      };
      const batch: Operation[] = [recolour("src-tpl-card-box")];
      if (onSecondPage) batch.push(recolour("other-rect"));
      const { batch: followed, waiting } = withFollowingComponents(document, batch);
      // The plain batch must apply, and the follow must land exactly where the whole document says.
      const plain = new DocumentStore({ document: JSON.parse(JSON.stringify(document)) });
      expect(plain.applyBatch({ expected_revision: 1, operations: batch }).ok, `trial ${trial} (${extras.join(",")}${onSecondPage ? ",second-page" : ""})`).toBe(true);
      const afterPage = plain.getDocument().manifest.pages[0]!;
      const root = afterPage.nodes.find((n) => n.id.value === "src-tpl-card-root")!;
      const expected = componentLayersFromSource(component, { page: afterPage, root });
      const applied = new DocumentStore({ document: JSON.parse(JSON.stringify(document)) });
      expect(applied.applyBatch({ expected_revision: 1, operations: followed }).ok, `trial ${trial} follow applies`).toBe(true);
      expect(applied.getDocument().components.find((c) => c.id.value === "card")!.nodes, `trial ${trial} (${extras.join(",")})`).toEqual(expected);
      expect(waiting, `trial ${trial}`).toEqual([]);
    }
  });
});

describe("the follow with a cut document (more)", () => {
  it("follows when the batch also changes a layer on another page", () => {
    const document = makeDocument();
    document.manifest.pages.push({
      id: parseId("page-2"), name: "Page 2",
      ordered_root_ids: [parseId("other-frame")],
      nodes: [node("other-frame", "frame", null, ["other-rect"]), node("other-rect", "rect", "other-frame")],
    });
    const { batch, waiting } = withFollowingComponents(document, [recolour("src-tpl-card-box"), recolour("other-rect")]);
    expect(waiting).toEqual([]);
    expect(batch).toHaveLength(3);
  });
});
});
