import * as React from "react";
import { ConfirmDialog } from "../components/ConfirmDialog.tsx";
import { useI18n, type MessageKey } from "../i18n/index.ts";
import { pageLabel } from "../i18n/shownName.ts";
import { TechnicalDetails } from "../components/TechnicalDetails.tsx";
import {
  moveSectionBetweenDocuments,
  type IndexedDbCheckpointRepository,
  type MoveSectionFailure,
  type MoveSectionSuccess,
} from "../storage/index.ts";

export interface MoveSectionDialogProps {
  repository: IndexedDbCheckpointRepository;
  /** Project the section is taken from; null closes the dialog. */
  source: { projectId: string; title: string } | null;
  /** Every project the user can move to (the source is filtered out here). */
  projects: ReadonlyArray<{ projectId: string; title: string }>;
  onClose: () => void;
  onMoved: (info: {
    result: MoveSectionSuccess;
    sectionName: string;
    sourceTitle: string;
    targetTitle: string;
  }) => void;
}

interface SectionOption {
  key: string;
  pageId: string;
  pageName: string;
  sectionId: string;
  name: string;
  frames: number;
}

interface PageOption {
  id: string;
  name: string;
}

type Loaded<T> = { status: "loading" } | { status: "error" } | { status: "ready"; value: T };

/**
 * ED19: move a section (its frames, layers and images) to a page of another project. The copy is written and
 * read back from durable storage before the section is deleted from the source; a failure leaves the source as it was.
 */
export const MoveSectionDialog: React.FC<MoveSectionDialogProps> = ({
  repository,
  source,
  projects,
  onClose,
  onMoved,
}) => {
  const { t } = useI18n();
  const idPrefix = React.useId();
  const sourceId = source?.projectId ?? null;
  const [sections, setSections] = React.useState<Loaded<SectionOption[]>>({ status: "loading" });
  const [sectionKey, setSectionKey] = React.useState("");
  const [targetId, setTargetId] = React.useState("");
  const [pages, setPages] = React.useState<Loaded<PageOption[]>>({ status: "ready", value: [] });
  const [pageId, setPageId] = React.useState("");
  const [moving, setMoving] = React.useState(false);
  const [failure, setFailure] = React.useState<MoveSectionFailure | null>(null);
  const targets = projects.filter((project) => project.projectId !== sourceId);

  React.useEffect(() => {
    setSectionKey("");
    setTargetId("");
    setPageId("");
    setFailure(null);
    setMoving(false);
    if (!sourceId) return undefined;
    let cancelled = false;
    setSections({ status: "loading" });
    void repository.open(sourceId).then((opened) => {
      if (cancelled) return;
      if (!opened.ok) {
        setSections({ status: "error" });
        return;
      }
      const options: SectionOption[] = [];
      for (const page of opened.value.document.manifest.pages) {
        for (const section of page.sections ?? []) {
          options.push({
            key: `${page.id.value}::${section.id.value}`,
            pageId: page.id.value,
            pageName: page.name,
            sectionId: section.id.value,
            name: section.name,
            frames: section.frame_ids.length,
          });
        }
      }
      setSections({ status: "ready", value: options });
      if (options[0]) setSectionKey(options[0].key);
    });
    return () => {
      cancelled = true;
    };
  }, [repository, sourceId]);

  React.useEffect(() => {
    setPageId("");
    if (!targetId) {
      setPages({ status: "ready", value: [] });
      return undefined;
    }
    let cancelled = false;
    setPages({ status: "loading" });
    void repository.open(targetId).then((opened) => {
      if (cancelled) return;
      if (!opened.ok) {
        setPages({ status: "error" });
        return;
      }
      const list = opened.value.document.manifest.pages.map((page) => ({ id: page.id.value, name: page.name }));
      setPages({ status: "ready", value: list });
      if (list[0]) setPageId(list[0].id);
    });
    return () => {
      cancelled = true;
    };
  }, [repository, targetId]);

  const chosen = sections.status === "ready" ? sections.value.find((s) => s.key === sectionKey) : undefined;
  const ready = Boolean(source && chosen && targetId && pageId && !moving);

  const confirm = async () => {
    if (!source || !chosen || !targetId || !pageId) return;
    setMoving(true);
    setFailure(null);
    try {
      const result = await moveSectionBetweenDocuments({
        repository,
        sourceProjectId: source.projectId,
        sourcePageId: chosen.pageId,
        sectionId: chosen.sectionId,
        targetProjectId: targetId,
        targetPageId: pageId,
      });
      if (result.ok) {
        onMoved({
          result,
          sectionName: chosen.name,
          sourceTitle: source.title,
          targetTitle: targets.find((p) => p.projectId === targetId)?.title ?? "",
        });
      } else {
        setFailure(result);
      }
    } catch {
      setFailure({
        ok: false,
        stage: "target-write",
        message: "",
        originalPreserved: true,
        targetCopyConfirmed: false,
      });
    } finally {
      setMoving(false);
    }
  };

  return (
    <ConfirmDialog
      open={source !== null}
      onClose={() => {
        if (!moving) onClose();
      }}
      title={t("moveSection.title")}
      actions={
        <>
          <button
            type="button"
            className="lh-button lh-button--ghost lh-button--comfortable"
            data-testid="move-section-cancel"
            data-autofocus
            disabled={moving}
            onClick={onClose}
          >
            {t("sections.cancel")}
          </button>
          <button
            type="button"
            className="lh-button lh-button--primary lh-button--comfortable"
            data-testid="move-section-confirm"
            disabled={!ready}
            onClick={() => void confirm()}
          >
            {moving ? t("moveSection.moving") : t("moveSection.confirm")}
          </button>
        </>
      }
    >
      {source ? (
        <div data-testid="move-section-dialog" className="lh-library-form">
          <p>{t("moveSection.hint", { title: source.title })}</p>
          {sections.status === "loading" && <p role="status">{t("moveSection.loading")}</p>}
          {sections.status === "error" && <p role="alert">{t("moveSection.readFailed")}</p>}
          {sections.status === "ready" && sections.value.length === 0 && (
            <p role="status" data-testid="move-section-none">
              {t("moveSection.noSections")}
            </p>
          )}
          {sections.status === "ready" && sections.value.length > 0 && (
            <>
              <label htmlFor={`${idPrefix}-section`}>{t("moveSection.section")}</label>
              <select
                id={`${idPrefix}-section`}
                className="lh-inspector-input"
                value={sectionKey}
                onChange={(e) => setSectionKey(e.currentTarget.value)}
              >
                {sections.value.map((option) => (
                  <option key={option.key} value={option.key}>
                    {t("moveSection.sectionOption", {
                      name: option.name,
                      page: option.pageName,
                      frames: option.frames,
                    })}
                  </option>
                ))}
              </select>
              <label htmlFor={`${idPrefix}-target`}>{t("moveSection.target")}</label>
              <select
                id={`${idPrefix}-target`}
                className="lh-inspector-input"
                value={targetId}
                onChange={(e) => setTargetId(e.currentTarget.value)}
              >
                <option value="">{t("moveSection.pickTarget")}</option>
                {targets.map((project) => (
                  <option key={project.projectId} value={project.projectId}>
                    {project.title}
                  </option>
                ))}
              </select>
              {pages.status === "error" && <p role="alert">{t("moveSection.readFailed")}</p>}
              {targetId && pages.status === "ready" && (
                <>
                  <label htmlFor={`${idPrefix}-page`}>{t("moveSection.page")}</label>
                  <select
                    id={`${idPrefix}-page`}
                    className="lh-inspector-input"
                    value={pageId}
                    onChange={(e) => setPageId(e.currentTarget.value)}
                  >
                    {pages.value.map((page) => (
                      <option key={page.id} value={page.id}>
                        {pageLabel(page.name)}
                      </option>
                    ))}
                  </select>
                </>
              )}
              <p className="lh-inspector-hint">{t("moveSection.safety")}</p>
            </>
          )}
          {failure && (
            <div role="alert" data-testid="move-section-error">
              <p>{t(`moveSection.stage.${failure.stage}` as MessageKey, { names: failure.fonts?.join(", ") ?? "" })}</p>
              <p>
                {failure.originalPreserved ? t("moveSection.sourceKept") : t("moveSection.sourceMaybeChanged")}{" "}
                {failure.targetCopyConfirmed ? t("moveSection.copyConfirmed") : ""}
              </p>
              {failure.message ? (
                <TechnicalDetails text={failure.message} />
              ) : null}
            </div>
          )}
        </div>
      ) : null}
    </ConfirmDialog>
  );
};
