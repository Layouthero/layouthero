import { mkdirSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { describe, expect, it } from "vitest";
import {
  DocumentStore,
  parseId,
  diagnoseDocumentComponents,
  planInstanceSwap,
  resolveInstance,
  resolveInstanceSlots,
  resolveNestedInstances,
  componentImpactReport,
  validateComponents,
  type ComponentProperty,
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

const EVIDENCE_DIR = process.env.DS_EVIDENCE_DIR;

function writeEvidence(card: string, file: string, content: string): void {
  if (!EVIDENCE_DIR) return;
  const dir = join(EVIDENCE_DIR, card);
  mkdirSync(dir, { recursive: true });
  writeFileSync(join(dir, file), content, "utf8");
}

describe("DS component evidence artifacts (generated only when DS_EVIDENCE_DIR is set)", () => {
  it("DS05 schema test report: properties, defaults, overrides and invalid type probe", () => {
    const doc = baseDoc([buttonTemplate()], [
      makeNode("inst-btn-1", "instance", null, {
        name: "Button Instance",
        paint: { kind: "none" },
        component_ref: parseId("comp-btn"),
      }),
    ]);
    const store = new DocumentStore({ document: doc });
    store.applyBatch({
      expected_revision: store.getRevision(),
      operations: [
        { kind: "SetOverride", instance_id: parseId("inst-btn-1"), key: "showIcon", value: false },
        { kind: "SetOverride", instance_id: parseId("inst-btn-1"), key: "label", value: "Send invoice" },
        { kind: "SetOverride", instance_id: parseId("inst-btn-1"), key: "tone", value: "secondary" },
      ],
    });
    const instance = store.getDocument().manifest.pages[0]!.nodes[0]!;
    const resolved = resolveInstance(store.getDocument(), instance, "light");
    const resolvedAfterReset = (() => {
      store.undo();
      const inst = store.getDocument().manifest.pages[0]!.nodes[0]!;
      const r = resolveInstance(store.getDocument(), inst, "light");
      store.redo();
      return r;
    })();

    const invalidCases: Array<{ label: string; property: ComponentProperty; message: string }> = [];
    for (const [label, prop] of [
      ["boolean default wrong type", { name: "flag", type: "boolean", default: "yes" }],
      ["select default outside options", { name: "tone", type: "select", default: "ghost", options: ["primary"] }],
      ["select without options", { name: "tone", type: "select", default: "primary" }],
      ["unknown target path", { name: "ghost", type: "text", default: "x", target: "missing-node.paint" }],
    ] as Array<[string, ComponentProperty]>) {
      const custom = buttonTemplate();
      custom.properties = [prop];
      const res = validateComponents([custom], []);
      invalidCases.push({ label, property: prop, message: res.ok ? "" : res.message });
    }

    const artifact = {
      card: "DS05",
      fixture: "Button component with showIcon boolean, label text and tone select properties",
      properties: buttonTemplate().properties,
      instance_component_ref: instance.component_ref?.value ?? null,
      instance_kind: instance.kind,
      resolved_property_values: resolved.property_values,
      resolved_nodes: resolved.resolved_nodes.map((n) => ({
        template_node_id: n.template_node_id.value,
        visible: n.node.visible,
        characters: n.node.text?.characters ?? null,
        effective_paint: n.effective_paint,
        overridden_keys: n.overridden_keys,
      })),
      after_undo_property_values: resolvedAfterReset.property_values,
      schema_rejections: invalidCases,
      negative_probe: {
        input: { key: "showIcon", value: "no" },
        expected: "INVALID_OVERRIDE, document unchanged, valid previous value kept",
        actual: "ds-components.test.ts asserts INVALID_OVERRIDE and unchanged revision/document",
      },
    };
    writeEvidence("DS05", "schema-report.json", `${JSON.stringify(artifact, null, 2)}\n`);
    expect(instance.kind).toBe("instance");
    expect(instance.component_ref?.value).toBe("comp-btn");
    expect(resolved.property_values).toMatchObject({ showIcon: false, label: "Send invoice" });
    expect(invalidCases.every((c) => c.message.length > 0)).toBe(true);
  });

  it("DS06 instance-tree report: fallback, form fill, reset and rejected own-parent insertion", () => {
    const cardInst = makeNode("inst-card-1", "instance", null, {
      name: "Card Instance",
      paint: { kind: "none" },
      component_ref: parseId("comp-card"),
    });
    const doc = baseDoc([buttonTemplate(), cardTemplate()], [cardInst]);
    const store = new DocumentStore({ document: doc });
    const treeOf = (docNow: ReturnType<DocumentStore["getDocument"]>) =>
      docNow.manifest.pages[0]!.nodes
        .filter((n) => n.id.value === "inst-card-1" || n.parent_id?.value === "inst-card-1" || n.parent_id?.value === "form-root")
        .map((n) => ({
          id: n.id.value,
          kind: n.kind,
          name: n.name,
          parent_id: n.parent_id?.value ?? null,
          children: n.children.map((c) => c.value),
        }));
    const snapshot = (label: string) => {
      const inst = store.getDocument().manifest.pages[0]!.nodes.find((n) => n.id.value === "inst-card-1")!;
      const slots = resolveInstanceSlots(store.getDocument(), inst);
      return {
        label,
        instance_tree: treeOf(store.getDocument()),
        slot: slots.slots[0]
          ? {
              name: slots.slots[0]!.name,
              host_node_id: slots.slots[0]!.host_node_id.value,
              fallback_template_node_ids: slots.slots[0]!.fallback_template_node_ids.map((i) => i.value),
              fill_node_ids: slots.slots[0]!.fill_node_ids.map((i) => i.value),
              effective_node_ids: slots.slots[0]!.effective_node_ids.map((i) => i.value),
              using_fallback: slots.slots[0]!.using_fallback,
            }
          : null,
      };
    };
    const states = [snapshot("fallback example")];
    store.applyBatch({
      expected_revision: store.getRevision(),
      operations: [
        {
          kind: "CreateNode",
          node: makeNode("form-root", "frame", "inst-card-1", { name: "Form" }),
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
    states.push(snapshot("filled with form"));
    store.applyBatch({
      expected_revision: store.getRevision(),
      operations: [{ kind: "DeleteNode", id: parseId("form-root") }],
    });
    states.push(snapshot("reset to fallback example"));

    // Negative probe: own parent insertion.
    const hostInst = makeNode("inst-card-2", "instance", "card-host", {
      paint: { kind: "none" },
      component_ref: parseId("comp-card"),
    });
    const host = makeNode("card-host", "frame", null, {
      children: [parseId("inst-card-2")],
    });
    const hostDoc = baseDoc([buttonTemplate(), cardTemplate()], [host, hostInst]);
    const hostStore = new DocumentStore({ document: hostDoc });
    const move = hostStore.applyBatch({
      expected_revision: hostStore.getRevision(),
      operations: [{ kind: "MoveNode", id: parseId("card-host"), parent_id: parseId("inst-card-2") }],
    });
    const artifact = {
      card: "DS06",
      fixture: "Card slot 'content' with fallback example title/text; form fill created via CreateNode",
      slot_definition: cardTemplate().slots,
      states,
      negative_probe: {
        input: { kind: "MoveNode", id: "card-host", parent_id: "inst-card-2" },
        expected: "SLOT_VIOLATION with full chain, document unchanged",
        actual: move.ok
          ? { ok: true }
          : {
              ok: false,
              code: move.error.code,
              message: move.error.message,
              details: move.error.details,
              revision_unchanged: hostStore.getRevision() === hostDoc.manifest.revision,
            },
      },
    };
    writeEvidence("DS06", "instance-tree.json", `${JSON.stringify(artifact, null, 2)}\n`);
    expect(states[0]!.slot?.using_fallback).toBe(true);
    expect(states[1]!.slot?.using_fallback).toBe(false);
    expect(states[2]!.slot?.using_fallback).toBe(true);
    expect(move.ok).toBe(false);
  });

  it("DS07 duplicate-name nested override report and orphaned override after source change", () => {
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
    const doc = baseDoc([buttonTemplate(), cardWithButtonsTemplate()], [card1, card2]);
    const store = new DocumentStore({ document: doc });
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
    });
    const labelOf = (
      tree: ReturnType<typeof resolveNestedInstances>,
      path: string
    ): string | null => {
      const target = tree.nested.find((n) => n.path.map((p) => p.value).join("/") === path);
      return target?.resolved_nodes.find((n) => n.template_node_id.value === "btn-label")?.node.text
        ?.characters ?? null;
    };
    const summarize = (label: string, docNow: ReturnType<DocumentStore["getDocument"]>) => {
      const instances = docNow.manifest.pages[0]!.nodes.filter(
        (n) => n.id.value === "inst-card-1" || n.id.value === "inst-card-2"
      );
      return {
        label,
        cards: instances.map((inst) => {
          const tree = resolveNestedInstances(docNow, inst, "light");
          return {
            instance_id: inst.id.value,
            overrides: inst.overrides,
            buttons: tree.nested.map((n) => ({
              path: n.path.map((p) => p.value).join("/"),
              template_node_id: n.template_node_id.value,
              label: labelOf(tree, n.path.map((p) => p.value).join("/")),
              property_values: n.property_values,
              variant: n.variant,
            })),
          };
        }),
      };
    };
    const beforeChange = summarize(
      "after inst-card-2 card-btn-2/label override",
      store.getDocument()
    );
    const templateNodes = cardWithButtonsTemplate().nodes
      .filter((n) => n.kind === "instance")
      .map((n) => ({ id: n.id.value, name: n.name, component_ref: n.component_ref?.value ?? null }));
    store.applyBatch({
      expected_revision: store.getRevision(),
      operations: [
        {
          kind: "UpdateComponent",
          id: parseId("comp-card-buttons"),
          patch: {
            node_patches: [{ id: parseId("card-btn-2"), patch: { component_ref: null } }],
          },
        },
      ],
    });
    const afterDoc = store.getDocument();
    const inst2 = afterDoc.manifest.pages[0]!.nodes.find((n) => n.id.value === "inst-card-2")!;
    const orphanedDiagnostics = resolveInstance(afterDoc, inst2, "light").diagnostics.filter(
      (d) => d.code === "orphaned_override"
    );
    const artifact = {
      card: "DS07",
      fixture: "CardWithButtons with two nested Button instances both named 'Button' (ids card-btn-1, card-btn-2)",
      template_nested_instances: templateNodes,
      override_key: "card-btn-2/label",
      before_source_change: beforeChange,
      source_change: {
        operation: "UpdateComponent comp-card-buttons node_patches card-btn-2.component_ref = null",
      },
      orphaned_override: orphanedDiagnostics,
      diagnose_document_components_orphaned: diagnoseDocumentComponents(afterDoc)
        .filter((d) => d.code === "orphaned_override")
        .map((d) => ({ code: d.code, key: d.key, node_id: d.node_id?.value ?? null, message: d.message })),
    };
    writeEvidence("DS07", "nested-tree-report.json", `${JSON.stringify(artifact, null, 2)}\n`);
    const cards = beforeChange.cards;
    expect(cards[0]!.buttons.map((b) => b.label)).toEqual(["Continue", "Continue"]);
    expect(cards[1]!.buttons.map((b) => b.label)).toEqual(["Continue", "Pay invoice"]);
    expect(orphanedDiagnostics[0]?.key).toBe("card-btn-2/label");
  });

  it("DS08 swap preview diff for compatible and incompatible state", () => {
    const compatibleDoc = baseDoc([buttonTemplate(), linkTemplate()], [
      makeNode("inst-btn-swap", "instance", null, {
        name: "CTA",
        paint: { kind: "none" },
        component_ref: parseId("comp-btn"),
        variant: { tone: "secondary", state: "default" },
        overrides: { label: "Open docs" },
      }),
    ]);
    const compatiblePlan = planInstanceSwap(
      compatibleDoc,
      compatibleDoc.manifest.pages[0]!.nodes[0]!,
      parseId("comp-link")
    );
    const incompatibleDoc = baseDoc([buttonTemplate(), linkTemplate()], [
      makeNode("inst-btn-swap", "instance", null, {
        name: "CTA",
        paint: { kind: "none" },
        component_ref: parseId("comp-btn"),
        variant: { tone: "secondary", state: "default" },
        overrides: { label: "Open docs", showIcon: false },
      }),
    ]);
    const store = new DocumentStore({ document: incompatibleDoc });
    const incompatiblePlan = planInstanceSwap(
      store.getDocument(),
      store.getDocument().manifest.pages[0]!.nodes[0]!,
      parseId("comp-link")
    );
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
    const after = store.getDocument().manifest.pages[0]!.nodes[0]!;
    const artifact = {
      card: "DS08",
      fixture: "Button instance (label 'Open docs', variant tone=secondary/state=default) swapped to Link",
      compatible_plan: compatiblePlan.ok ? compatiblePlan.value : compatiblePlan,
      incompatible_plan: incompatiblePlan.ok ? incompatiblePlan.value : incompatiblePlan,
      incompatible_without_confirmation: rejected.ok
        ? { ok: true }
        : {
            ok: false,
            code: rejected.error.code,
            message: rejected.error.message,
            details: rejected.error.details,
          },
      preview_with_confirmation: preview.ok
        ? { ok: true, valid: preview.value.valid, diff: preview.value.diff }
        : { ok: false, error: preview.error.message },
      confirmed_swap: confirmed.ok
        ? {
            ok: true,
            component_ref: after.component_ref?.value ?? null,
            variant: after.variant ?? null,
            overrides: after.overrides,
          }
        : { ok: false, error: confirmed.error.message },
    };
    writeEvidence("DS08", "swap-preview.json", `${JSON.stringify(artifact, null, 2)}\n`);
    expect(compatiblePlan.ok && compatiblePlan.value.requires_confirmation).toBe(false);
    expect(incompatiblePlan.ok && incompatiblePlan.value.requires_confirmation).toBe(true);
    expect(rejected.ok).toBe(false);
    expect(confirmed.ok).toBe(true);
    expect(after.component_ref?.value).toBe("comp-link");
    expect(after.overrides).toEqual({ label: "Open docs" });
  });

  it("DS09 impact report: icon change lists button, card, using frames, and a rejected slot cycle", () => {
    const doc = iconDependencyDocument();
    const store = new DocumentStore({ document: doc });
    const renamed = store.applyBatch({
      expected_revision: store.getRevision(),
      operations: [{ kind: "UpdateComponent", id: parseId("comp-icon"), patch: { name: "Glyph" } }],
    });
    const report = componentImpactReport(store.getDocument(), parseId("comp-icon"));
    const cycleStore = new DocumentStore({ document: slotCycleDocument() });
    const snapshot = JSON.stringify(cycleStore.getDocument());
    const rejected = cycleStore.applyBatch({
      expected_revision: cycleStore.getRevision(),
      operations: [
        {
          kind: "UpdateComponent",
          id: parseId("comp-cycle-icon"),
          patch: {
            slots: [
              {
                name: "content",
                node_id: parseId("comp-cycle-icon-root"),
                allowed_kinds: ["instance"],
                allowed_components: [parseId("comp-cycle-card")],
                min: 0,
                max: 1,
              },
            ],
          },
        },
      ],
    });
    const artifact = {
      card: "DS09",
      fixture:
        "Icon nested in Button nested in Card. Page frames: section>hero>card, toolbar>button, icons>icon, unused.",
      icon_renamed: renamed.ok,
      icon_name: store.getDocument().components.find((component) => component.id.value === "comp-icon")?.name ?? null,
      impact: {
        component_id: report.component_id.value,
        direct_components: report.direct_components.map((id) => id.value),
        transitive_components: report.transitive_components.map((id) => id.value),
        component_chains: report.component_chains.map((chain) => ({
          component_id: chain.component_id.value,
          chain: chain.chain.map((id) => id.value),
          edges: chain.edges.map((edge) => ({
            from: edge.from.value,
            to: edge.to.value,
            via: edge.via,
            node_id: edge.node_id?.value ?? null,
          })),
        })),
        dependent_instances: report.dependent_instances.map((instance) => ({
          instance_id: instance.instance_id.value,
          component_id: instance.component_id?.value ?? null,
          owner: instance.owner,
          page_id: instance.page_id?.value ?? null,
          owner_component_id: instance.owner_component_id?.value ?? null,
          path: instance.path.map((id) => id.value),
        })),
        using_frames: report.using_frames.map((frame) => ({
          frame_id: frame.frame_id.value,
          instance_id: frame.instance_id.value,
          chain: frame.chain.map((id) => id.value),
        })),
      },
      negative_probe: rejected.ok
        ? { ok: true }
        : {
            ok: false,
            code: rejected.error.code,
            message: rejected.error.message,
            details: rejected.error.details,
            document_unchanged: JSON.stringify(cycleStore.getDocument()) === snapshot,
          },
    };
    writeEvidence("DS09", "impact-report.json", `${JSON.stringify(artifact, null, 2)}\n`);
    expect(renamed.ok).toBe(true);
    expect(report.direct_components.map((id) => id.value)).toEqual(["comp-btn-ds09"]);
    expect(report.transitive_components.map((id) => id.value)).toContain("comp-card-ds09");
    expect(report.using_frames.map((frame) => frame.frame_id.value)).toEqual(
      expect.arrayContaining(["frame-section", "frame-hero", "frame-toolbar", "frame-icons"])
    );
    expect(rejected.ok).toBe(false);
    if (!rejected.ok) {
      expect(rejected.error.message).toContain("comp-cycle-icon -> comp-cycle-card -> comp-cycle-btn -> comp-cycle-icon");
    }
  });
});
