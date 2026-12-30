// M3-05.03: what a stale proposal and the later edits both touch, and an explicit re-comparison.
import * as React from "react";
import type { Document, Operation } from "@layouthero/core";
import { ProposalEngine, staleOverlaps } from "@layouthero/proposal";
import { Button } from "../components/Button.tsx";
import { useI18n } from "../i18n/index.ts";
import { ChangeValue, valueOf, type ReadableValue } from "../routes/ChangeValue.tsx";
import { nameLookup, subjectName } from "./changeNames.ts";
import { useFieldLabel } from "../routes/ExploreMerge.tsx";

type Line = { id: string; field: string } & ({ kind: "gone" | "deletes" | "field" } | { kind: "overlap"; values: ReadableValue[] });

export function AiStaleConflict({ base, current, operations, onCompare }: {
  base: Document;
  current: Document;
  operations: readonly Operation[];
  /** Re-run the same operations against the current document; never applies them. */
  onCompare: () => void;
}): React.ReactElement {
  const { t } = useI18n();
  const fieldLabel = useFieldLabel(base);
  const names = nameLookup([base, current]);
  const lines = React.useMemo(() => {
    const preview = new ProposalEngine().previewOperations(base, [...operations]);
    const proposed = preview.ok ? preview.value.document : base;
    const has = (document: Document, id: string) =>
      [...document.manifest.pages, ...document.components].some((holder) => holder.nodes.some((node) => node.id.value === id)) || document.tokens.some((token) => token.id.value === id) || document.components.some((component) => component.id.value === id);
    const gone = new Set<string>();
    return staleOverlaps(base, current, operations).flatMap(({ target_id: id, field }): Line[] => {
      if (has(base, id) && !has(current, id)) {
        // However many of its values the proposal writes, it is gone once.
        if (gone.has(id)) return [];
        gone.add(id);
        return [{ id, field, kind: "gone" }];
      }
      if (field === "*delete") return [{ id, field, kind: "deletes" }];
      const values = [base, current, proposed].map((document) => valueOf(t, document, id, field));
      // Values without a short form, or that read the same, are only named.
      if (values.some((value) => !value) || values[0]!.text === values[1]!.text) return [{ id, field, kind: "field" }];
      return [{ id, field, kind: "overlap", values: values.map((value) => value!) }];
    });
  }, [base, current, operations, t]);
  // A lock is no value the proposal writes, and still nothing of it can be applied.
  const locked = React.useMemo(() => {
    if (lines.length > 0) return false;
    const again = new ProposalEngine().createProposal(current, [...operations], { brief: "", selectedFrameIds: [], selectedTokenIds: [], assetIds: [], revision: "" });
    return !again.ok && again.error.code === "LOCKED";
  }, [current, lines, operations]);
  return (
    <div data-testid="ai-stale-conflict">
      <p>{lines.length > 0 ? t("ai.stale.overlapHeading", { count: lines.length }) : t(locked ? "ai.stale.locked" : "ai.stale.overlapNone")}</p>
      <ul className="lh-context-items">
        {lines.map((line) => {
          const words = { name: subjectName(t, names, line.id, line.kind === "gone" ? "layer" : "unnamed"), field: fieldLabel(line.field) };
          return (
            <li key={`${line.id}#${line.field}`} data-testid="ai-stale-overlap" data-target={line.id} data-field={line.field}>
              {t(`ai.stale.${line.kind}`, words)}
              {line.kind === "overlap"
                ? (["was", "now", "proposed"] as const).map((when, index) => (
                    <React.Fragment key={when}>
                      {index > 0 ? " · " : " "}
                      {t(`ai.stale.${when}`)} <ChangeValue value={line.values[index]!} />
                    </React.Fragment>
                  ))
                : null}
            </li>
          );
        })}
      </ul>
      <Button variant="ghost" size="compact" onClick={onCompare}>
        {t("ai.stale.compare")}
      </Button>
    </div>
  );
}
