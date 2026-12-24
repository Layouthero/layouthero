// M3-05.03: what a stale proposal and the later edits both touch, and an explicit re-comparison.
import * as React from "react";
import type { Document, Operation } from "@layouthero/core";
import { staleOverlaps } from "@layouthero/proposal";
import { Button } from "../components/Button.tsx";
import { useI18n } from "../i18n/index.ts";
import { nameLookup } from "../routes/ExploreMerge.tsx";

const MAX_VALUE_CHARS = 80;

export function AiStaleConflict({ base, current, operations, onCompare }: {
  base: Document;
  current: Document;
  operations: readonly Operation[];
  /** Re-run the same operations against the current document; never applies them. */
  onCompare: () => void;
}): React.ReactElement {
  const { t } = useI18n();
  const overlaps = React.useMemo(() => staleOverlaps(base, current, operations), [base, current, operations]);
  const names = nameLookup([base, current]);
  const show = (value: string | null) =>
    value === null ? t("ai.stale.absent") : value.length > MAX_VALUE_CHARS ? `${value.slice(0, MAX_VALUE_CHARS)}…` : value;
  return (
    <div data-testid="ai-stale-conflict">
      <p>{overlaps.length > 0 ? t("ai.stale.overlapHeading", { count: overlaps.length }) : t("ai.stale.overlapNone")}</p>
      <ul className="lh-context-items">
        {overlaps.map((entry) => (
          <li key={`${entry.target_id}#${entry.field}`} data-testid="ai-stale-overlap" data-target={entry.target_id} data-field={entry.field}>
            {t("ai.stale.overlap", {
              name: names.get(entry.target_id) ?? entry.target_id,
              field: entry.field,
              before: show(entry.at_proposal),
              now: show(entry.now),
              proposed: show(entry.proposed),
            })}
          </li>
        ))}
      </ul>
      <Button variant="ghost" size="compact" onClick={onCompare}>
        {t("ai.stale.compare")}
      </Button>
    </div>
  );
}
