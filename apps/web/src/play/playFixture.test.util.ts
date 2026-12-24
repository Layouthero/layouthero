// Fake brief for the prototype-preview tests: four screens, a cycle (home <-> detail) and one
// transition of each blocked kind. All names are invented.
import { createEmptyBrief, type BriefDocument, type BriefScreen } from "@layouthero/core";

function screen(id: string, name: string, frameId: string | null): BriefScreen {
  return {
    id,
    name,
    flowId: "flow-1",
    requirementId: "req-1",
    frameId,
    states: [{ id: `${id}-ready`, name: "Gotowy", critical: false, required: true }],
  };
}

export function playBrief(frames: { home: string | null; detail: string | null; ghost: string | null; noFrame?: null }): BriefDocument {
  const brief = createEmptyBrief("Test podglądu");
  const screens = [
    screen("scr-home", "Lista", frames.home),
    screen("scr-detail", "Szczegóły", frames.detail),
    screen("scr-ghost", "Usunięty", frames.ghost),
    screen("scr-none", "Bez ramki", null),
  ];
  const action = (id: string, from: string, to: string, text: string) => ({
    id,
    from,
    to,
    action: text,
    requirementId: "req-1",
    critical: false,
  });
  return {
    ...brief,
    flows: [{ id: "flow-1", title: "Przepływ", requirementIds: ["req-1"], screenIds: screens.map((entry) => entry.id) }],
    screens,
    actions: [
      action("act-open", "scr-home-ready", "scr-detail-ready", "Otwórz szczegóły"),
      action("act-back", "scr-detail-ready", "scr-home-ready", "Wróć do listy"),
      action("act-ghost", "scr-home-ready", "scr-ghost-ready", "Idź do usuniętego"),
      action("act-none", "scr-home-ready", "scr-none-ready", "Idź do ekranu bez ramki"),
      action("act-dangling", "scr-home-ready", "st-nie-ma", "Transition into nothing"),
    ],
  };
}

import { parseId, type Document, type Node } from "@layouthero/core";

function frameNode(id: string, name: string): Node {
  return {
    id: parseId(id), kind: "frame", name, parent_id: null, children: [], visible: true, locked: false,
    geometry: { x: 0, y: 0, width: 200, height: 120, rotation: 0 },
    layout: { kind: "none" }, size_mode: ["fixed", "fixed"], min: [0, 0], max: [1000, 1000],
    paint: { kind: "none" }, asset_ref: null, component_ref: null, overrides: {}, semantic_role: null, text: null,
  } as unknown as Node;
}

/** Document with one page and the named root frames (for tests that never render pixels). */
export function playDocument(frames: readonly { id: string; name: string }[]): Document {
  const nodes = frames.map((frame) => frameNode(frame.id, frame.name));
  return {
    manifest: {
      format_version: 1, document_id: parseId("doc-1"), project_id: parseId("proj-1"), title: "T",
      created_at: "2026-12-17T00:00:00Z", updated_at: "2026-12-17T00:00:00Z",
      pages: [{ id: parseId("p1"), name: "Strona", nodes, ordered_root_ids: nodes.map((n) => n.id) }],
      active_branch: null, revision: 1,
    },
    tokens: [], components: [],
  } as unknown as Document;
}
