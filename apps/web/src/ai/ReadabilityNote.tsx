import * as React from "react";
import type { QualityIssue } from "@layouthero/quality";
import { useI18n } from "../i18n/index.ts";
import { subjectName } from "./changeNames.ts";

/** Said beside a picture of the change: which texts are harder to read in it, and why. A press leads to the layer. */
export function ReadabilityNote({ issues, names, onShow, title, limit = 3, testId }: {
  issues: readonly QualityIssue[] | undefined;
  names: ReadonlyMap<string, string>;
  /** Absent for a layer that nothing can lead to. */
  onShow?: (id: string) => (() => void) | undefined;
  /** What a press on a name does. */
  title: string;
  limit?: number;
  testId: string;
}): React.ReactElement | null {
  const { t, locale } = useI18n();
  if (!issues || issues.length === 0) return null;
  const nameOf = (id: string | undefined) => (id ? subjectName(t, names, id, "layer") : "—");
  const number = (value: number) => value.toLocaleString(locale, { maximumFractionDigits: 1 });
  const reason = (issue: QualityIssue): string =>
    issue.ruleId === "CONTRAST_LOW"
      ? issue.contrast ? t("ai.reading.contrast", { ratio: number(issue.contrast.ratio), minimum: number(issue.contrast.threshold) }) : t("rule.CONTRAST_LOW")
      : issue.ruleId === "TEXT_OVERLAP" ? t("ai.reading.overlap", { other: nameOf(issue.nodeIds?.[1]?.value) }) : t("ai.reading.clipped");
  return (
    <div role="status" className="lh-inspector-status lh-inspector-status--warning lh-reading-note" data-testid={testId}>
      <p>{t("ai.reading.title", { count: issues.length })}</p>
      <ul>
        {issues.slice(0, limit).map((issue, index) => {
          const id = issue.nodeId?.value ?? issue.nodeIds?.[0]?.value;
          const show = id ? onShow?.(id) : undefined;
          return (
            <li key={`${issue.ruleId}:${id}:${index}`} data-rule={issue.ruleId}>
              {show ? <button type="button" className="lh-link-button" title={title} onClick={show}>{nameOf(id)}</button> : <strong>{nameOf(id)}</strong>}
              <span>{reason(issue)}</span>
            </li>
          );
        })}
      </ul>
      {issues.length > limit ? <p>{t("ai.reading.more", { count: issues.length - limit })}</p> : null}
    </div>
  );
}
