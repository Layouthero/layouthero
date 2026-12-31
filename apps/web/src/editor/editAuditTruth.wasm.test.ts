/**
 * The check after an edit against a check of the whole document, over random projects and random edits: components
 * in components, sets, slots, saved styles, variables with modes, width ranges, grids and percents.
 */
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { canonicalJson, parseId, type Document, type Operation } from "@layouthero/core";
import type { QualityIssue } from "@layouthero/quality";
import type { RustRenderer } from "@layouthero/renderer";
import { hasWasm, openRenderer, pageOf, randomDocument, seeded } from "../canvas/lookTruth.fixture.ts";
import { layoutOnlyEngine } from "../canvas/layoutProjections.ts";
import { EditAudit } from "./editAudit.ts";

const findings = (issues: readonly QualityIssue[]) =>
  issues.map(({ evidence: _evidence, ...issue }) => canonicalJson({ ...issue, ...(issue.nodeIds ? { nodeIds: issue.nodeIds.map((id) => id.value).sort() } : {}) })).sort();

const SEEDS = Number(process.env.LH_SEEDS ?? 6);
const FIRST = Number(process.env.LH_FIRST ?? 1);
const EDITS = 14;

(hasWasm ? describe : describe.skip)("the check after an edit", () => {
  let renderer: RustRenderer;
  beforeAll(async () => { renderer = await openRenderer(); });
  afterAll(() => renderer.dispose());

  it("finds what a check of the whole document finds", { timeout: 60_000 }, () => {
    const wrong: string[] = [];
    for (let seed = FIRST; seed < FIRST + SEEDS; seed++) {
      const { store } = randomDocument(seed);
      const rnd = seeded(seed * 7919);
      const int = (max: number) => Math.floor(rnd() * max);
      const pick = <T,>(list: readonly T[]): T => list[int(list.length)]!;
      const doc = () => store.getSnapshot() as Document;
      const edit = (): Operation | null => {
        const nodes = pageOf(doc()).nodes;
        const node = pick(nodes);
        const id = parseId(node.id.value);
        const rgb = { r: int(256), g: int(256), b: int(256), a: 255 };
        const hex = `#${[rgb.r, rgb.g, rgb.b].map((part) => part.toString(16).padStart(2, "0")).join("")}`;
        const style = doc().styles?.[0];
        const set = doc().component_sets?.[0];
        const kinds: Array<() => Operation | null> = [
          () => ({ kind: "UpdateNode", id, patch: { geometry: { ...node.geometry, x: node.geometry.x + int(60) - 30, width: 10 + int(300) } } }),
          () => ({ kind: "UpdateNode", id, patch: { paint: { kind: "solid", ...rgb } } }),
          () => ({ kind: "UpdateNode", id, patch: { visible: !node.visible } }),
          () => ({ kind: "UpdateNode", id, patch: { semantic_role: pick(["button", "private", null]) } }),
          () => (node.text ? { kind: "UpdateNode", id, patch: { text: { ...node.text, characters: "Longer words that need room", font_size: 8 + int(40) } } } as Operation : null),
          () => ({ kind: "DeleteNode", id }),
          () => ({ kind: "BindToken", node_id: id, property: "fill", token_id: parseId("t-color") }),
          () => ({ kind: "UpdateToken", id: parseId("t-color"), patch: { value: hex } }) as Operation,
          () => ({ kind: "UpdateToken", id: parseId("t-space"), patch: { value: { value: int(80), unit: "px" } } }) as Operation,
          () => ({ kind: "DeleteToken", id: parseId("t-color") }) as Operation,
          () => (style ? { kind: "UpdateStyle", id: style.id, patch: { fills: [{ id: "f", visible: true, opacity: 1, blend: "normal", paint: { kind: "solid", color: rgb } }] } } as unknown as Operation : null),
          () => (set ? { kind: "UpdateComponentSet", id: set.id, patch: { axes: set.axes.map((axis, at) => (at ? axis : { ...axis, states: pick([{ hover: axis.values[0]! }, { disabled: axis.values[0]! }, { disabled: axis.values[axis.values.length - 1]! }, { focus: axis.values[0]! }, { hover: axis.values[0]!, focus: axis.values[1] ?? axis.values[0]! }]) })) } } as unknown as Operation : null),
          () => ({ kind: "SetArtworkTheme", theme: pick(["light", "dark"]) }) as Operation,
        ];
        return pick(kinds)();
      };
      // The editor gives the check the stored document.
      const audit = new EditAudit(layoutOnlyEngine(renderer));
      audit.run(doc(), []);
      for (let at = 0; at < EDITS; at++) {
        const operation = edit();
        if (!operation) continue;
        const done = store.applyBatch({ expected_revision: doc().manifest.revision, operations: [operation] });
        if (!done.ok) continue;
        const partial = findings(audit.run(doc(), []).issues);
        const whole = findings(new EditAudit(layoutOnlyEngine(renderer)).run(doc(), []).issues);
        const more = partial.filter((one, i) => partial.indexOf(one) !== i || !whole.includes(one));
        const less = whole.filter((one) => !partial.includes(one));
        if (more.length || less.length) {
          wrong.push(`seed ${seed} edit ${at} ${canonicalJson(operation).slice(0, 160)}\n   more ${more.slice(0, 2).join(" | ").slice(0, 400)}\n   less ${less.slice(0, 2).join(" | ").slice(0, 400)}`);
          break;
        }
      }
    }
    expect(wrong).toEqual([]);
  });
});
