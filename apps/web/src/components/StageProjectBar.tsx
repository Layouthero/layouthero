import * as React from "react";
import { snapshotView } from "@layouthero/core";
import { createPortal } from "react-dom";
import { ChevronDown, Download, Globe, Image as ImageIcon, LayoutGrid, Package, Play, Settings } from "lucide-react";
import { matchPath, useLocation, useNavigate, type NavigateFunction } from "react-router-dom";
import { downloadProjectFile } from "../export/projectFile.ts";
import { onePiece, useI18n, type MessageKey } from "../i18n/index.ts";
import { playPath } from "../play/playNavigation.ts";
import { CommandIcon } from "../editor/commandIcons.tsx";
import type { NoticeLevel } from "../editor/useEditorSession.ts";
import { Button } from "./Button";
import { LocalProjectContext, type LocalProject } from "./LocalProjectContext.ts";
import { Menu, type MenuItem } from "./Menu.tsx";
import { Notice } from "./Notice.tsx";
import { HeaderSlotsContext } from "./shellSlots.ts";
import { goToSection } from "./StageLayout.tsx";
import { useMediaQuery } from "./useMediaQuery.ts";

/** From this width on, the bar of a project is a part of the header. */
export const HEADER_BAR_QUERY = "(min-width: 1000px)";

/** The part of the page of the files where an export of the menu is made. */
const DELIVER_PART = { files: "deliver-export-heading", images: "deliver-export-areas-heading" } as const;

/** The name of the project, which opens the menu of the project. */
export const ProjectNameMenu: React.FC<{ name?: string; items: MenuItem[] }> = ({ name, items }) => {
  const { t } = useI18n();
  return (
    <Menu
      label={t("design.menu.project")}
      triggerLabel={name ? t("design.menu.projectOf", { name }) : undefined}
      triggerClassName={`lh-button lh-button--ghost lh-button--compact lh-bar-menu${name ? " lh-bar-project" : ""}`}
      triggerContent={
        <>
          {name ? <span title={name}>{onePiece(name)}</span> : t("design.menu.project")}
          <ChevronDown size={13} aria-hidden="true" />
        </>
      }
      items={items}
    />
  );
};

export const PreviewButton: React.FC<{ onClick: () => void }> = ({ onClick }) => {
  const { t } = useI18n();
  return (
    <Button size="compact" variant="ghost" className="lh-bar-preview" aria-label={t("play.openAction")} title={t("play.openActionHint")} onClick={onClick} data-testid="open-prototype-preview">
      <Play size={14} aria-hidden="true" />
      <span className="lh-bar-text">{t("play.openShort")}</span>
    </Button>
  );
};

/** What a person takes out of the project: the first two are made on the page of the files, the project file at once. */
export const ExportMenu: React.FC<{ onDeliver?: (part: "files" | "images") => void; onProjectFile: () => void }> = ({ onDeliver, onProjectFile }) => {
  const { t } = useI18n();
  return (
    <Menu
      label={t("design.exportText")}
      triggerClassName="lh-button lh-button--primary lh-button--compact lh-bar-export"
      triggerContent={
        <>
          <Download size={14} aria-hidden="true" />
          <span className="lh-bar-text">{t("design.exportText")}</span>
          <ChevronDown size={13} aria-hidden="true" />
        </>
      }
      items={[
        ...(onDeliver
          ? [
              { id: "export-web", label: t("design.exportMenu.web"), icon: <Globe size={15} aria-hidden="true" />, onSelect: () => onDeliver("files") },
              { id: "export-images", label: t("design.exportMenu.images"), icon: <ImageIcon size={15} aria-hidden="true" />, onSelect: () => onDeliver("images") },
            ]
          : []),
        { id: "export-project", label: t("design.exportMenu.project"), icon: <Package size={15} aria-hidden="true" />, onSelect: onProjectFile, separatorBefore: onDeliver !== undefined },
      ]}
    />
  );
};

/** The last two entries of the menu of a project: out of it. */
export function appItems(t: (key: MessageKey) => string, go: (path: string) => void): MenuItem[] {
  return [
    { id: "projects", label: t("design.menu.allProjects"), icon: <LayoutGrid size={15} aria-hidden="true" />, onSelect: () => go("/projects"), separatorBefore: true },
    { id: "settings", label: t("nav.settings"), icon: <Settings size={15} aria-hidden="true" />, onSelect: () => go("/settings/preferences") },
  ];
}

/**
 * The name is changed on the list of projects, in its stored copy. What is not saved yet goes there first, and when it
 * cannot, the project stays open with the bar that says why.
 */
export async function renameOnProjectList(session: LocalProject["session"], projectId: string, returnTo: string, navigate: NavigateFunction): Promise<void> {
  if (session.getState()?.dirty) await session.save();
  if (session.getState()?.dirty) return;
  navigate("/projects", { state: { rename: projectId, returnTo } });
}

/**
 * The bar of the project on Plan, Explore, Review and Deliver: the name with its menu, the preview and the export stand
 * where they stand in Design, which draws its own bar because it has more to show.
 */
export const StageProjectBar: React.FC = () => {
  const project = React.useContext(LocalProjectContext);
  const { pathname } = useLocation();
  const stage = matchPath("/p/:projectId/:stage/*", pathname)?.params.stage ?? "";
  return project && ["plan", "explore", "review", "deliver"].includes(stage) ? <Bar project={project} stage={stage} /> : null;
};

const Bar: React.FC<{ project: LocalProject; stage: string }> = ({ project, stage }) => {
  const { t } = useI18n();
  const navigate = useNavigate();
  const location = useLocation();
  const slots = React.useContext(HeaderSlotsContext);
  const wide = useMediaQuery(HEADER_BAR_QUERY, true);
  const [notice, setNotice] = React.useState<{ text: string; level: NoticeLevel; at: number } | null>(null);
  const { session, commands, opened } = project;
  if (!wide || !slots.lead || !slots.actions) return null;

  const here = `${location.pathname}${location.search}`;
  const deliver = (part: "files" | "images") => {
    if (stage === "deliver" && goToSection(DELIVER_PART[part])) return;
    navigate(`/p/${opened.projectId}/deliver${part === "images" ? `#${DELIVER_PART.images}` : ""}`);
  };
  const projectFile = async () => {
    setNotice(null);
    const done = await downloadProjectFile(snapshotView(commands.getSnapshot()), { load: () => session.listAssets(), loadBrief: () => session.loadBrief() });
    setNotice({ text: done.message, level: done.ok ? "done" : "error", at: Date.now() });
  };
  return (
    <>
      {createPortal(
        <div className="lh-design-bar" role="group" aria-label={t("design.projectBar.aria")}>
          <ProjectNameMenu
            name={opened.title.trim() || undefined}
            items={[
              { id: "rename-project", label: t("design.renameProject"), icon: <CommandIcon id="rename-project" />, onSelect: () => void renameOnProjectList(session, opened.projectId, here, navigate) },
              ...appItems(t, navigate),
            ]}
          />
        </div>,
        slots.lead,
      )}
      {createPortal(
        <div className="lh-design-bar">
          <PreviewButton onClick={() => navigate(playPath(opened.projectId), { state: { returnTo: here } })} />
          <ExportMenu onDeliver={deliver} onProjectFile={() => void projectFile()} />
        </div>,
        slots.actions,
      )}
      {notice ? <Notice key={notice.at} level={notice.level} onClose={() => setNotice(null)}>{notice.text}</Notice> : null}
    </>
  );
};
