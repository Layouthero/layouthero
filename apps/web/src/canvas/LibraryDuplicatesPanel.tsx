import * as React from "react";
import {
  componentImpactReport,
  componentUsage,
  findLibraryDuplicates,
  parseId,
  type Document,
} from "@layouthero/core";
import { useI18n } from "../i18n/index.ts";
import { mergeDuplicateCommand, type ComponentCommandResult } from "./componentCommand.ts";

export interface LibraryDuplicatesPanelProps {
  document: Document;
  disabled?: boolean;
  run: (built: ComponentCommandResult, okMsg: string) => boolean;
}

interface PendingMerge {
  canonicalId: string;
  duplicateId: string;
}

/** DS10: duplicate groups from `findLibraryDuplicates` with confirm-to-merge. Never merges by name. Nothing is shown when there are none. */
export const LibraryDuplicatesPanel: React.FC<LibraryDuplicatesPanelProps> = ({
  document,
  disabled = false,
  run,
}) => {
  const { t } = useI18n();
  const [pending, setPending] = React.useState<PendingMerge | null>(null);
  const confirmRef = React.useRef<HTMLButtonElement | null>(null);
  const duplicates = React.useMemo(() => findLibraryDuplicates(document), [document]);
  const nameOf = (id: string) => document.components.find((c) => c.id.value === id)?.name ?? id;

  React.useEffect(() => {
    if (pending) confirmRef.current?.focus();
  }, [pending]);

  if (duplicates.hits.length === 0 && duplicates.rejected_name_matches.length === 0) return null;

  const mergeBlockReason = (duplicateId: string): string | null => {
    const impact = componentImpactReport(document, parseId(duplicateId));
    if (impact.direct_components.length > 0) {
      return t("duplicates.usedBy", { names: impact.direct_components.map((c) => nameOf(c.value)).join(", ") });
    }
    return null;
  };

  return (
    <section className="lh-library-form" data-testid="library-duplicates" aria-label={t("duplicates.title")}>
      <span className="lh-inspector-group-label">{t("duplicates.title")}</span>
      {duplicates.hits.map((hit) => {
        const canonical = hit.members.find((m) => m.contract === "match") ?? hit.members[0]!;
        return (
          <div key={hit.visual_hash} className="lh-library-usage-card" data-testid="duplicate-group">
            <p className="lh-inspector-hint">
              {t("duplicates.group", { names: hit.members.map((m) => m.name).join(", ") })}
            </p>
            {hit.warning && (
              <p className="lh-library-warning" role="status">
                {t("duplicates.propertiesDiffer")}
              </p>
            )}
            <ul className="lh-library-list">
              {hit.members
                .filter((m) => m.component_id !== canonical.component_id)
                .map((member) => {
                  const instances = componentUsage(document, parseId(member.component_id)).instance_ids.length;
                  const blocked =
                    member.contract !== "match"
                      ? t("duplicates.contractDiffers")
                      : mergeBlockReason(member.component_id);
                  const label = t("duplicates.mergeLabel", { name: member.name, canonical: canonical.name });
                  return (
                    <li key={member.component_id} className="lh-library-token-item">
                      <span>
                        {t("duplicates.memberRow", {
                          name: member.name,
                          instances,
                          contract: member.contract === "match" ? t("duplicates.contractMatch") : t("duplicates.contractOther"),
                        })}
                      </span>
                      <button
                        type="button"
                        className="lh-inspector-button"
                        disabled={disabled || blocked !== null}
                        onClick={() =>
                          setPending({
                            canonicalId: canonical.component_id,
                            duplicateId: member.component_id,
                          })
                        }
                      >
                        {label}…
                      </button>
                      {blocked && (
                        <span className="lh-inspector-hint" data-testid="merge-blocked">
                          {blocked}
                        </span>
                      )}
                    </li>
                  );
                })}
            </ul>
          </div>
        );
      })}
      {duplicates.rejected_name_matches.length > 0 && (
        <ul className="lh-library-warnings" data-testid="rejected-name-matches">
          {duplicates.rejected_name_matches.map((m) => (
            <li key={`${m.left_id}-${m.right_id}`}>
              {t("duplicates.rejected", { left: nameOf(m.left_id), right: nameOf(m.right_id) })}
            </li>
          ))}
        </ul>
      )}
      {pending && (
        <div role="alertdialog" aria-label={t("duplicates.confirmAria")} className="lh-library-warning">
          <p>
            {t("duplicates.confirmBody", {
              duplicate: nameOf(pending.duplicateId),
              canonical: nameOf(pending.canonicalId),
              count: componentUsage(document, parseId(pending.duplicateId)).instance_ids.length,
            })}
          </p>
          <button
            ref={confirmRef}
            type="button"
            className="lh-inspector-button lh-inspector-button--danger"
            onClick={() => {
              const built = mergeDuplicateCommand({
                document,
                canonicalId: pending.canonicalId,
                duplicateId: pending.duplicateId,
              });
              run(built, t("duplicates.msg.merged", { duplicate: nameOf(pending.duplicateId), canonical: nameOf(pending.canonicalId) }));
              setPending(null);
            }}
          >
            {t("duplicates.confirm")}
          </button>
          <button type="button" className="lh-inspector-button" onClick={() => setPending(null)}>
            {t("sections.cancel")}
          </button>
        </div>
      )}
    </section>
  );
};
