import * as React from "react";
import { useI18n } from "../i18n/index.ts";

/** AI02: what the shown preview was compared with, and the evidence the comparison used. */
export interface RequestComparison {
  ok: boolean;
  mismatches: string[];
  contextHash: string;
  revision: number;
  fields: number;
  texts: number;
  images: Array<{ label: string; hash: string; width: number; height: number }>;
}

export const RequestComparisonView: React.FC<{ comparison: RequestComparison }> = ({ comparison }) => {
  const { t } = useI18n();
  return (
        <div
          role={comparison.ok ? "status" : "alert"}
          data-testid="context-compare"
          data-ok={comparison.ok ? "true" : "false"}
          className={
            comparison.ok
              ? "lh-inspector-status"
              : "lh-inspector-status lh-inspector-status--error"
          }
        >
          <p data-testid="context-compare-result">
            {comparison.ok
              ? t("review.compare.match")
              : t("review.compare.mismatch", { count: comparison.mismatches.length })}
          </p>
          <p className="lh-inspector-hint" data-testid="context-compare-evidence">
            {t("review.compare.evidence", {
              revision: comparison.revision,
              fields: comparison.fields,
              texts: comparison.texts,
              images: comparison.images.length,
            })}
          </p>
          {comparison.mismatches.length > 0 && (
            <ul data-testid="context-compare-mismatches">
              {comparison.mismatches.map((name) => (
                <li key={name}>
                  <code>{name}</code>
                </li>
              ))}
            </ul>
          )}
          {comparison.images.length > 0 && (
            <ul data-testid="context-compare-images" aria-label={t("review.compare.imagesAria")}>
              {comparison.images.map((image, index) => (
                <li key={`${image.hash}-${index}`}>
                  {t("review.compare.image", {
                    label: image.label,
                    width: image.width,
                    height: image.height,
                  })}
                </li>
              ))}
            </ul>
          )}
        </div>
  );
};
