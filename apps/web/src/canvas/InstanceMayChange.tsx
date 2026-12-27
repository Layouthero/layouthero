// 0.3.6: "Instances may change" on a layer of a component's source. A section is on when its gate
// key is in the allow list and none of its keys is locked; turning it on adds the gate key when the
// old list never allowed it, turning it off locks the section's keys.
import * as React from "react";
import { lookKeySpellings, lookSectionsForLayer, type Operation } from "@layouthero/core";
import { useI18n } from "../i18n/index.ts";
import { ComponentSourceContext } from "./ComponentSource.tsx";
import { templateLayerOf } from "./componentPropertyEdits.ts";
import { InspectorSection } from "./InspectorSection.tsx";

export const InstanceMayChangeSection: React.FC<{ nodeId: string; disabled: boolean }> = ({ nodeId, disabled }) => {
  const { t } = useI18n();
  const actions = React.useContext(ComponentSourceContext);
  const list = React.useMemo(() => actions?.at(nodeId) ?? [], [actions, nodeId]);
  if (!actions || list.length === 0) return null;
  return (
    <InspectorSection id="instance-may-change" title={t("instMay.title")} open data-testid="instance-may-change">
      {list.map(({ component }) => {
        const layer = templateLayerOf(actions.document, component, nodeId);
        if (!layer) return null;
        const sections = lookSectionsForLayer(component, layer.id.value);
        const changedBy = (keys: readonly string[]) => {
          let count = 0;
          for (const page of actions.document.manifest.pages) {
            for (const candidate of page.nodes) {
              if (candidate.kind === "instance" && candidate.component_ref?.value === component.id.value
                && keys.some((key) => Object.prototype.hasOwnProperty.call(candidate.overrides, key))) count += 1;
            }
          }
          return count;
        };
        const toggle = (section: (typeof sections)[number], on: boolean) => {
          const missing = section.each
            ? section.keys.filter((key) => !lookKeySpellings(component, layer.id.value, key).some((spelling) => component.overrides_whitelist.includes(spelling)))
            : section.allowed ? [] : [section.gate];
          const patch: { overrides_whitelist?: string[]; locked_overrides?: string[] | null } = {};
          if (on) {
            if (missing.length > 0) patch.overrides_whitelist = [...component.overrides_whitelist, ...missing.map((key) => `${layer.id.value}.${key}`)];
            const locks = (component.locked_overrides ?? []).filter((key) => !section.allKeys.includes(key));
            patch.locked_overrides = locks.length > 0 ? locks : null;
          } else {
            patch.locked_overrides = [...new Set([...(component.locked_overrides ?? []), ...section.fullKeys])];
          }
          const operations: Operation[] = [{ kind: "UpdateComponent", id: component.id, patch }];
          actions.change(component, operations, on ? t("instMay.doneOn", { section: t(`instMay.${section.id}` as never), layer: layer.name }) : t("instMay.doneOff", { section: t(`instMay.${section.id}` as never), layer: layer.name }), on ? "done" : "info");
        };
        return (
          <div key={component.id.value} data-may-change-of={component.id.value}>
            {list.length > 1 ? <p className="lh-inspector-group-label">{component.name}</p> : null}
            {sections.map((section) => {
              const count = section.locked ? changedBy(section.allKeys) : 0;
              return (
                <div key={section.id} className="lh-inspector-row lh-inspector-row--wide">
                  <label className="lh-surface-check">
                    <input
                      type="checkbox"
                      checked={section.editable}
                      disabled={disabled}
                      onChange={(event) => toggle(section, event.currentTarget.checked)}
                    />
                    {t(`instMay.${section.id}` as never)}
                  </label>
                  {count > 0 ? <p className="lh-inspector-hint">{t("instMay.keep", { count })}</p> : null}
                </div>
              );
            })}
          </div>
        );
      })}
    </InspectorSection>
  );
};
