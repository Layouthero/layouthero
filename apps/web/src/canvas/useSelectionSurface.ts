import * as React from "react";
import type { ApplyResult, CommandResult, Document, PreviewResult } from "@layouthero/core";
import { commandErrorText, unexpectedErrorText } from "../i18n/commandErrors.ts";
import { useI18n, type MessageKey } from "../i18n/index.ts";
import {
  buildSelectionSurfaceCommand,
  selectionSurfaceAvailability,
  type SelectionSurfaceActionId,
} from "./selectionSurface.ts";
import { pathJoinLosses, pathJoinReason, type PathJoinLosses } from "./pathJoin.ts";
import {
  batchOf,
  describeLosses,
  flattenReason,
  outlineStrokeReason,
  planFailureText,
  planFlatten,
  planOutline,
  resultSelection,
} from "./outlineStroke.ts";
import { describeSelectionBlock, selectionBlockIn } from "./selection.ts";
import type { CanvasBatch, SceneBox } from "./types.ts";

export interface SelectionSurfaceResult {
  ok: boolean;
  message: string;
}

export interface SelectionSurfaceController {
  /** Translated reason per action, or null when it can run. */
  unavailable: Partial<Record<SelectionSurfaceActionId, string | null>>;
  run: (id: SelectionSurfaceActionId) => void;
  /** Outline or flatten explicit layer ids (a layer menu row), not the selection. */
  runFor: (ids: readonly string[], id: "outline-stroke" | "flatten") => void;
  /** Last outcome, shown as status or alert. Cleared when the selection changes. */
  result: SelectionSurfaceResult | null;
  /** What waits for a yes before it is done: a join of paths drops one layer's looks. */
  asked?: { losses: PathJoinLosses; confirm: () => void; cancel: () => void } | null;
  askedOutline?: { kind: "outline-stroke" | "flatten"; lines: string[]; extra: number; privateCount: number; confirm: () => void; cancel: () => void } | null;
  /** Take the last outcome away. */
  dismiss?: () => void;
}

/** The first of these layers that is hidden or locked, itself or from above, said with its name. */
function inTheWay(document: Document, pageId: string, ids: readonly string[]): string | null {
  const page = document.manifest.pages.find((item) => item.id.value === pageId);
  if (!page) return null;
  const byId = new Map(page.nodes.map((node) => [node.id.value, node]));
  for (const id of ids) {
    const block = selectionBlockIn(byId, id);
    if (!block.ok && block.reason !== "missing") return describeSelectionBlock(page, id, block.reason);
  }
  return null;
}

const DONE: Record<SelectionSurfaceActionId, MessageKey> = {
  "mask-make": "surface.cmd.done.maskMake",
  "mask-make-vector": "surface.cmd.done.maskMakeVector",
  "mask-release": "surface.cmd.done.maskRelease",
  "bool-union": "surface.cmd.done.bool",
  "bool-subtract": "surface.cmd.done.bool",
  "bool-intersect": "surface.cmd.done.bool",
  "bool-xor": "surface.cmd.done.bool",
  "bool-release": "surface.cmd.done.boolRelease",
  "path-join": "surface.cmd.done.pathJoin",
  "outline-stroke": "surface.cmd.done.outlineStroke",
  flatten: "surface.cmd.done.flatten",
};

export interface UseSelectionSurfaceOptions {
  document: Document | null;
  pageId: string | null;
  selection: readonly string[];
  canEdit: boolean;
  onCommand?: (batch: CanvasBatch) => CommandResult<ApplyResult>;
  onPreview?: (batch: CanvasBatch) => CommandResult<PreviewResult>;
  /** Where the engine drew the layers; a group that is made around them needs it. */
  sceneNodes?: readonly SceneBox[] | null;
  /** Called when an action made a layer of its own. */
  onSelectionChange?: (ids: string[]) => void;
}

/** Mask and boolean actions for the command palette (ED28, ED29). One batch = one undo step. */
export function useSelectionSurface(options: UseSelectionSurfaceOptions): SelectionSurfaceController {
  const { document, pageId, selection, canEdit, onCommand, onPreview, sceneNodes, onSelectionChange } = options;
  const { t } = useI18n();
  const [last, setResult] = React.useState<(SelectionSurfaceResult & { revision?: number }) | null>(null);
  // Said about the document that the action made: an undo or the next edit takes the words away.
  const result = last?.revision !== undefined && (document?.manifest.revision ?? 0) > last.revision ? null : last;
  const selectionKey = selection.join("\u0000");
  /** The selection that the last action itself made: its outcome stays on the screen. */
  const madeRef = React.useRef<string | null>(null);
  React.useEffect(() => {
    if (madeRef.current !== selectionKey) setResult(null);
    madeRef.current = null;
  }, [selectionKey]);

  const unavailable = React.useMemo(() => {
    const out: Partial<Record<SelectionSurfaceActionId, string | null>> = {};
    if (!document || !pageId || !canEdit) return out;
    const availability = selectionSurfaceAvailability(document, pageId, selection);
    for (const [id, key] of Object.entries(availability) as Array<[SelectionSurfaceActionId, MessageKey | null]>) {
      out[id] = key ? t(key) : null;
    }
    const named = inTheWay(document, pageId, selection);
    if (named) out["outline-stroke"] = out.flatten = named;
    return out;
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [document, pageId, canEdit, selectionKey, t]);

  /** The selection that was asked about; another one forgets the question. */
  const [askedKey, setAskedKey] = React.useState<string | null>(null);
  const [askedOutline, setAskedOutline] = React.useState<SelectionSurfaceController["askedOutline"]>(null);

  const apply = React.useCallback(
    (id: SelectionSurfaceActionId) => {
      if (!document || !pageId || !onCommand) return;
      const fail = (message: string) => setResult({ ok: false, message });
      const built = buildSelectionSurfaceCommand(document, pageId, selection, id, sceneNodes);
      if (!built.ok) {
        fail(built.reasonKey ? t(built.reasonKey) : built.message);
        return;
      }
      if (onPreview) {
        const preview = onPreview(built.batch);
        if (!preview.ok) {
          fail(commandErrorText(preview.error));
          return;
        }
      }
      const applied = onCommand(built.batch);
      if (!applied.ok) {
        fail(commandErrorText(applied.error));
        return;
      }
      if (built.selection && onSelectionChange) {
        madeRef.current = built.selection.join("\u0000");
        onSelectionChange(built.selection);
      }
      setResult({ ok: true, message: t(DONE[id]), revision: applied.value.revision });
    },
    // eslint-disable-next-line react-hooks/exhaustive-deps
    [document, pageId, selectionKey, onCommand, onPreview, sceneNodes, onSelectionChange, t],
  );

  /** The latest document and selection, for a question confirmed after the view moved on. */
  const documentRef = React.useRef(document);
  documentRef.current = document;
  const selectionRef = React.useRef(selection);
  selectionRef.current = selection;
  /** Plans and confirmations in flight: a second press while one is running does nothing. */
  const pendingRef = React.useRef(new Set<string>());
  const claim = (key: string) => {
    if (pendingRef.current.has(key)) return false;
    pendingRef.current.add(key);
    return true;
  };
  const release = (key: string) => pendingRef.current.delete(key);

  const applyPlan = React.useCallback(
    (id: "outline-stroke" | "flatten", doc: Document, ids: readonly string[], plan: Awaited<ReturnType<typeof planOutline>>) => {
      if (!plan.ok || !plan.operations) {
        setResult({ ok: false, message: planFailureText(plan, id) });
        return;
      }
      const batch = batchOf(doc, plan.operations);
      if (onPreview) {
        const preview = onPreview(batch);
        if (!preview.ok) {
          setResult({ ok: false, message: commandErrorText(preview.error) });
          return;
        }
      }
      const applied = onCommand!(batch);
      if (!applied.ok) {
        setResult({ ok: false, message: commandErrorText(applied.error) });
        return;
      }
      const next = resultSelection(plan, [...ids]);
      if (onSelectionChange) {
        madeRef.current = next.join("\u0000");
        onSelectionChange(next);
      }
      const one = id === "flatten" && ids.length === 1;
      setResult({ ok: true, message: t(one ? "surface.cmd.done.flattenOne" : DONE[id]), revision: applied.value.revision });
    },
    [onPreview, onCommand, onSelectionChange, t],
  );

  const planFor = (id: "outline-stroke" | "flatten", doc: Document, ids: readonly string[]) =>
    id === "outline-stroke" ? planOutline(doc, ids[0]!) : planFlatten(doc, [...ids]);

  const ask = React.useCallback(
    (id: "outline-stroke" | "flatten", described: ReturnType<typeof describeLosses>) => {
      setAskedOutline({
        kind: id,
        lines: described.lines,
        extra: described.extra,
        privateCount: described.privateCount,
        confirm: () => { void confirmOutline(id, described.total); },
        cancel: () => setAskedOutline(null),
      });
    },
    [],
  );

  /** Confirm a question with a fresh plan: if the document moved on and the
   * new plan loses more, ask again with what now goes. */
  const confirmOutline = React.useCallback(
    async (id: "outline-stroke" | "flatten", previousTotal: number) => {
      const doc = documentRef.current;
      const ids = [...selectionRef.current];
      const key = `confirm:${id}:${ids.join("\u0000")}`;
      if (!doc || !onCommand || !claim(key)) return;
      try {
        const plan = await planFor(id, doc, ids);
        if (!plan.ok) {
          setResult({ ok: false, message: planFailureText(plan, id) });
          setAskedOutline(null);
          return;
        }
        const described = describeLosses(id, plan.losses, doc);
        if (described.total > previousTotal) {
          ask(id, described);
          return;
        }
        setAskedOutline(null);
        applyPlan(id, doc, ids, plan);
      } catch {
        setAskedOutline(null);
        setResult({ ok: false, message: unexpectedErrorText() });
      } finally {
        release(key);
      }
    },
    // eslint-disable-next-line react-hooks/exhaustive-deps
    [onCommand, applyPlan, ask],
  );

  /** Plan an outline or flatten for explicit ids, ask about losses, else apply. */
  const planAndAsk = React.useCallback(
    async (id: "outline-stroke" | "flatten", doc: Document, ids: readonly string[]) => {
      const key = `${id}:${ids.join("\u0000")}`;
      if (!claim(key)) return;
      try {
        const plan = await planFor(id, doc, ids);
        if (!plan.ok) {
          setResult({ ok: false, message: planFailureText(plan, id) });
          return;
        }
        const described = describeLosses(id, plan.losses, doc);
        if (described.total > 0) {
          ask(id, described);
          return;
        }
        applyPlan(id, doc, ids, plan);
      } catch {
        setResult({ ok: false, message: unexpectedErrorText() });
      } finally {
        release(key);
      }
    },
    // eslint-disable-next-line react-hooks/exhaustive-deps
    [applyPlan, ask],
  );

  const run = (id: SelectionSurfaceActionId) => {
    if (id === "outline-stroke" || id === "flatten") {
      if (unavailable[id] || !document || !pageId) {
        if (unavailable[id]) setResult({ ok: false, message: unavailable[id]! });
        return;
      }
      void planAndAsk(id, document, selection);
      return;
    }
    // Join asks first, and only about a join that can be made: what cannot is refused at once, with its reason.
    const askJoin = id === "path-join" && !unavailable[id] && document && pageId && buildSelectionSurfaceCommand(document, pageId, selection, id, sceneNodes).ok;
    if (askJoin) setAskedKey(selectionKey);
    else apply(id);
  };

  let asked: SelectionSurfaceController["asked"] = null;
  if (askedKey === selectionKey && document && pageId) {
    const page = document.manifest.pages.find((item) => item.id.value === pageId);
    const nodes = selection.flatMap((id) => page?.nodes.find((node) => node.id.value === id) ?? []);
    if (!pathJoinReason(nodes)) {
      asked = {
        losses: pathJoinLosses(document, pageId, nodes),
        confirm: () => {
          setAskedKey(null);
          apply("path-join");
        },
        cancel: () => setAskedKey(null),
      };
    }
  }

  const runFor = (ids: readonly string[], id: "outline-stroke" | "flatten") => {
    if (!document || !pageId) return;
    const page = document.manifest.pages.find((item) => item.id.value === pageId);
    const nodes = ids.flatMap((sid) => page?.nodes.find((node) => node.id.value === sid) ?? []);
    const reason = id === "outline-stroke" ? outlineStrokeReason(nodes) : flattenReason(nodes);
    const refused = inTheWay(document, pageId, ids) ?? (reason ? t(reason) : null);
    if (refused) {
      setResult({ ok: false, message: refused });
      return;
    }
    void planAndAsk(id, document, ids);
  };

  const dismiss = React.useCallback(() => setResult(null), []);
  return { unavailable, run, runFor, result, asked, askedOutline, dismiss };
}
