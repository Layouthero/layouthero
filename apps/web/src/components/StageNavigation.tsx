import * as React from "react";
import { NavLink, useLocation } from "react-router-dom";
import { Layout, Grid, LayoutDashboard, ClipboardList, Rocket } from "lucide-react";
import { useI18n, type MessageKey } from "../i18n/index.ts";

const STAGES = [
  { key: "plan", labelKey: "nav.stage.plan" satisfies MessageKey, icon: Layout, route: "plan", id: 1 },
  { key: "explore", labelKey: "nav.stage.explore" satisfies MessageKey, icon: Grid, route: "explore", id: 8 },
  { key: "design", labelKey: "nav.stage.design" satisfies MessageKey, icon: LayoutDashboard, route: "design", id: 18 },
  { key: "review", labelKey: "nav.stage.review" satisfies MessageKey, icon: ClipboardList, route: "review", id: 33 },
  { key: "deliver", labelKey: "nav.stage.deliver" satisfies MessageKey, icon: Rocket, route: "deliver", id: 64 },
] as const;

export interface StageNavigationProps {
  projectId: string;
}

export const StageNavigation: React.FC<StageNavigationProps> = ({ projectId }) => {
  const { t } = useI18n();
  const location = useLocation();
  const currentStage = STAGES.find((s) => location.pathname.includes(`/${s.route}`));
  return (
    <nav className="lh-stages" aria-label={t("nav.stagesAria")}>
      {STAGES.map((stage) => {
        const isActive = currentStage?.key === stage.key;
        return (
          <NavLink
            key={stage.key}
            to={`/p/${projectId}/${stage.route}`}
            className={({ isActive: active }) =>
              `lh-stage-button ${active ? "lh-stage-button--active" : ""}`
            }
            aria-current={isActive ? "page" : undefined}
            title={t(stage.labelKey)}
          >
            <stage.icon size={16} aria-hidden="true" />
            <span className="lh-stage-label">{t(stage.labelKey)}</span>
          </NavLink>
        );
      })}
    </nav>
  );
};
