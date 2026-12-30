import * as React from "react";
import { useI18n } from "../i18n/index.ts";
import { layerWord } from "../i18n/shownName.ts";
import { componentImpactReport, type Component, type ComponentImpactReport, type Document } from "@layouthero/core";

export function impactIsEmpty(report: ComponentImpactReport): boolean {
  return (
    report.transitive_components.length === 0 &&
    report.dependent_instances.length === 0 &&
    report.using_frames.length === 0
  );
}

export interface ComponentImpactPanelProps {
  document: Document;
  component: Component;
  acknowledged: boolean;
  onAcknowledgedChange: (value: boolean) => void;
}

/** DS09: dependency/impact list shown before a component is changed. */
export const ComponentImpactPanel: React.FC<ComponentImpactPanelProps> = ({
  document,
  component,
  acknowledged,
  onAcknowledgedChange,
}) => {
  const { t } = useI18n();
  const idPrefix = React.useId();
  const report = React.useMemo(
    () => componentImpactReport(document, component.id),
    [document, component.id],
  );
  const compName = (id: string) => document.components.find((c) => c.id.value === id)?.name ?? id;
  const nodeName = (id: string) => {
    for (const { nodes } of [...document.manifest.pages, ...document.components]) {
      const n = nodes.find((entry) => entry.id.value === id);
      if (n) return layerWord(n.name);
    }
    return id;
  };
  const pageName = (id: string | undefined) => document.manifest.pages.find((page) => page.id.value === id)?.name ?? "?";
  const empty = impactIsEmpty(report);
  const direct = new Set(report.direct_components.map((c) => c.value));

  return (
    <div className="lh-library-form" data-testid="component-impact" role="region" aria-label={t("impact.aria")}>
      <span className="lh-inspector-group-label">{t("impact.title")}</span>
      {empty ? (
        <p className="lh-inspector-hint" data-testid="impact-empty">
          {t("impact.empty", { name: component.name })}
        </p>
      ) : (
        <>
          <p className="lh-inspector-hint" data-testid="impact-components">
            {t("impact.components", {
              list:
                report.transitive_components.length === 0
                  ? t("impact.none")
                  : report.component_chains
                      .map((c) =>
                        t("impact.chain", {
                          name: compName(c.component_id.value),
                          how: direct.has(c.component_id.value) ? t("impact.direct") : t("impact.indirect"),
                          chain: c.chain.map((id) => compName(id.value)).join(" → "),
                        }),
                      )
                      .join("; "),
            })}
          </p>
          <p className="lh-inspector-hint" data-testid="impact-instances">
            {t("impact.instances", {
              count: report.dependent_instances.length,
              list:
                report.dependent_instances.length > 0
                  ? t("impact.instancesList", {
                      list: report.dependent_instances
                        .map((i) =>
                          i.owner === "page"
                            ? t("impact.onPage", { name: nodeName(i.instance_id.value), page: pageName(i.page_id?.value) })
                            : t("impact.inComponent", {
                                id: nodeName(i.instance_id.value),
                                component: compName(i.owner_component_id?.value ?? "?"),
                              }),
                        )
                        .join(", "),
                    })
                  : "",
            })}
          </p>
          <p className="lh-inspector-hint" data-testid="impact-frames">
            {t("impact.frames", {
              list:
                report.using_frames.length === 0
                  ? t("impact.none")
                  : [...new Set(report.using_frames.map((f) => nodeName(f.frame_id.value)))].join(", "),
            })}
          </p>
          <div className="lh-library-check">
            <input
              id={`${idPrefix}-impact-ack`}
              type="checkbox"
              checked={acknowledged}
              onChange={(e) => onAcknowledgedChange(e.currentTarget.checked)}
            />
            <label htmlFor={`${idPrefix}-impact-ack`}>{t("impact.ack")}</label>
          </div>
        </>
      )}
    </div>
  );
};
