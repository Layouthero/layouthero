// Explore: merge selected changes of several directions (M6-04.03). Selection is per field of a
// node/token; the same field changed differently needs an explicit choice. The preview is the merged
// document drawn by the WASM renderer. Applying is ExplorationBoard.mergeSelected: one revision.
import * as React from "react";
import { Fieldset } from "../components/Fieldset.tsx";
import type { BriefDocument, Document } from "@layouthero/core";
import type { BranchChange, ExplorationBoard, MergeConflict, MergePreview, MergeSelectionPart } from "@layouthero/proposal";
import { AiResultConflicts } from "../ai/AiBriefConflict.tsx";
import { useAiBriefVerdict } from "../ai/aiBrief.ts";
import { Button } from "../components/Button";
import { TechnicalDetails } from "../components/TechnicalDetails";
import { useDirectionPreviews, type DirectionPreviewState, type PreviewAssetLoader, type PreviewRendererLoader } from "../ai/explorePreview.ts";
import { useI18n, type MessageKey } from "../i18n/index.ts";
import { fieldNames } from "../ai/AiOperationText.tsx";
import { ChangeValue, valueOf } from "./ChangeValue.tsx";
import { LeftOutNote } from "../components/LeftOutNote.tsx";

export function PreviewImage({ state, alt }: { state: DirectionPreviewState | undefined; alt: string }) {
  const { t } = useI18n();
  if (!state || state.status === "loading") {
    return (
      <p className="lh-explore-preview-note" role="status">
        {t("explore.preview.loading")}
      </p>
    );
  }
  if (state.status === "unavailable") {
    return (
      <p className="lh-explore-preview-note" data-preview-reason={state.reason}>
        {t(`explore.preview.${state.reason}` as MessageKey)}
      </p>
    );
  }
  return <img className="lh-explore-preview-img" src={state.src} width={state.width} height={state.height} alt={alt} data-testid="explore-preview-image" />;
}

/** Under the box of a preview, which may be cut or of a set height: the layers its picture lacks. */
export function PreviewLeftOut({ state }: { state: DirectionPreviewState | undefined }) {
  return <LeftOutNote names={state?.status === "ready" ? state.leftOut : undefined} />;
}

export function nameLookup(documents: readonly Document[]): Map<string, string> {
  const names = new Map<string, string>();
  for (const document of documents) {
    for (const { id, name } of [...document.manifest.pages, ...document.components, ...(document.component_sets ?? [])]) if (name && !names.has(id.value)) names.set(id.value, name);
    for (const page of document.manifest.pages) for (const node of page.nodes) if (node.name && !names.has(node.id.value)) names.set(node.id.value, node.name);
    for (const token of document.tokens) if (token.name && !names.has(token.id.value)) names.set(token.id.value, token.name);
    for (const style of document.styles ?? []) if (style.name && !names.has(style.id.value)) names.set(style.id.value, style.name);
    for (const component of document.components) for (const node of component.nodes) if (node.name && !names.has(node.id.value)) names.set(node.id.value, node.name);
  }
  return names;
}

const FIELD_KEYS: Record<string, MessageKey> = {
  paint: "explore.merge.field.paint",
  layout: "explore.merge.field.layout",
  name: "explore.merge.field.name",
  members: "explore.merge.field.members",
  placement: "explore.merge.field.placement",
  grid_span: "explore.merge.field.gridSpan",
  grid_cell: "explore.merge.field.gridCell",
  "*create": "explore.merge.field.create",
  "*delete": "explore.merge.field.delete",
};

const WIDTH_PROPERTY_KEYS: Record<string, MessageKey> = {
  visible: "explore.merge.field.width.visible",
  size_mode: "explore.merge.field.width.size_mode",
  size: "explore.merge.field.width.size",
  min: "explore.merge.field.width.min",
  max: "explore.merge.field.width.max",
  layout: "explore.merge.field.width.layout",
  placement: "explore.merge.field.width.placement",
  grid_span: "explore.merge.field.width.grid_span",
  grid_cell: "explore.merge.field.width.grid_cell",
};

/** What a changed field is called, also inside one range of widths. */
export function useFieldLabel(base: Document): (field: string) => string {
  const { t } = useI18n();
  const ranges = React.useMemo(() => new Map((base.manifest.breakpoints ?? []).map((range) => [range.id.value, range.name])), [base]);
  return (field) => {
    if (FIELD_KEYS[field]) return t(FIELD_KEYS[field]!);
    if (!field.startsWith("width:")) return field === "value" ? t("explore.value.label") : fieldNames(t, [field]);
    // `width:<rangeId>:<property>`; see splitChanges.
    const last = field.lastIndexOf(":");
    const property = WIDTH_PROPERTY_KEYS[field.slice(last + 1)];
    if (!property) return field;
    const rangeId = field.slice("width:".length, last);
    return t("explore.merge.field.widthRange", { property: t(property), range: ranges.get(rangeId) ?? rangeId });
  };
}

/** The document right after a change was taken over: what the person got, not only a sentence about it. */
export function AppliedPicture({ document, revision, pageId, loadRenderer, loadAssets }: { document: Document; revision: number; pageId: string | null; loadRenderer?: PreviewRendererLoader; loadAssets?: PreviewAssetLoader }) {
  const { t } = useI18n();
  const items = React.useMemo(
    () => [{ key: `applied:${revision}`, document }],
    // The revision names the content.
    // eslint-disable-next-line react-hooks/exhaustive-deps
    [revision],
  );
  const images = useDirectionPreviews(items, pageId, { ...(loadRenderer ? { loadRenderer } : {}), ...(loadAssets ? { loadAssets } : {}) });
  return (
    <div className="lh-explore-preview lh-explore-applied-picture" data-testid="explore-applied-picture">
      <PreviewImage state={images[items[0]!.key]} alt={t("explore.applied.alt")} />
      <PreviewLeftOut state={images[items[0]!.key]} />
    </div>
  );
}

interface Outcome {
  /** Conflicts of everything that is ticked, resolved or not. */
  conflicts: MergeConflict[];
  /** What would be applied; null while a conflict has no choice or nothing is selected. */
  selections: MergeSelectionPart[] | null;
  preview: MergePreview | null;
  /** The ticked changes cannot be combined (usually one depends on an unticked one). */
  problem: string | null;
}

const EMPTY: Outcome = { conflicts: [], selections: null, preview: null, problem: null };

function toSelections(picked: ReadonlyMap<string, ReadonlySet<string>>): MergeSelectionPart[] {
  return [...picked]
    .filter(([, keys]) => keys.size > 0)
    .map(([branch_id, keys]) => ({ branch_id, change_ids: [...keys] }));
}

async function computeOutcome(
  board: ExplorationBoard,
  ticked: ReadonlyMap<string, ReadonlySet<string>>,
  winners: Readonly<Record<string, string>>,
): Promise<Outcome> {
  const all = toSelections(ticked);
  if (all.length === 0) return EMPTY;
  const first = await board.previewMerge(all);
  if (!first.ok) return { ...EMPTY, problem: first.error.message };
  const conflicts = first.value.conflicts.filter((conflict) => conflict.keys);
  const kept = new Map([...ticked].map(([id, keys]) => [id, new Set(keys)]));
  let unresolved = 0;
  for (const conflict of conflicts) {
    const winner = winners[conflict.key!];
    if (!winner || !conflict.branches.includes(winner)) {
      unresolved += 1;
      continue;
    }
    for (const branchId of conflict.branches) if (branchId !== winner) kept.get(branchId)?.delete(conflict.keys![branchId]!);
  }
  if (unresolved > 0) return { ...EMPTY, conflicts };
  const selections = toSelections(kept);
  const second = await board.previewMerge(selections);
  if (!second.ok) return { ...EMPTY, conflicts, problem: second.error.message };
  if (!second.value.clean) return { ...EMPTY, conflicts, problem: second.value.conflicts.map((c) => c.message).join(" ") };
  return { conflicts, selections, preview: second.value, problem: null };
}

export interface MergeBranch {
  id: string;
  name: string;
  document: Document;
}

export function MergePanel({
  titled = true,
  runId,
  board,
  branches,
  selectAll = false,
  pageId,
  stale,
  pictures = {},
  brief,
  onApply,
  loadRenderer,
  loadAssets,
}: {
  /** False where the part of the page around it already carries the title and the lead. */
  titled?: boolean;
  runId: number;
  board: ExplorationBoard;
  /** The branches a person can take changes from, with the name to show. */
  branches: readonly MergeBranch[];
  /** Start with every change ticked: the branches complement each other instead of competing. */
  selectAll?: boolean;
  pageId: string | null;
  stale: boolean;
  /** The picture of a branch, for a choice between values that have no short form. */
  pictures?: Readonly<Record<string, DirectionPreviewState | undefined>>;
  /** The project's brief; undefined while it is read. */
  brief: BriefDocument | null | undefined;
  onApply: (selections: MergeSelectionPart[]) => void;
  loadRenderer?: PreviewRendererLoader;
  loadAssets?: PreviewAssetLoader;
}) {
  const { t } = useI18n();
  const headingId = React.useId();
  const [winners, setWinners] = React.useState<Readonly<Record<string, string>>>({});
  const [outcome, setOutcome] = React.useState<{ signature: string; value: Outcome }>({ signature: "", value: EMPTY });

  const changes = React.useMemo(
    () => new Map(branches.map((branch) => [branch.id, board.listBranchChanges(branch.id)])),
    [branches, board],
  );
  const [ticks, setTicks] = React.useState<ReadonlySet<string>>(() => new Set(selectAll ? [...changes].flatMap(([id, list]) => list.map((change) => `${id}|${change.key}`)) : []));
  const ticked = React.useMemo(
    () =>
      new Map(
        [...changes].map(([id, list]) => [id, new Set(list.filter((change) => ticks.has(`${id}|${change.key}`)).map((change) => change.key))]),
      ),
    [changes, ticks],
  );
  const signature = JSON.stringify([toSelections(ticked), winners]);
  React.useEffect(() => {
    let cancelled = false;
    void computeOutcome(board, ticked, winners).then((value) => {
      if (!cancelled) setOutcome({ signature, value });
    });
    return () => {
      cancelled = true;
    };
    // `signature` captures the ticks and choices.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [signature, board]);

  const current = outcome.signature === signature;
  const { conflicts, selections, preview, problem } = outcome.value;
  const unresolved = conflicts.filter((conflict) => !conflict.branches.includes(winners[conflict.key!] ?? "")).length;
  const previewKey = preview ? `${runId}:merged:${preview.document_hash}` : null;
  const previewItems = React.useMemo(
    () => (previewKey ? [{ key: previewKey, document: preview!.merged_document! }] : []),
    // The key is the hash of the merged document.
    // eslint-disable-next-line react-hooks/exhaustive-deps
    [previewKey],
  );
  const images = useDirectionPreviews(previewItems, pageId, {
    ...(loadRenderer ? { loadRenderer } : {}),
    ...(loadAssets ? { loadAssets } : {}),
  });

  const base = React.useMemo(() => board.getBaseDocument(), [board]);
  const verdict = useAiBriefVerdict(brief, preview?.merged_document ? { id: previewKey!, base, after: preview.merged_document, operations: [] } : null);

  const names = React.useMemo(
    () => nameLookup([board.getBaseDocument(), ...branches.map((branch) => branch.document)]),
    [branches, board],
  );
  const fieldLabel = useFieldLabel(base);
  const changeLabel = (targetId: string, field: string) =>
    t("explore.merge.change", { element: names.get(targetId) ?? targetId, field: fieldLabel(field) });
  const directionName = (id: string) => branches.find((entry) => entry.id === id)?.name ?? id;
  const shownValue = (branchId: string, targetId: string, field: string) => {
    const source = branches.find((entry) => entry.id === branchId)?.document;
    const value = source ? valueOf(t, source, targetId, field) : null;
    return value ? <> <ChangeValue value={value} /></> : null;
  };
  const toggle = (key: string) =>
    setTicks((previous) => {
      const next = new Set(previous);
      if (!next.delete(key)) next.add(key);
      return next;
    });

  const count = selections?.reduce((sum, part) => sum + (part.change_ids?.length ?? 0), 0) ?? 0;

  return (
    <section className="lh-explore-merge" aria-labelledby={titled ? headingId : undefined} data-testid="explore-merge">
      {titled ? (
        <>
          <h3 id={headingId}>{t("explore.merge.title")}</h3>
          <p className="lh-inspector-hint">{t("explore.merge.intro")}</p>
        </>
      ) : null}
      <div className="lh-explore-merge-columns">
        {branches.map((direction) => (
          <Fieldset key={direction.id} className="lh-explore-merge-set" data-testid={`explore-merge-set-${direction.id}`} disabled={stale}>
            <legend>{directionName(direction.id)}</legend>
            {(changes.get(direction.id) ?? []).map((change: BranchChange) => (
              <label key={change.key} className="lh-checkbox-row">
                <input
                  type="checkbox"
                  checked={ticks.has(`${direction.id}|${change.key}`)}
                  onChange={() => toggle(`${direction.id}|${change.key}`)}
                  data-change={change.key}
                />
                <span>
                  {changeLabel(change.target_id, change.field)}
                  {shownValue(direction.id, change.target_id, change.field)}
                </span>
              </label>
            ))}
          </Fieldset>
        ))}
      </div>
      {conflicts.map((conflict) => (
        <Fieldset key={conflict.key} className="lh-explore-merge-set lh-explore-merge-conflict" data-testid="explore-merge-conflict" data-conflict={conflict.key} disabled={stale}>
          <legend>{t("explore.merge.conflict", { change: changeLabel(conflict.id, conflict.field!) })}</legend>
          {conflict.branches.map((branchId) => (
            <label key={branchId} className="lh-checkbox-row">
              <input
                type="radio"
                name={`merge-${runId}-${conflict.key}`}
                value={branchId}
                checked={winners[conflict.key!] === branchId}
                onChange={() => setWinners((previous) => ({ ...previous, [conflict.key!]: branchId }))}
              />
              <span>
                {t("explore.merge.take", { direction: directionName(branchId) })}
                {shownValue(branchId, conflict.id, conflict.field!) ?? (
                  <span className="lh-explore-merge-thumb">
                    <PreviewImage state={pictures[branchId]} alt="" />
                    <PreviewLeftOut state={pictures[branchId]} />
                  </span>
                )}
              </span>
            </label>
          ))}
        </Fieldset>
      ))}
      <p role="status" className="lh-inspector-status lh-explore-merge-status" data-testid="explore-merge-status">
        {unresolved > 0
          ? t("explore.merge.unresolved", { count: unresolved })
          : problem
            ? t("explore.merge.problem")
            : selections
              ? t("explore.merge.ready", { count })
              : t("explore.merge.empty")}
      </p>
      {problem ? <TechnicalDetails text={problem} /> : null}
      {previewKey ? (
        <div className="lh-explore-card lh-explore-merge-preview" data-testid="explore-merge-preview">
          <h4>{t("explore.merge.previewTitle")}</h4>
          <div className="lh-explore-preview">
            <PreviewImage state={images[previewKey]} alt={t("explore.merge.previewAlt")} />
            <PreviewLeftOut state={images[previewKey]} />
          </div>
        </div>
      ) : null}
      <AiResultConflicts verdict={verdict} />
      <div className="lh-editor-actions">
        <Button variant={count > 0 ? "primary" : "ghost"} size="comfortable" disabled={stale || !current || !selections || verdict.blocked} onClick={() => onApply(selections!)} data-testid="explore-merge-apply">
          {t("explore.merge.apply")}
        </Button>
      </div>
    </section>
  );
}
