import * as React from "react";
import { useI18n } from "../i18n/index.ts";

const LIMITS = ["audit.limits.instances", "audit.limits.links", "audit.limits.turned", "audit.limits.images", "audit.limits.meaning"] as const;

/** What the rules of the audit do not cover, closed. `measured` is false when the engine of the canvas did not run. */
export const AuditLimits: React.FC<{ measured: boolean }> = ({ measured }) => {
  const { t } = useI18n();
  return (
    <details className="lh-audit-limits" data-testid="audit-limits" open={!measured || undefined}>
      <summary>{t("audit.limits.title")}</summary>
      <ul>
        {measured ? null : <li>{t("audit.limits.noEngine")}</li>}
        {LIMITS.map((key) => (
          <li key={key}>{t(key)}</li>
        ))}
      </ul>
    </details>
  );
};
