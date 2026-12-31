/**
 * @vitest-environment node
 *
 * A layer hidden in the drawn width range and shown in the base is not on the canvas: the commands refuse it as
 * they refuse any hidden layer. The other way round it is on the canvas and they take it (`rangeTruth`).
 */
import { describe, expect, it } from "vitest";
import { parseId, type Document, type Operation } from "@layouthero/core";
import * as F from "./lookTruth.fixture.ts";
import { buildArrange } from "./arrange.ts";
import { setFlagCommand } from "./nodeCommand.ts";
import { duplicateSelectionCommand, repeatCommand } from "./duplicate.ts";
import { dropCommand } from "./dropCommand.ts";
import { dropFinder } from "./dropTarget.ts";
import { shownPage } from "./drawnRange.ts";
import { fitOrFill } from "./fitFill.ts";
import { groupSelectionCommand, keyboardReparentCommand, reparentCommand } from "./hierarchyCommand.ts";
import { resizeLayers } from "./keyResize.ts";
import { nudgeLayers } from "./nudge.ts";
import { opacityCommand } from "./opacityCommand.ts";
import type { SceneBox } from "./types.ts";

const PHONE = "phone";

function built(): { document: Document; scene: SceneBox[] } {
  const store = F.storeOf(F.emptyDocument());
  const attempt = (...operations: Operation[]) => {
    const result = store.applyBatch({ expected_revision: store.getDocument().manifest.revision, operations });
    if (!result.ok) throw new Error(result.error.message);
  };
  attempt({ kind: "DefineBreakpoint", breakpoint: { id: parseId(PHONE), name: "Phone", min_width: 0, max_width: 600 } });
  attempt({ kind: "CreateNode", node: F.leaf("screen", "frame", null, [0, 0, 390, 400], { layout: { kind: "none" } }), page_id: parseId("pg") });
  attempt({ kind: "CreateNode", node: F.leaf("prev", "frame", "screen", [10, 70, 120, 50], { layout: { kind: "none" } }) });
  attempt({ kind: "CreateNode", node: F.leaf("target", "rect", "screen", [10, 10, 40, 24]) });
  attempt({ kind: "CreateNode", node: F.leaf("sib", "rect", "screen", [70, 10, 40, 24]) });
  attempt({ kind: "CreateNode", node: F.leaf("sib2", "rect", "screen", [140, 10, 40, 24]) });
  attempt({ kind: "SetWidthOverride", id: parseId("target"), range_ids: [parseId(PHONE)], set: { visible: false } } as Operation);
  const scene: SceneBox[] = [
    { id: "screen", x: 0, y: 0, width: 390, height: 400, painted: true },
    { id: "prev", x: 10, y: 70, width: 120, height: 50, painted: true },
    { id: "sib", x: 70, y: 10, width: 40, height: 24, painted: true },
    { id: "sib2", x: 140, y: 10, width: 40, height: 24, painted: true },
  ] as SceneBox[];
  return { document: store.getDocument() as Document, scene };
}

const PAGE = "pg";
const ids = ["target"];

describe("hidden in the drawn range, shown in the base", () => {
  const { document, scene } = built();
  const page = F.pageOf(document, PAGE);
  const commands: [string, () => boolean][] = [
    ["arrow", () => nudgeLayers({ document, page, selection: ids, dx: 1, dy: 0, locale: "en", sceneNodes: scene }).batch === null],
    ["size keys", () => resizeLayers({ document, page, sceneNodes: scene, selection: ids, dw: 1, dh: 0, locale: "en" }).batch === null],
    ["drag", () => !dropCommand({ document, pageId: PAGE, sceneNodes: scene, ids, dx: 5, dy: 5, from: "screen", to: "screen", finder: dropFinder(shownPage(document, page, scene), scene, ids), at: { x: 40, y: 40 } }).ok],
    ["duplicate", () => !duplicateSelectionCommand({ document, pageId: PAGE, selection: ids, memory: null, sceneNodes: scene }).ok],
    ["make a grid", () => !repeatCommand({ document, pageId: PAGE, id: "target", columns: 2, rows: 1, gap: 8, sceneNodes: scene }).ok],
    ["rotate", () => !buildArrange({ document, pageId: PAGE, selection: ids, sceneNodes: scene, action: { kind: "rotate", degrees: 30 } }).ok],
    ["align", () => !buildArrange({ document, pageId: PAGE, selection: ids, sceneNodes: scene, action: { kind: "align", mode: "left" } }).ok],
    ["reparent", () => !reparentCommand({ document, pageId: PAGE, ids, parentId: null, index: 0, sceneNodes: scene }).ok],
    ["keyboard out", () => !keyboardReparentCommand({ document, pageId: PAGE, ids, direction: "out", sceneNodes: scene }).ok],
    ["group", () => !groupSelectionCommand({ document, pageId: PAGE, selection: ["target", "sib"], sceneNodes: scene }).ok],
    ["fill", () => !fitOrFill({ document, pageId: PAGE, id: "target", how: "fill", axes: { x: true, y: true }, sceneNodes: scene }).ok],
    ["opacity", () => !opacityCommand(document, PAGE, ids, { set: 50 }, scene).ok],
  ];
  for (const [name, refused] of commands) it(`${name} refuses it`, () => expect(refused()).toBe(true));

  it("showing it again writes the value of that range, not the base", () => {
    const made = setFlagCommand({ document, pageId: PAGE, ids, field: "visible", value: true, sceneNodes: scene });
    expect(made.ok && made.batch.operations).toEqual([{ kind: "SetWidthOverride", id: { value: "target" }, range_ids: [{ value: PHONE }], set: { visible: true } }]);
  });

  it("the page as shown says hidden", () => {
    expect(shownPage(document, page, scene).nodes.find((node) => node.id.value === "target")!.visible).toBe(false);
  });
});
