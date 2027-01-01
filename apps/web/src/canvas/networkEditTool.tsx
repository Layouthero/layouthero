// ED30: on-canvas editing of a vector network, built like pathEditTool.tsx. CanvasViewport forwards
// pointer and key events while the Select tool is active and renders `overlay`. A drag is a draft in
// the hook and lands as ONE UpdateNode batch on release: one undo step per edit. The selected part
// lives in networkSelection.ts, so the inspector lists and the canvas show the same one.

import * as React from "react";
import { shownPage } from "./drawnRange.ts";
import { moveNetworkVertex, type Node, type Vec2, type VectorNetwork } from "@layouthero/core";
import { useI18n } from "../i18n/index.ts";
import { isFlagOn } from "../rollout/flags.ts";
import { screenToWorld, worldToScreen } from "./camera.ts";
import { drawSnapTargets, eventSnapState, renderGuideLines, snapDrawPoint } from "./drawSnap.tsx";
import { createKeyStep } from "./keyStep.ts";
import { buildNetworkCommand, isPlain, worldOrigin } from "./networkCommand.ts";
import {
  hasNetwork,
  hitEdge,
  hitRegion,
  hitVertex,
  loopOf,
  removeEdge,
  removeVertex,
  setRegionFilled,
  shiftNetwork,
  splitEdge,
  vertexById,
} from "./networkEdit.ts";
import { getNetworkPart, setNetworkPart, useNetworkPart, type NetworkPart } from "./networkSelection.ts";
import { EDIT_HIT_RADIUS_PX, EDIT_SEGMENT_TOLERANCE_PX } from "./pathEdit.ts";
import type { PathEditOptions, PathEditTool } from "./pathEditTool.tsx";

/** A network keeps its own editor: it has no point bar, and a press elsewhere falls through to the canvas. */
type NetworkEditOptions = Omit<PathEditOptions, "onClickOutside">;
import { PEN_DRAG_THRESHOLD_PX } from "./penPath.ts";
import type { SnapGuide } from "./snap.ts";
import { cloneSurface } from "./surfaceEdit.ts";
import { getNudgeSnapshot } from "../preferences.ts";

type PointerLike = Parameters<PathEditTool["onPointerDown"]>[0];
type PartKind = NetworkPart["kind"];

export interface NetworkEditTool extends Omit<PathEditTool, "bar"> {
  /** Double-click while editing: a new vertex on the edge under the pointer. True when consumed. */
  onDoubleClick: (event: PointerLike) => boolean;
}

interface Drag {
  vertexId: string;
  startClientX: number;
  startClientY: number;
  start: Vec2;
  pointer: Vec2;
  moved: boolean;
  node: Node;
}

/** What a drag works from: the network and the box it is counted in. */
const drawnAs = (node: Node): string => JSON.stringify([node.surface?.network, node.geometry]);

const PART_LABEL = { vertex: "networkEdit.report.vertex", edge: "networkEdit.report.edge", region: "networkEdit.report.region" } as const;

function partsOf(network: VectorNetwork, kind: PartKind): string[] {
  const list = kind === "vertex" ? network.vertices : kind === "edge" ? network.edges : network.regions;
  return list.map((item) => item.id);
}

export function useNetworkEdit(options: NetworkEditOptions): NetworkEditTool {
  const { t } = useI18n();
  const [editingId, setEditingId] = React.useState<string | null>(null);
  const [draft, setDraftState] = React.useState<VectorNetwork | null>(null);
  const [guides, setGuides] = React.useState<SnapGuide[]>([]);
  const part = useNetworkPart();
  const editingRef = React.useRef<string | null>(null);
  const draftRef = React.useRef<VectorNetwork | null>(null);
  const dragRef = React.useRef<Drag | null>(null);
  const optionsRef = React.useRef(options);
  optionsRef.current = options;
  const tRef = React.useRef(t);
  tRef.current = t;

  const setDraft = (next: VectorNetwork | null) => {
    draftRef.current = next;
    setDraftState(next);
  };

  const editableIn = (o: NetworkEditOptions, node: Node): boolean =>
    // A layer that also holds curves is edited by the path tool, as before.
    o.page !== null && hasNetwork(node) && (node.surface?.curves?.length ?? 0) === 0 && isPlain(shownPage(o.document, o.page, o.sceneNodes), node) && isFlagOn("paint.network");

  const modelOf = (o: NetworkEditOptions, id: string | null): { node: Node; world: VectorNetwork } | null => {
    const node = id ? o.page?.nodes.find((item) => item.id.value === id) : undefined;
    if (!node || !hasNetwork(node)) return null;
    const origin = worldOrigin(node, o.sceneNodes);
    return { node, world: shiftNetwork(node.surface!.network!, origin.x, origin.y) };
  };
  const current = modelOf(options, editingId);
  const currentRef = React.useRef(current);
  currentRef.current = current;

  /** The selected part of the edited network, or null when it no longer exists. */
  const selectedPart = (): NetworkPart | null => {
    const cur = currentRef.current;
    const selected = getNetworkPart();
    if (!cur || !selected || selected.nodeId !== cur.node.id.value) return null;
    return partsOf(cur.world, selected.kind).includes(selected.id) ? selected : null;
  };

  const exit = React.useCallback(() => {
    if (editingRef.current === null) return;
    editingRef.current = null;
    dragRef.current = null;
    setEditingId(null);
    setDraft(null);
    setGuides([]);
    setNetworkPart(null);
    optionsRef.current.report(tRef.current("networkEdit.report.exit"));
  }, []);

  const enter = React.useCallback((nodeId: string): boolean => {
    const o = optionsRef.current;
    if (editingRef.current === nodeId) return true;
    const node = o.page?.nodes.find((item) => item.id.value === nodeId);
    if (!node || !hasNetwork(node)) return false;
    if (!editableIn(o, node)) {
      o.report(tRef.current(isFlagOn("paint.network") ? "networkEdit.report.unsupported" : "rollout.flagOff.paintNetwork"));
      return false;
    }
    editingRef.current = nodeId;
    dragRef.current = null;
    setEditingId(nodeId);
    setDraft(null);
    if (!(o.selection.length === 1 && o.selection[0] === nodeId)) o.onSelectionChange([nodeId]);
    const { vertices, edges, regions } = node.surface!.network!;
    o.report(tRef.current("networkEdit.report.enter", { vertices: vertices.length, edges: edges.length, regions: regions.length }));
    return true;
  }, []);

  // Leaving the Select tool, losing the selection or losing the network ends edit mode.
  React.useEffect(() => {
    if (editingRef.current === null) return;
    const node = options.page?.nodes.find((item) => item.id.value === editingRef.current);
    if (!options.enabled || !options.selection.includes(editingRef.current) || !node || !editableIn(options, node)) exit();
  }, [options.enabled, options.selection, options.page, exit]);

  const worldOf = (event: PointerLike): Vec2 => {
    const rect = event.currentTarget.getBoundingClientRect();
    return screenToWorld(optionsRef.current.camera, event.clientX - rect.left, event.clientY - rect.top);
  };

  const [keyStep] = React.useState(createKeyStep);
  /** `key` names what an arrow moves, so that a held one is one step of undo. */
  const commit = (world: VectorNetwork, message: (revision: number) => string, key?: { of: string; held: boolean }): boolean => {
    const o = optionsRef.current;
    const cur = currentRef.current;
    if (!cur || !o.page) return false;
    const built = buildNetworkCommand(o.document, o.page, o.sceneNodes, cur.node, cloneSurface(cur.node.surface), world);
    if (!built.ok) {
      o.report(built.message);
      return false;
    }
    const preview = o.onPreview?.(built.batch);
    if (preview && !preview.ok) {
      o.report(preview.error.message);
      return false;
    }
    const applied = key ? keyStep.apply(key.of, key.held, built.batch, o.onCommand)! : o.onCommand(built.batch);
    if (!applied.ok) {
      o.report(applied.error.message);
      return false;
    }
    o.report(message(applied.value.revision));
    return true;
  };

  const select = (kind: PartKind, id: string) => {
    const cur = currentRef.current;
    if (!cur) return;
    setNetworkPart({ nodeId: cur.node.id.value, kind, id });
    const ids = partsOf(cur.world, kind);
    const region = kind === "region" ? cur.world.regions.find((item) => item.id === id) : undefined;
    const state = region ? ` ${tRef.current(region.open ? "surface.vector.regionEmpty" : "surface.vector.regionFilled")}.` : "";
    optionsRef.current.report(tRef.current(PART_LABEL[kind], { id, n: ids.indexOf(id) + 1, total: ids.length }) + state);
  };

  const insertOn = (edgeId: string, point: Vec2) => {
    const cur = currentRef.current;
    const split = cur && splitEdge(cur.world, edgeId, point);
    if (!cur || !split) return;
    if (commit(split.network, (revision) => tRef.current("networkEdit.report.inserted", { id: split.vertexId, revision }))) {
      setNetworkPart({ nodeId: cur.node.id.value, kind: "vertex", id: split.vertexId });
    }
  };

  const moveVertex = (world: VectorNetwork, id: string, key?: { of: string; held: boolean }) => {
    commit(world, (revision) => tRef.current("networkEdit.report.moved", { id, revision }), key);
  };

  const setFill = (id: string, filled: boolean) => {
    const cur = currentRef.current;
    if (!cur) return;
    const next = setRegionFilled(cur.world, id, filled);
    if (!next) optionsRef.current.report(tRef.current("surface.vector.regionNotClosed"));
    else commit(next, (revision) => tRef.current(filled ? "networkEdit.report.filled" : "networkEdit.report.cleared", { id, revision }));
  };

  const remove = (selected: NetworkPart) => {
    const cur = currentRef.current;
    if (!cur) return;
    if (selected.kind === "region") {
      setFill(selected.id, false);
      return;
    }
    const next = selected.kind === "edge" ? removeEdge(cur.world, selected.id) : removeVertex(cur.world, selected.id);
    if (!next) {
      optionsRef.current.report(tRef.current("surface.vector.lastEdge"));
      return;
    }
    const key = selected.kind === "edge" ? "networkEdit.report.deletedEdge" : "networkEdit.report.deletedVertex";
    if (commit(next, (revision) => tRef.current(key, { id: selected.id, revision }))) setNetworkPart(null);
  };

  const onPointerDown: NetworkEditTool["onPointerDown"] = (event) => {
    const cur = currentRef.current;
    if (editingRef.current === null || !cur) return false;
    const zoom = optionsRef.current.camera.zoom;
    const point = worldOf(event);
    const vertexId = hitVertex(cur.world, point, EDIT_HIT_RADIUS_PX / zoom);
    if (vertexId) {
      select("vertex", vertexId);
      const at = vertexById(cur.world, vertexId)!;
      dragRef.current = { vertexId, node: cur.node, startClientX: event.clientX, startClientY: event.clientY, start: { x: at.x, y: at.y }, pointer: point, moved: false };
      return true;
    }
    const edge = hitEdge(cur.world, point, EDIT_SEGMENT_TOLERANCE_PX / zoom);
    if (edge) {
      select("edge", edge.id);
      return true;
    }
    const region = hitRegion(cur.world, point);
    if (region) {
      select("region", region);
      return true;
    }
    exit();
    return false;
  };

  const dropDrag = (message: "pathEdit.report.cancelled" | "pathEdit.report.changed") => {
    dragRef.current = null;
    setDraft(null);
    setGuides([]);
    optionsRef.current.report(tRef.current(message));
  };

  /** As in the path tool: letting go after someone else changed the network would write the old one over it. */
  const dropIfChanged = (drag: Drag, node: Node): boolean => {
    if (drag.node === node) return false;
    if (drawnAs(drag.node) === drawnAs(node)) {
      drag.node = node;
      return false;
    }
    dropDrag("pathEdit.report.changed");
    return true;
  };

  const onPointerMove: NetworkEditTool["onPointerMove"] = (event) => {
    const drag = dragRef.current;
    const cur = currentRef.current;
    if (!drag || !cur || event.buttons === 0) return false;
    if (dropIfChanged(drag, cur.node)) return true;
    if (!drag.moved && Math.hypot(event.clientX - drag.startClientX, event.clientY - drag.startClientY) < PEN_DRAG_THRESHOLD_PX) return true;
    drag.moved = true;
    const o = optionsRef.current;
    const raw = worldOf(event);
    const neighbour = cur.world.edges.find((edge) => edge.a === drag.vertexId || edge.b === drag.vertexId);
    const snapped = snapDrawPoint(
      { x: drag.start.x + raw.x - drag.pointer.x, y: drag.start.y + raw.y - drag.pointer.y },
      {
        targets: drawSnapTargets(o.page, o.sceneNodes, o.snapEnabled, [cur.node.id.value]),
        zoom: o.camera.zoom,
        pixelSnap: o.pixelSnap,
        origin: neighbour ? vertexById(cur.world, neighbour.a === drag.vertexId ? neighbour.b : neighbour.a) : null,
        ...eventSnapState(event),
      },
    );
    setGuides(snapped.guides);
    setDraft(moveNetworkVertex(cur.world, drag.vertexId, snapped.point.x, snapped.point.y));
    return true;
  };

  const onPointerUp: NetworkEditTool["onPointerUp"] = () => {
    const drag = dragRef.current;
    if (!drag) return false;
    if (currentRef.current && dropIfChanged(drag, currentRef.current.node)) return true;
    const next = draftRef.current;
    dragRef.current = null;
    setGuides([]);
    setDraft(null);
    if (drag.moved && next) moveVertex(next, drag.vertexId);
    return true;
  };

  const onPointerCancel: NetworkEditTool["onPointerCancel"] = () => {
    if (dragRef.current) dropDrag("pathEdit.report.cancelled");
  };

  const onDoubleClick: NetworkEditTool["onDoubleClick"] = (event) => {
    const cur = currentRef.current;
    if (editingRef.current === null || !cur) return false;
    const zoom = optionsRef.current.camera.zoom;
    const point = worldOf(event);
    if (hitVertex(cur.world, point, EDIT_HIT_RADIUS_PX / zoom)) return true;
    const edge = hitEdge(cur.world, point, EDIT_SEGMENT_TOLERANCE_PX / zoom);
    if (edge) insertOn(edge.id, edge.point);
    return true;
  };

  const onKeyDown: NetworkEditTool["onKeyDown"] = (event) => {
    const o = optionsRef.current;
    const consume = () => {
      event.preventDefault();
      event.stopPropagation();
      return true;
    };
    if (editingRef.current === null) {
      // Enter on a selected network enters edit mode.
      if (event.key !== "Enter" || event.ctrlKey || event.metaKey || event.altKey || !o.enabled || o.selection.length !== 1) return false;
      const node = o.page?.nodes.find((item) => item.id.value === o.selection[0]);
      if (!node || !hasNetwork(node)) return false;
      enter(node.id.value);
      return consume();
    }
    const cur = currentRef.current;
    if (!cur) return false;
    if (event.key === "Escape") {
      if (dragRef.current) dropDrag("pathEdit.report.cancelled");
      else exit();
      return consume();
    }
    if (event.ctrlKey || event.metaKey || event.altKey) return false;
    const selected = selectedPart();
    const cycles: Record<string, [PartKind, 1 | -1]> = {
      "]": ["vertex", 1],
      "[": ["vertex", -1],
      "}": ["edge", 1],
      "{": ["edge", -1],
      ".": ["region", 1],
      ",": ["region", -1],
    };
    const cycle = cycles[event.key];
    if (cycle) {
      const [kind, step] = cycle;
      const ids = partsOf(cur.world, kind);
      if (ids.length === 0) o.report(tRef.current("surface.vector.noRegions"));
      else {
        const index = selected?.kind === kind ? ids.indexOf(selected.id) : step > 0 ? -1 : 0;
        select(kind, ids[(index + step + ids.length) % ids.length]!);
      }
      return consume();
    }
    if (event.key === "Enter") {
      if (selected?.kind === "edge") {
        const edge = cur.world.edges.find((item) => item.id === selected.id)!;
        const a = vertexById(cur.world, edge.a);
        const b = vertexById(cur.world, edge.b);
        if (a && b) insertOn(edge.id, { x: (a.x + b.x) / 2, y: (a.y + b.y) / 2 });
      } else if (selected?.kind === "region") {
        setFill(selected.id, cur.world.regions.find((item) => item.id === selected.id)!.open);
      } else o.report(tRef.current("networkEdit.report.nothingSelected"));
      return consume();
    }
    if (event.key === "Delete" || event.key === "Backspace") {
      if (selected) remove(selected);
      else o.report(tRef.current("networkEdit.report.nothingSelected"));
      return consume();
    }
    const arrows: Record<string, [number, number]> = { ArrowLeft: [-1, 0], ArrowRight: [1, 0], ArrowUp: [0, -1], ArrowDown: [0, 1] };
    const direction = arrows[event.key];
    if (direction && selected?.kind === "vertex") {
      const amount = getNudgeSnapshot()[event.shiftKey ? "big" : "small"];
      const at = vertexById(cur.world, selected.id)!;
      moveVertex(moveNetworkVertex(cur.world, selected.id, at.x + direction[0] * amount, at.y + direction[1] * amount), selected.id, { of: `${cur.node.id.value} ${selected.id}`, held: event.repeat === true });
      return consume();
    }
    return false; // no vertex selected: the arrow keys keep nudging the layer
  };

  // The overlay also shows a part picked in the inspector before edit mode is on.
  let overlay: React.ReactNode = null;
  const shown = current ?? (part && options.selection.length === 1 && options.selection[0] === part.nodeId ? modelOf(options, part.nodeId) : null);
  if (options.enabled && shown) {
    const world = draft ?? shown.world;
    const screen = (p: Vec2) => worldToScreen(options.camera, p.x, p.y);
    const selected = part?.nodeId === shown.node.id.value ? part : null;
    const region = selected?.kind === "region" ? world.regions.find((item) => item.id === selected.id) : undefined;
    const outline = region ? loopOf(world, region.edge_ids) : null;
    overlay = (
      <svg className="lh-pen-overlay" aria-hidden="true" data-testid="network-edit-overlay">
        {region && outline ? (
          <polygon
            className="lh-network-region"
            data-region-id={region.id}
            points={outline.map((p) => `${screen(p).x},${screen(p).y}`).join(" ")}
          />
        ) : null}
        {world.edges.map((edge) => {
          const a = vertexById(world, edge.a);
          const b = vertexById(world, edge.b);
          if (!a || !b) return null;
          const isSelected = selected?.kind === "edge" ? selected.id === edge.id : Boolean(region && !outline && region.edge_ids.includes(edge.id));
          return (
            <line
              key={edge.id}
              className={isSelected ? "lh-pen-path lh-network-edge--selected" : "lh-pen-path"}
              data-edge-id={edge.id}
              data-selected={isSelected ? "true" : "false"}
              x1={screen(a).x}
              y1={screen(a).y}
              x2={screen(b).x}
              y2={screen(b).y}
            />
          );
        })}
        {current
          ? world.vertices.map((vertex) => {
              const p = screen(vertex);
              const isSelected = selected?.kind === "vertex" && selected.id === vertex.id;
              return (
                <rect
                  key={vertex.id}
                  className={isSelected ? "lh-pen-anchor lh-pen-anchor--selected" : "lh-pen-anchor"}
                  data-vertex-id={vertex.id}
                  data-selected={isSelected ? "true" : "false"}
                  x={p.x - 3.5}
                  y={p.y - 3.5}
                  width={7}
                  height={7}
                />
              );
            })
          : selected?.kind === "vertex" && vertexById(world, selected.id)
            ? [vertexById(world, selected.id)!].map((vertex) => (
                <circle key="picked" className="lh-pen-connect" cx={screen(vertex).x} cy={screen(vertex).y} r={6} />
              ))
            : null}
        {renderGuideLines(guides, options.camera)}
      </svg>
    );
  }

  return {
    editingId,
    canEdit: (node) => editableIn(optionsRef.current, node),
    enter,
    exit,
    onPointerDown,
    onPointerMove,
    onPointerUp,
    onPointerCancel,
    onKeyDown,
    onDoubleClick,
    overlay,
  };
}
