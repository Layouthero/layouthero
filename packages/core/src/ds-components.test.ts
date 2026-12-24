import { describe, expect, it } from "vitest";
import {
  DocumentStore,
  parseId,
  resolveInstance,
  toJson,
  parseDocumentJson,
  planInstanceSwap,
  validateComponents,
  validateOverrideEntry,
  diagnoseDocumentComponents,
  resolveInstanceSlots,
  resolveNestedInstances,
  listNestedOverrideTargets,
  componentImpactReport,
  validateStrict,
  type ComponentProperty,
  type Node,
} from "./index";
import {
  baseDoc,
  buttonTemplate,
  cardTemplate,
  cardWithButtonsTemplate,
  iconDependencyDocument,
  linkTemplate,
  makeNode,
  slotCycleDocument,
} from "./ds-components.fixture";

function makeButtonInstance(id: string): Node {
  return makeNode(id, "instance", null, {
    name: "Button Instance",
    paint: { kind: "none" },
    component_ref: parseId("comp-btn"),
  });
}

describe("DS05 — Component properties", () => {
  it("schema validates boolean, text and select properties with defaults and rejects malformed definitions", () => {
    const doc = baseDoc([buttonTemplate()], [makeButtonInstance("inst-btn-1")]);
    const valid = validateStrict(doc);
    expect(valid.ok).toBe(true);

    // Roundtrip preserves properties through canonical JSON.
    const json = toJson(doc);
    const parsed = parseDocumentJson(json);
    expect(parsed.ok).toBe(true);
    if (parsed.ok) {
      expect(parsed.value.components[0]!.properties).toEqual(buttonTemplate().properties);
    }

    const cases: Array<[string, ComponentProperty, string]> = [
      [
        "boolean default wrong type",
        { name: "flag", type: "boolean", default: "yes" },
        "default",
      ],
      [
        "select default outside options",
        { name: "tone", type: "select", default: "ghost", options: ["primary"] },
        "not one of",
      ],
      [
        "select without options",
        { name: "tone", type: "select", default: "primary" },
        "non-empty options",
      ],
      [
        "unknown target path",
        { name: "ghost", type: "text", default: "x", target: "missing-node.paint" },
        "unknown template node",
      ],
      [
        "duplicate property name",
        { name: "showIcon", type: "boolean", default: false },
        "duplicate property",
      ],
      [
        "invalid name",
        { name: "bad name", type: "text", default: "x" },
        "invalid name",
      ],
    ];
    for (const [label, prop, expected] of cases) {
      const custom = buttonTemplate();
      if (label === "duplicate property name") {
        custom.properties = [...(custom.properties ?? []), prop];
      } else {
        custom.properties = [prop];
      }
      const res = validateComponents([custom], []);
      expect(res.ok, label).toBe(false);
      if (!res.ok) expect(res.message, label).toContain(expected);
    }
  });

  it("Acceptance: hides the icon and changes the label without detaching from the source", () => {
    const doc = baseDoc([buttonTemplate()], [makeButtonInstance("inst-btn-1")]);
    expect(validateStrict(doc).ok).toBe(true);
    const store = new DocumentStore({ document: doc });

    const applied = store.applyBatch({
      expected_revision: store.getRevision(),
      operations: [
        { kind: "SetOverride", instance_id: parseId("inst-btn-1"), key: "showIcon", value: false },
        { kind: "SetOverride", instance_id: parseId("inst-btn-1"), key: "label", value: "Send invoice" },
        { kind: "SetOverride", instance_id: parseId("inst-btn-1"), key: "tone", value: "secondary" },
      ],
    });
    expect(applied.ok).toBe(true);

    const instance = store.getDocument().manifest.pages[0]!.nodes.find((n) => n.id.value === "inst-btn-1")!;
    expect(instance.kind).toBe("instance");
    expect(instance.component_ref?.value).toBe("comp-btn");
    expect(instance.overrides).toEqual({ showIcon: false, label: "Send invoice", tone: "secondary" });

    const resolved = resolveInstance(store.getDocument(), instance, "light");
    expect(resolved.diagnostics).toEqual([]);
    expect(resolved.property_values).toEqual({
      showIcon: false,
      label: "Send invoice",
      tone: "secondary",
    });
    expect(resolved.component_id?.value).toBe("comp-btn");
    const icon = resolved.resolved_nodes.find((n) => n.template_node_id.value === "btn-icon")!;
    expect(icon.node.visible).toBe(false);
    const label = resolved.resolved_nodes.find((n) => n.template_node_id.value === "btn-label")!;
    expect(label.node.text?.characters).toBe("Send invoice");
    // Select property tone targets root paint (secondary variant paint applied after? property target wins).
    const root = resolved.resolved_nodes.find((n) => n.template_node_id.value === "btn-root")!;
    expect(root.node.overrides.paint ?? root.effective_paint).toBeTruthy();

    // Undo restores defaults and redo reapplies without detaching.
    expect(store.undo().ok).toBe(true);
    const afterUndo = resolveInstance(
      store.getDocument(),
      store.getDocument().manifest.pages[0]!.nodes.find((n) => n.id.value === "inst-btn-1")!,
      "light"
    );
    expect(afterUndo.property_values).toEqual({
      showIcon: true,
      label: "Continue",
      tone: "primary",
    });
    expect(afterUndo.resolved_nodes.find((n) => n.template_node_id.value === "btn-icon")!.node.visible).toBe(true);
    expect(store.redo().ok).toBe(true);
    expect(store.getDocument().manifest.pages[0]!.nodes[0]!.component_ref?.value).toBe("comp-btn");
  });

  it("Negative test: an invalid type does not overwrite an existing valid value", () => {
    const doc = baseDoc([buttonTemplate()], [makeButtonInstance("inst-btn-1")]);
    const store = new DocumentStore({ document: doc });
    const first = store.applyBatch({
      expected_revision: store.getRevision(),
      operations: [
        { kind: "SetOverride", instance_id: parseId("inst-btn-1"), key: "showIcon", value: false },
        { kind: "SetOverride", instance_id: parseId("inst-btn-1"), key: "label", value: "Send" },
      ],
    });
    expect(first.ok).toBe(true);
    const revisionBefore = store.getRevision();
    const snapshot = JSON.stringify(store.getDocument());

    const badType = store.applyBatch({
      expected_revision: store.getRevision(),
      operations: [
        { kind: "SetOverride", instance_id: parseId("inst-btn-1"), key: "showIcon", value: "no" },
      ],
    });
    expect(badType.ok).toBe(false);
    if (!badType.ok) {
      expect(badType.error.code).toBe("INVALID_OVERRIDE");
      expect(badType.error.message).toContain("expects boolean");
    }
    expect(store.getRevision()).toBe(revisionBefore);
    expect(JSON.stringify(store.getDocument())).toBe(snapshot);

    const badSelect = store.applyBatch({
      expected_revision: store.getRevision(),
      operations: [
        { kind: "SetOverride", instance_id: parseId("inst-btn-1"), key: "tone", value: "ghost" },
      ],
    });
    expect(badSelect.ok).toBe(false);
    if (!badSelect.ok) expect(badSelect.error.code).toBe("INVALID_OVERRIDE");

    // CreateInstance with invalid property value is rejected before writing.
    const badCreate = store.applyBatch({
      expected_revision: store.getRevision(),
      operations: [
        {
          kind: "CreateInstance",
          id: parseId("inst-btn-bad"),
          component_id: parseId("comp-btn"),
          overrides: { label: 42 },
        },
      ],
    });
    expect(badCreate.ok).toBe(false);

    // Existing valid values remain in force.
    const resolved = resolveInstance(
      store.getDocument(),
      store.getDocument().manifest.pages[0]!.nodes[0]!,
      "light"
    );
    expect(resolved.property_values.showIcon).toBe(false);
    expect(resolved.property_values.label).toBe("Send");
    expect(resolved.property_values.tone).toBe("primary");
    expect(validateOverrideEntry(buttonTemplate(), "showIcon", "no", []).ok).toBe(false);
  });
});


describe("DS06 — Slots", () => {
  it("validates slot definitions (host node, allowed kinds, count limits)", () => {
    const good = cardTemplate();
    expect(validateComponents([good], []).ok).toBe(true);

    const badHost = cardTemplate();
    badHost.slots = [{ ...badHost.slots![0]!, node_id: parseId("missing-host") }];
    const hostRes = validateComponents([badHost], []);
    expect(hostRes.ok).toBe(false);
    if (!hostRes.ok) expect(hostRes.message).toContain("unknown host node");

    const twoSlots = cardTemplate();
    twoSlots.slots = [
      { ...twoSlots.slots![0]! },
      { ...twoSlots.slots![0]!, name: "secondary" },
    ];
    const twoRes = validateComponents([twoSlots], []);
    expect(twoRes.ok).toBe(false);
    if (!twoRes.ok) expect(twoRes.message).toContain("at most one content slot");

    const badBounds = cardTemplate();
    badBounds.slots = [{ ...badBounds.slots![0]!, min: 3, max: 1 }];
    const boundsRes = validateComponents([badBounds], []);
    expect(boundsRes.ok).toBe(false);
    if (!boundsRes.ok) expect(boundsRes.message).toContain("min cannot exceed max");
  });

  it("Acceptance: replaces card content with a form, resets to the fallback example, keeps tree and undo/redo", () => {
    const cardInst = makeNode("inst-card-1", "instance", null, {
      name: "Card Instance",
      paint: { kind: "none" },
      component_ref: parseId("comp-card"),
    });
    const doc = baseDoc([buttonTemplate(), cardTemplate()], [cardInst]);
    expect(validateStrict(doc).ok).toBe(true);
    const store = new DocumentStore({ document: doc });

    const initial = resolveInstanceSlots(store.getDocument(), cardInst);
    expect(initial.slots).toHaveLength(1);
    expect(initial.slots[0]!.using_fallback).toBe(true);
    expect(initial.slots[0]!.fallback_template_node_ids.map((i) => i.value)).toEqual([
      "card-default-title",
      "card-default-text",
    ]);
    expect(initial.slots[0]!.effective_node_ids.map((i) => i.value)).toEqual([
      "card-default-title",
      "card-default-text",
    ]);

    // Replace content with a form subtree under the instance.
    const replace = store.applyBatch({
      expected_revision: store.getRevision(),
      operations: [
        {
          kind: "CreateNode",
          node: makeNode("form-root", "frame", "inst-card-1", {
            name: "Form",
            paint: { kind: "solid", r: 250, g: 250, b: 252, a: 255 },
          }),
        },
        {
          kind: "CreateNode",
          node: makeNode("form-field", "text", "form-root", {
            name: "Email",
            text: { characters: "Email", font_size: 13, font_id: "inter-regular-4.0" },
          }),
        },
      ],
    });
    expect(replace.ok).toBe(true);

    const filledInstance = store.getDocument().manifest.pages[0]!.nodes.find(
      (n) => n.id.value === "inst-card-1"
    )!;
    expect(filledInstance.kind).toBe("instance");
    expect(filledInstance.component_ref?.value).toBe("comp-card");
    expect(filledInstance.children.map((c) => c.value)).toEqual(["form-root"]);
    const formRoot = store.getDocument().manifest.pages[0]!.nodes.find(
      (n) => n.id.value === "form-root"
    )!;
    expect(formRoot.parent_id?.value).toBe("inst-card-1");
    const formField = store.getDocument().manifest.pages[0]!.nodes.find(
      (n) => n.id.value === "form-field"
    )!;
    expect(formField.parent_id?.value).toBe("form-root");
    expect(
      store
        .getDocument()
        .manifest.pages[0]!.nodes.filter((n) => n.parent_id?.value === "inst-card-1")
        .map((n) => n.id.value)
    ).toEqual(["form-root"]);

    const afterFill = resolveInstanceSlots(store.getDocument(), filledInstance);
    expect(afterFill.diagnostics).toEqual([]);
    expect(afterFill.slots[0]!.using_fallback).toBe(false);
    expect(afterFill.slots[0]!.fill_node_ids.map((i) => i.value)).toEqual(["form-root"]);
    expect(afterFill.slots[0]!.effective_node_ids.map((i) => i.value)).toEqual(["form-root"]);
    expect(validateStrict(store.getDocument()).ok).toBe(true);

    // Undo/redo keeps the instance tree consistent.
    expect(store.undo().ok).toBe(true);
    const undoneInstance = store.getDocument().manifest.pages[0]!.nodes.find(
      (n) => n.id.value === "inst-card-1"
    )!;
    expect(undoneInstance.children).toEqual([]);
    expect(resolveInstanceSlots(store.getDocument(), undoneInstance).slots[0]!.using_fallback).toBe(true);
    expect(store.redo().ok).toBe(true);
    expect(
      store.getDocument().manifest.pages[0]!.nodes.find((n) => n.id.value === "inst-card-1")!.children
        .length
    ).toBe(1);

    // Reset to the fallback example by deleting the fill subtree.
    const reset = store.applyBatch({
      expected_revision: store.getRevision(),
      operations: [{ kind: "DeleteNode", id: parseId("form-root") }],
    });
    expect(reset.ok).toBe(true);
    const resetInstance = store.getDocument().manifest.pages[0]!.nodes.find(
      (n) => n.id.value === "inst-card-1"
    )!;
    expect(resetInstance.children).toEqual([]);
    const resetSlots = resolveInstanceSlots(store.getDocument(), resetInstance);
    expect(resetSlots.slots[0]!.using_fallback).toBe(true);
    expect(resetSlots.slots[0]!.effective_node_ids.map((i) => i.value)).toEqual([
      "card-default-title",
      "card-default-text",
    ]);
    expect(validateStrict(store.getDocument()).ok).toBe(true);
  });

  it("Negative test: inserting its own parent is rejected before save with the full chain", () => {
    const inst = makeNode("inst-card-1", "instance", "card-host", {
      name: "Card Instance",
      paint: { kind: "none" },
      component_ref: parseId("comp-card"),
    });
    const host = makeNode("card-host", "frame", null, {
      name: "Card Host",
      children: [parseId("inst-card-1")],
    });
    const doc = baseDoc([buttonTemplate(), cardTemplate()], [host, inst]);
    expect(validateStrict(doc).ok).toBe(true);
    const store = new DocumentStore({ document: doc });
    const revisionBefore = store.getRevision();
    const snapshot = JSON.stringify(store.getDocument());

    const move = store.applyBatch({
      expected_revision: store.getRevision(),
      operations: [{ kind: "MoveNode", id: parseId("card-host"), parent_id: parseId("inst-card-1") }],
    });
    expect(move.ok).toBe(false);
    if (!move.ok) {
      expect(move.error.code).toBe("SLOT_VIOLATION");
      expect(move.error.message).toContain("Cannot insert own ancestor card-host");
      expect(move.error.message).toContain("chain: card-host -> inst-card-1");
      expect((move.error.details as { chain?: string[] }).chain).toEqual([
        "card-host",
        "inst-card-1",
      ]);
    }
    expect(store.getRevision()).toBe(revisionBefore);
    expect(JSON.stringify(store.getDocument())).toBe(snapshot);

    // Preview also rejects before anything is saved.
    const preview = store.previewBatch({
      expected_revision: store.getRevision(),
      operations: [{ kind: "MoveNode", id: parseId("card-host"), parent_id: parseId("inst-card-1") }],
    });
    expect(preview.ok).toBe(false);
  });

  it("Negative test: disallowed kind, too many children and disallowed component are rejected", () => {
    const cardInst = makeNode("inst-card-1", "instance", null, {
      name: "Card Instance",
      paint: { kind: "none" },
      component_ref: parseId("comp-card"),
    });
    const navRoot = makeNode("nav-root", "frame", null, { name: "Nav Root" });
    const doc = baseDoc([buttonTemplate(), cardTemplate()], [cardInst]);
    doc.components.push({
      id: parseId("comp-nav"),
      name: "Nav",
      root_node_id: parseId("nav-root"),
      nodes: [navRoot],
      overrides_whitelist: [],
    });
    const store = new DocumentStore({ document: doc });

    // Wrong kind (image not in allowed_kinds).
    const wrongKind = store.applyBatch({
      expected_revision: store.getRevision(),
      operations: [
        {
          kind: "CreateNode",
          node: makeNode("slot-image", "image", "inst-card-1"),
        },
      ],
    });
    expect(wrongKind.ok).toBe(false);
    if (!wrongKind.ok) {
      expect(wrongKind.error.code).toBe("SLOT_VIOLATION");
      expect(wrongKind.error.message).toContain("does not allow kind 'image'");
    }

    // Disallowed component instance in the slot.
    const wrongComponent = store.applyBatch({
      expected_revision: store.getRevision(),
      operations: [
        {
          kind: "CreateInstance",
          id: parseId("slot-nav-inst"),
          component_id: parseId("comp-nav"),
          parent_id: parseId("inst-card-1"),
        },
      ],
    });
    expect(wrongComponent.ok).toBe(false);
    if (!wrongComponent.ok) {
      expect(wrongComponent.error.code).toBe("SLOT_VIOLATION");
      expect(wrongComponent.error.message).toContain("does not allow component 'comp-nav'");
    }

    // Count limit max=2: a batch adding 3 nodes is rejected atomically.
    const before = JSON.stringify(store.getDocument());
    const tooMany = store.applyBatch({
      expected_revision: store.getRevision(),
      operations: [1, 2, 3].map((i) => ({
        kind: "CreateNode" as const,
        node: makeNode(`slot-frame-${i}`, "frame", "inst-card-1"),
      })),
    });
    expect(tooMany.ok).toBe(false);
    if (!tooMany.ok) {
      expect(tooMany.error.code).toBe("SLOT_VIOLATION");
      expect(tooMany.error.message).toContain("accepts at most 2 child node(s)");
    }
    expect(JSON.stringify(store.getDocument())).toBe(before);

    // Allowed fill (button instance is in allowed_components) still succeeds.
    const allowed = store.applyBatch({
      expected_revision: store.getRevision(),
      operations: [
        {
          kind: "CreateInstance",
          id: parseId("slot-btn-inst"),
          component_id: parseId("comp-btn"),
          parent_id: parseId("inst-card-1"),
        },
      ],
    });
    expect(allowed.ok).toBe(true);
  });
});


describe("DS07 — Nested instances", () => {
  function nestedDoc() {
    const card1 = makeNode("inst-card-1", "instance", null, {
      name: "Card 1",
      paint: { kind: "none" },
      component_ref: parseId("comp-card-buttons"),
    });
    const card2 = makeNode("inst-card-2", "instance", null, {
      name: "Card 2",
      paint: { kind: "none" },
      component_ref: parseId("comp-card-buttons"),
    });
    return baseDoc([buttonTemplate(), cardWithButtonsTemplate()], [card1, card2]);
  }

  function labelOf(tree: ReturnType<typeof resolveNestedInstances>, path: string[]): string | null {
    const key = path.join("/");
    const find = (
      entries: ReturnType<typeof resolveNestedInstances>["nested"]
    ): (typeof entries)[number] | null => {
      for (const entry of entries) {
        if (entry.path.map((p) => p.value).join("/") === key) return entry;
        const inner = find(entry.nested);
        if (inner) return inner;
      }
      return null;
    };
    const target = find(tree.nested);
    if (!target) return null;
    const labelNode = target.resolved_nodes.find((n) => n.template_node_id.value === "btn-label");
    return labelNode?.node.text?.characters ?? null;
  }

  it("Acceptance: duplicate names use stable-ID paths and only the second card's second button changes", () => {
    const doc = nestedDoc();
    expect(validateStrict(doc).ok).toBe(true);
    const store = new DocumentStore({ document: doc });

    // Both nested buttons are named 'Button'; their stable template ids differ.
    const cardTemplate = store.getDocument().components.find((c) => c.id.value === "comp-card-buttons")!;
    const buttonNames = cardTemplate.nodes.filter((n) => n.kind === "instance").map((n) => n.name);
    expect(buttonNames).toEqual(["Button", "Button"]);

    const set = store.applyBatch({
      expected_revision: store.getRevision(),
      operations: [
        {
          kind: "SetOverride",
          instance_id: parseId("inst-card-2"),
          key: "card-btn-2/label",
          value: "Pay invoice",
        },
      ],
    });
    expect(set.ok).toBe(true);

    const current = store.getDocument();
    const inst1 = current.manifest.pages[0]!.nodes.find((n) => n.id.value === "inst-card-1")!;
    const inst2 = current.manifest.pages[0]!.nodes.find((n) => n.id.value === "inst-card-2")!;
    expect(inst2.overrides).toEqual({ "card-btn-2/label": "Pay invoice" });
    expect(inst1.overrides).toEqual({});

    const tree1 = resolveNestedInstances(current, inst1, "light");
    const tree2 = resolveNestedInstances(current, inst2, "light");
    expect(tree1.nested).toHaveLength(2);
    expect(tree2.nested).toHaveLength(2);
    expect(labelOf(tree1, ["card-btn-1"])).toBe("Continue");
    expect(labelOf(tree1, ["card-btn-2"])).toBe("Continue");
    expect(labelOf(tree2, ["card-btn-1"])).toBe("Continue");
    expect(labelOf(tree2, ["card-btn-2"])).toBe("Pay invoice");
    expect(tree2.nested[1]!.property_values.label).toBe("Pay invoice");

    // Whitelisted property path also works through the stable-ID path.
    const setPath = store.applyBatch({
      expected_revision: store.getRevision(),
      operations: [
        {
          kind: "SetOverride",
          instance_id: parseId("inst-card-1"),
          key: "card-btn-1/btn-label.text.characters",
          value: "Confirm",
        },
      ],
    });
    expect(setPath.ok).toBe(true);
    const afterPath = store.getDocument();
    const t1 = resolveNestedInstances(
      afterPath,
      afterPath.manifest.pages[0]!.nodes.find((n) => n.id.value === "inst-card-2")!,
      "light"
    );
    const t1Card = resolveNestedInstances(
      afterPath,
      afterPath.manifest.pages[0]!.nodes.find((n) => n.id.value === "inst-card-1")!,
      "light"
    );
    expect(labelOf(t1Card, ["card-btn-1"])).toBe("Confirm");
    expect(labelOf(t1, ["card-btn-2"])).toBe("Pay invoice");
    expect(labelOf(t1, ["card-btn-1"])).toBe("Continue");

    // Undo/redo restores and reapplies the stable-ID path overrides.
    expect(store.undo().ok).toBe(true);
    const afterFirstUndo = store.getDocument();
    const inst1Undone = afterFirstUndo.manifest.pages[0]!.nodes.find(
      (n) => n.id.value === "inst-card-1"
    )!;
    expect(labelOf(resolveNestedInstances(afterFirstUndo, inst1Undone, "light"), ["card-btn-1"])).toBe(
      "Continue"
    );
    expect(store.undo().ok).toBe(true);
    const undone = store.getDocument();
    const inst2Undone = undone.manifest.pages[0]!.nodes.find((n) => n.id.value === "inst-card-2")!;
    expect(labelOf(resolveNestedInstances(undone, inst2Undone, "light"), ["card-btn-2"])).toBe(
      "Continue"
    );
    expect(store.redo().ok).toBe(true);
    expect(store.redo().ok).toBe(true);
    expect(
      labelOf(
        resolveNestedInstances(
          store.getDocument(),
          store.getDocument().manifest.pages[0]!.nodes.find((n) => n.id.value === "inst-card-2")!,
          "light"
        ),
        ["card-btn-2"]
      )
    ).toBe("Pay invoice");
  });

  it("Negative test: after a source change the nested override is reported as orphaned with its path", () => {
    const doc = nestedDoc();
    const store = new DocumentStore({ document: doc });
    expect(
      store.applyBatch({
        expected_revision: store.getRevision(),
        operations: [
          {
            kind: "SetOverride",
            instance_id: parseId("inst-card-2"),
            key: "card-btn-2/label",
            value: "Pay invoice",
          },
        ],
      }).ok
    ).toBe(true);

    // Source change: the nested instance template node loses its component source.
    const update = store.applyBatch({
      expected_revision: store.getRevision(),
      operations: [
        {
          kind: "UpdateComponent",
          id: parseId("comp-card-buttons"),
          patch: {
            node_patches: [
              { id: parseId("card-btn-2"), patch: { component_ref: null } },
            ],
          },
        },
      ],
    });
    expect(update.ok).toBe(true);

    const current = store.getDocument();
    const inst2 = current.manifest.pages[0]!.nodes.find((n) => n.id.value === "inst-card-2")!;
    const resolved = resolveInstance(current, inst2, "light");
    const orphan = resolved.diagnostics.find((d) => d.code === "orphaned_override");
    expect(orphan).toBeDefined();
    expect(orphan?.key).toBe("card-btn-2/label");
    expect(orphan?.message).toContain("not an instance with a component source");
    expect(orphan?.message).toContain("chain: card-btn-2");
    // The other card and other button stay intact.
    const inst1 = current.manifest.pages[0]!.nodes.find((n) => n.id.value === "inst-card-1")!;
    expect(resolveInstance(current, inst1, "light").diagnostics).toEqual([]);
    expect(diagnoseDocumentComponents(current).some((d) => d.code === "orphaned_override")).toBe(true);

    // Invalid nested value type is rejected; valid value stays.
    const doc2 = nestedDoc();
    const store2 = new DocumentStore({ document: doc2 });
    expect(
      store2.applyBatch({
        expected_revision: store2.getRevision(),
        operations: [
          {
            kind: "SetOverride",
            instance_id: parseId("inst-card-2"),
            key: "card-btn-2/label",
            value: "Valid",
          },
        ],
      }).ok
    ).toBe(true);
    const bad = store2.applyBatch({
      expected_revision: store2.getRevision(),
      operations: [
        {
          kind: "SetOverride",
          instance_id: parseId("inst-card-2"),
          key: "card-btn-2/label",
          value: 42,
        },
      ],
    });
    expect(bad.ok).toBe(false);
    if (!bad.ok) {
      expect(bad.error.code).toBe("INVALID_OVERRIDE");
      expect(bad.error.message).toContain("expects text");
    }
    const currentNode = store2.getDocument().manifest.pages[0]!.nodes.find(
      (n) => n.id.value === "inst-card-2"
    )!;
    expect(currentNode.overrides["card-btn-2/label"]).toBe("Valid");
  });
});


describe("DS08 — Instance swap", () => {
  function swapDoc() {
    const inst = makeNode("inst-btn-swap", "instance", null, {
      name: "CTA",
      paint: { kind: "none" },
      component_ref: parseId("comp-btn"),
      variant: { tone: "secondary", state: "default" },
      overrides: { label: "Open docs" },
    });
    return baseDoc([buttonTemplate(), linkTemplate()], [inst]);
  }

  it("Acceptance: switches Button to Link, keeps label and compatible variant, returns diff before confirmation", () => {
    const doc = swapDoc();
    expect(validateStrict(doc).ok).toBe(true);
    const store = new DocumentStore({ document: doc });
    const before = store.getDocument();

    const plan = planInstanceSwap(
      before,
      before.manifest.pages[0]!.nodes[0]!,
      parseId("comp-link")
    );
    expect(plan.ok).toBe(true);
    if (!plan.ok) return;
    expect(plan.value.requires_confirmation).toBe(false);
    expect(plan.value.mismatches).toEqual([]);
    expect(plan.value.result_overrides).toEqual({ label: "Open docs" });
    expect(plan.value.result_variant).toEqual({ tone: "secondary", state: "default" });
    expect(plan.value.diff.component).toEqual({
      from: parseId("comp-btn"),
      to: parseId("comp-link"),
    });
    expect(plan.value.diff.overrides).toEqual({
      from: { label: "Open docs" },
      to: { label: "Open docs" },
    });
    // Planning is pure: document unchanged before confirmation.
    expect(JSON.stringify(store.getDocument())).toBe(JSON.stringify(before));

    const swapped = store.applyBatch({
      expected_revision: store.getRevision(),
      operations: [
        {
          kind: "SwapInstance",
          instance_id: parseId("inst-btn-swap"),
          target_component_id: parseId("comp-link"),
        },
      ],
    });
    expect(swapped.ok).toBe(true);
    const after = store.getDocument();
    const inst = after.manifest.pages[0]!.nodes.find((n) => n.id.value === "inst-btn-swap")!;
    expect(inst.kind).toBe("instance");
    expect(inst.component_ref?.value).toBe("comp-link");
    expect(inst.overrides).toEqual({ label: "Open docs" });
    expect(inst.variant).toEqual({ tone: "secondary", state: "default" });

    const resolved = resolveInstance(after, inst, "light");
    expect(resolved.diagnostics).toEqual([]);
    expect(resolved.component_id?.value).toBe("comp-link");
    expect(resolved.property_values.label).toBe("Open docs");
    const labelNode = resolved.resolved_nodes.find((n) => n.template_node_id.value === "link-label")!;
    expect(labelNode.node.text?.characters).toBe("Open docs");

    // Undo restores the Button instance and its original state.
    expect(store.undo().ok).toBe(true);
    const undone = store.getDocument().manifest.pages[0]!.nodes[0]!;
    expect(undone.component_ref?.value).toBe("comp-btn");
    expect(undone.overrides).toEqual({ label: "Open docs" });
    expect(store.redo().ok).toBe(true);
    expect(store.getDocument().manifest.pages[0]!.nodes[0]!.component_ref?.value).toBe("comp-link");
  });

  it("Negative test: incompatible state is not transferred without confirmation", () => {
    const inst = makeNode("inst-btn-swap", "instance", null, {
      name: "CTA",
      paint: { kind: "none" },
      component_ref: parseId("comp-btn"),
      variant: { tone: "secondary", state: "default" },
      overrides: { label: "Open docs", showIcon: false },
    });
    const doc = baseDoc([buttonTemplate(), linkTemplate()], [inst]);
    const store = new DocumentStore({ document: doc });
    const revisionBefore = store.getRevision();
    const snapshot = JSON.stringify(store.getDocument());

    const plan = planInstanceSwap(store.getDocument(), inst, parseId("comp-link"));
    expect(plan.ok).toBe(true);
    if (!plan.ok) return;
    expect(plan.value.requires_confirmation).toBe(true);
    expect(plan.value.mismatches.map((m) => m.field)).toEqual(["override.showIcon"]);
    expect(plan.value.mismatches[0]!.reason).toContain("not supported by component Link");
    expect(plan.value.result_overrides).toEqual({ label: "Open docs" });

    // Without confirmation, the swap is rejected and nothing is written.
    const rejected = store.applyBatch({
      expected_revision: store.getRevision(),
      operations: [
        {
          kind: "SwapInstance",
          instance_id: parseId("inst-btn-swap"),
          target_component_id: parseId("comp-link"),
        },
      ],
    });
    expect(rejected.ok).toBe(false);
    if (!rejected.ok) {
      expect(rejected.error.code).toBe("INVALID_SWAP");
      expect(rejected.error.message).toContain("without confirmation");
      expect(rejected.error.message).toContain("override.showIcon");
      const details = rejected.error.details as {
        mismatches?: Array<{ field: string }>;
        diff?: { overrides?: { from: Record<string, unknown>; to: Record<string, unknown> } };
      };
      expect(details.mismatches?.map((m) => m.field)).toEqual(["override.showIcon"]);
      expect(details.diff?.overrides?.from).toEqual({
        label: "Open docs",
        showIcon: false,
      });
      expect(details.diff?.overrides?.to).toEqual({ label: "Open docs" });
    }
    expect(store.getRevision()).toBe(revisionBefore);
    expect(JSON.stringify(store.getDocument())).toBe(snapshot);

    // Preview with confirmation shows valid result without committing.
    const preview = store.previewBatch({
      expected_revision: store.getRevision(),
      operations: [
        {
          kind: "SwapInstance",
          instance_id: parseId("inst-btn-swap"),
          target_component_id: parseId("comp-link"),
          confirm: true,
        },
      ],
    });
    expect(preview.ok).toBe(true);
    expect(store.getRevision()).toBe(revisionBefore);

    // Confirmed swap drops the incompatible state and keeps the compatible label.
    const confirmed = store.applyBatch({
      expected_revision: store.getRevision(),
      operations: [
        {
          kind: "SwapInstance",
          instance_id: parseId("inst-btn-swap"),
          target_component_id: parseId("comp-link"),
          confirm: true,
        },
      ],
    });
    expect(confirmed.ok).toBe(true);
    const swappedInst = store.getDocument().manifest.pages[0]!.nodes[0]!;
    expect(swappedInst.component_ref?.value).toBe("comp-link");
    expect(swappedInst.overrides).toEqual({ label: "Open docs" });
    expect(swappedInst.overrides.showIcon).toBeUndefined();

    // Also incompatible variant value: Button instance with a state value Link lacks.
    const linkNoState = linkTemplate();
    linkNoState.variant_axes = [{ name: "tone", values: ["primary", "secondary"], default_value: "primary" }];
    linkNoState.variants = [
      { combination: { tone: "primary" }, properties: {} },
      { combination: { tone: "secondary" }, properties: {} },
    ];
    const doc3 = baseDoc([buttonTemplate(), linkNoState], [
      makeNode("inst-btn-v", "instance", null, {
        paint: { kind: "none" },
        component_ref: parseId("comp-btn"),
        variant: { tone: "secondary", state: "default" },
        overrides: {},
      }),
    ]);
    const plan3 = planInstanceSwap(doc3, doc3.manifest.pages[0]!.nodes[0]!, parseId("comp-link"));
    expect(plan3.ok).toBe(true);
    if (plan3.ok) {
      expect(plan3.value.requires_confirmation).toBe(true);
      expect(plan3.value.mismatches.some((m) => m.field === "variant.state")).toBe(true);
      expect(plan3.value.result_variant).toEqual({ tone: "secondary" });
    }
  });
});

describe("DS09 — Dependency graph", () => {
  it("Acceptance: changing the icon points at the button, the card and every frame that uses them", () => {
    const doc = iconDependencyDocument();
    expect(validateStrict(doc).ok).toBe(true);
    const store = new DocumentStore({ document: doc });
    const before = JSON.stringify(store.getDocument());

    const renamed = store.applyBatch({
      expected_revision: store.getRevision(),
      operations: [
        {
          kind: "UpdateComponent",
          id: parseId("comp-icon"),
          patch: { name: "Glyph" },
        },
      ],
    });
    expect(renamed.ok).toBe(true);
    const after = store.getDocument();
    expect(after.components.find((component) => component.id.value === "comp-icon")?.name).toBe("Glyph");
    for (const node of after.manifest.pages[0]!.nodes) {
      if (node.kind !== "instance") continue;
      expect(node.kind).toBe("instance");
      expect(["comp-icon", "comp-btn-ds09", "comp-card-ds09"]).toContain(node.component_ref?.value);
    }

    const report = componentImpactReport(after, parseId("comp-icon"));
    expect(report.direct_components.map((id) => id.value)).toEqual(["comp-btn-ds09"]);
    expect(report.transitive_components.map((id) => id.value)).toEqual([
      "comp-btn-ds09",
      "comp-card-ds09",
    ]);
    const cardChain = report.component_chains.find((chain) => chain.component_id.value === "comp-card-ds09");
    expect(cardChain?.chain.map((id) => id.value)).toEqual([
      "comp-icon",
      "comp-btn-ds09",
      "comp-card-ds09",
    ]);
    expect(cardChain?.edges.map((edge) => edge.via)).toEqual(["template_instance", "template_instance"]);

    const frames = report.using_frames.map((frame) => frame.frame_id.value);
    expect(frames).toEqual(
      expect.arrayContaining(["frame-section", "frame-hero", "frame-toolbar", "frame-icons"])
    );
    expect(frames).not.toContain("frame-unused");
    const hero = report.using_frames.find((frame) => frame.frame_id.value === "frame-hero");
    expect(hero?.instance_id.value).toBe("inst-card");
    expect(hero?.chain.map((id) => id.value)).toEqual(["frame-hero", "inst-card"]);
    const section = report.using_frames.find(
      (frame) => frame.frame_id.value === "frame-section" && frame.instance_id.value === "inst-card"
    );
    expect(section?.chain.map((id) => id.value)).toEqual(["frame-section", "frame-hero", "inst-card"]);

    const pageInstances = report.dependent_instances
      .filter((instance) => instance.owner === "page")
      .map((instance) => instance.instance_id.value);
    expect(pageInstances).toEqual(expect.arrayContaining(["inst-card", "inst-button", "inst-icon"]));
    expect(
      report.dependent_instances.some(
        (instance) =>
          instance.owner === "component" &&
          instance.instance_id.value === "btn-ds09-icon" &&
          instance.owner_component_id?.value === "comp-btn-ds09"
      )
    ).toBe(true);

    expect(store.undo().ok).toBe(true);
    expect(store.getDocument().components.find((component) => component.id.value === "comp-icon")?.name).toBe(
      "Icon"
    );
    expect(store.redo().ok).toBe(true);
    expect(store.getDocument().components.find((component) => component.id.value === "comp-icon")?.name).toBe(
      "Glyph"
    );
    expect(componentImpactReport(store.getDocument(), parseId("comp-icon")).using_frames.map((frame) => frame.frame_id.value)).toEqual(
      report.using_frames.map((frame) => frame.frame_id.value)
    );
    expect(JSON.stringify(store.getDocument()) === before).toBe(false);
  });

  it("Negative test: a cycle through a slot is rejected with the full ID chain and does not save", () => {
    const doc = slotCycleDocument();
    expect(validateStrict(doc).ok).toBe(true);
    const store = new DocumentStore({ document: doc });
    const revisionBefore = store.getRevision();
    const snapshot = JSON.stringify(store.getDocument());
    const closingSlot = {
      name: "content",
      node_id: parseId("comp-cycle-icon-root"),
      allowed_kinds: ["instance" as const],
      allowed_components: [parseId("comp-cycle-card")],
      min: 0,
      max: 1,
    };

    const preview = store.previewBatch({
      expected_revision: store.getRevision(),
      operations: [
        {
          kind: "UpdateComponent",
          id: parseId("comp-cycle-icon"),
          patch: { slots: [closingSlot] },
        },
      ],
    });
    expect(preview.ok).toBe(false);
    expect(store.getRevision()).toBe(revisionBefore);
    expect(JSON.stringify(store.getDocument())).toBe(snapshot);

    const rejected = store.applyBatch({
      expected_revision: store.getRevision(),
      operations: [
        {
          kind: "UpdateComponent",
          id: parseId("comp-cycle-icon"),
          patch: { slots: [closingSlot] },
        },
      ],
    });
    expect(rejected.ok).toBe(false);
    if (!rejected.ok) {
      expect(rejected.error.code).toBe("VALIDATION");
      expect(rejected.error.message).toContain(
        "component cycle: comp-cycle-icon -> comp-cycle-card -> comp-cycle-btn -> comp-cycle-icon"
      );
      expect(rejected.error.message).toContain(
        "comp-cycle-icon -[slot 'content' allowed_components]-> comp-cycle-card"
      );
      expect(rejected.error.message).toContain(
        "comp-cycle-card -[slot 'content' allowed_components]-> comp-cycle-btn"
      );
      expect(rejected.error.message).toContain(
        "comp-cycle-btn -[slot 'content' allowed_components]-> comp-cycle-icon"
      );
      const details = rejected.error.details as { chain?: string[] };
      expect(details.chain).toEqual([
        "comp-cycle-icon",
        "comp-cycle-card",
        "comp-cycle-btn",
        "comp-cycle-icon",
      ]);
    }
    expect(store.getRevision()).toBe(revisionBefore);
    expect(JSON.stringify(store.getDocument())).toBe(snapshot);
    expect(store.getDocument().components.find((component) => component.id.value === "comp-cycle-icon")?.slots).toBeUndefined();
  });
});

describe("DS07 stage 3: nested override targets for the UI", () => {
  it("lists every nested instance by stable-ID path with its typed properties; duplicate names stay distinguishable", () => {
    const doc = baseDoc([buttonTemplate(), cardWithButtonsTemplate()], []);
    const card = doc.components.find((c) => c.id.value === "comp-card-buttons")!;
    const targets = listNestedOverrideTargets(card, doc.components);
    expect(targets.map((t) => t.path.map((p) => p.value).join("/"))).toEqual(["card-btn-1", "card-btn-2"]);
    expect(targets.map((t) => t.path_names)).toEqual([["Button"], ["Button"]]);
    expect(targets[1]!.fields.map((f) => f.full_key)).toEqual(
      (buttonTemplate().properties ?? []).map((p) => `card-btn-2/${p.name}`)
    );
    // Every listed key is accepted by the same validator the command API uses.
    for (const t of targets) {
      for (const f of t.fields) {
        const value = f.type === "boolean" ? true : f.type === "select" ? f.options![0]! : "x";
        expect(validateOverrideEntry(card, f.full_key, value, [], doc.components).ok).toBe(true);
      }
    }
  });

  it("recurses through nested components and stops at a component cycle", () => {
    const doc = iconDependencyDocument();
    const card = doc.components.find((c) => c.id.value === "comp-card-ds09")!;
    const targets = listNestedOverrideTargets(card, doc.components);
    expect(targets.map((t) => t.path.map((p) => p.value).join("/"))).toEqual([
      "card-ds09-btn",
      "card-ds09-btn/btn-ds09-icon",
    ]);
    const selfRef = { ...card, nodes: card.nodes.map((n) => (n.kind === "instance" ? { ...n, component_ref: card.id } : n)) };
    expect(listNestedOverrideTargets(selfRef, [selfRef])).toEqual([]);
  });
});
