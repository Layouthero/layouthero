import { describe, it, expect } from "vitest";
import { parseId, type Document, type Node, type PrototypeLink } from "@layouthero/core";
import { auditDocument, checkPrototypeLinks, makeEvidence } from "./index";

function makeRect(idValue: string, overrides: Partial<Node> = {}): Node {
  return {
    id: parseId(idValue),
    kind: overrides.kind ?? "rect",
    name: overrides.name ?? `rect-${idValue}`,
    parent_id: overrides.parent_id ?? null,
    children: overrides.children ?? [],
    visible: overrides.visible ?? true,
    locked: overrides.locked ?? false,
    geometry: overrides.geometry ?? { x: 0, y: 0, width: 10, height: 10, rotation: 0 },
    layout: overrides.layout ?? { kind: "none" },
    size_mode: overrides.size_mode ?? ["fixed", "fixed"],
    min: overrides.min ?? [0, 0],
    max: overrides.max ?? [100, 100],
    paint: overrides.paint ?? { kind: "none" },
    asset_ref: overrides.asset_ref ?? null,
    component_ref: overrides.component_ref ?? null,
    overrides: overrides.overrides ?? {},
    semantic_role: overrides.semantic_role ?? null,
    text: overrides.text ?? null,
  };
}

function link(idValue: string, source: string, target: string): PrototypeLink {
  return { id: parseId(idValue), source_node_id: parseId(source), trigger: "click", target_frame_id: parseId(target) };
}

function makeDocument(nodes: Node[], links: PrototypeLink[] | undefined, roots: string[]): Document {
  const page: any = {
    id: parseId("p1"),
    name: "page-p1",
    nodes,
    ordered_root_ids: roots.map((v) => parseId(v)),
  };
  if (links !== undefined) page.prototype = { links };
  return {
    manifest: {
      format_version: 1,
      document_id: parseId("doc-1"),
      project_id: parseId("proj-1"),
      title: "Test",
      created_at: "2026-12-17T00:00:00Z",
      updated_at: "2026-12-17T00:00:00Z",
      pages: [page],
      active_branch: null,
      revision: 1,
    },
    tokens: [],
    components: [],
  } as Document;
}

const src = makeRect("src", { name: "Go" });
const dst = makeRect("dst", { kind: "frame", name: "Destination" });

describe("checkPrototypeLinks", () => {
  it("warns on a link whose target does not exist, on the source layer", () => {
    const doc = makeDocument([src], [link("l1", "src", "gone")], ["src"]);
    const issues = checkPrototypeLinks(doc, makeEvidence({ revision: 1, document: doc }));
    expect(issues).toHaveLength(1);
    expect(issues[0]!.ruleId).toBe("PROTOTYPE_LINK_DANGLING_TARGET");
    expect(issues[0]!.severity).toBe("warning");
    expect(issues[0]!.nodeId!.value).toBe("src");
  });

  it("reports nothing when the target exists", () => {
    const doc = makeDocument([src, dst], [link("l1", "src", "dst")], ["src", "dst"]);
    expect(checkPrototypeLinks(doc, makeEvidence({ revision: 1, document: doc }))).toEqual([]);
  });

  it("reports nothing when the source is gone", () => {
    const doc = makeDocument([dst], [link("l1", "gone-src", "gone")], ["dst"]);
    expect(checkPrototypeLinks(doc, makeEvidence({ revision: 1, document: doc }))).toEqual([]);
  });

  it("reports one finding per dangling link and respects node scope", () => {
    const other = makeRect("other", { name: "Other" });
    const doc = makeDocument([src, other], [link("l1", "src", "gone"), link("l2", "other", "gone2")], ["src", "other"]);
    const all = checkPrototypeLinks(doc, makeEvidence({ revision: 1, document: doc }));
    expect(all).toHaveLength(2);
    const scoped = checkPrototypeLinks(doc, makeEvidence({ revision: 1, document: doc }), { nodeIds: new Set(["other"]) });
    expect(scoped).toHaveLength(1);
    expect(scoped[0]!.nodeId!.value).toBe("other");
  });

  it("runs through auditDocument and can be turned off", () => {
    const doc = makeDocument([src], [link("l1", "src", "gone")], ["src"]);
    expect(auditDocument(doc).issues.some((i) => i.ruleId === "PROTOTYPE_LINK_DANGLING_TARGET")).toBe(true);
    expect(auditDocument(doc, { includePrototype: false }).issues.some((i) => i.ruleId === "PROTOTYPE_LINK_DANGLING_TARGET")).toBe(false);
  });
});
