import * as React from "react";
import { Button } from "./Button";
import { useLocation } from "react-router-dom";
import { useI18n } from "../i18n/index.ts";

export interface ProjectSwitcherProps {
  project: { name: string; branch: string };
  onChange?: (projectId: string) => void;
}

export const ProjectSwitcher: React.FC<ProjectSwitcherProps> = ({ project, onChange }) => {
  const { t } = useI18n();
  const location = useLocation();
  const isProjects = location.pathname === "/projects" || location.pathname === "/projects/new";
  return (
    <div className="lh-project-switcher" role="group" aria-label={t("nav.projectSwitcherAria")}>
      <Button variant="ghost" size="compact" disabled={isProjects} onClick={() => onChange?.("")}>
        {project.name}
      </Button>
    </div>
  );
};
