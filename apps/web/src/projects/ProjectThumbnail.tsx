import * as React from "react";
import { TriangleAlert } from "lucide-react";
import { LeftOutMark } from "../components/LeftOutNote.tsx";
import {
  projectThumbnailKey,
  type ProjectThumbnailState,
  type ProjectThumbnailSummary,
} from "./useProjectThumbnails.ts";
import { useI18n, type MessageKey } from "../i18n/index.ts";

function unavailableLabel(
  state: Extract<ProjectThumbnailState, { status: "unavailable" }>,
  t: (key: MessageKey) => string,
): string {
  switch (state.reason) {
    case "empty":
      return t("thumb.empty");
    case "stale":
      return t("thumb.stale");
    default:
      return t("thumb.unavailable");
  }
}

export const ProjectThumbnail: React.FC<{
  summary: ProjectThumbnailSummary;
  state?: ProjectThumbnailState;
}> = ({ summary, state }) => {
  const { t } = useI18n();
  const status = state?.status ?? "loading";
  const key = projectThumbnailKey(summary);
  const baseLabel = t("thumb.base", { title: summary.title, revision: summary.documentRevision });
  // Neutral placeholder until (or instead of) a real render: the project initial, never a stock image.
  const initial = Array.from(summary.title.trim())[0]?.toLocaleUpperCase() ?? "?";
  // Nothing was lost in an empty project, nor in one whose picture is a moment old; the other reasons are a fault.
  const said = state?.status === "unavailable" && state.reason !== "empty";
  const fault = said && state.reason !== "stale";

  return (
    <div
      className={said ? "lh-project-preview lh-project-preview--said" : "lh-project-preview"}
      data-testid="project-thumbnail"
      data-thumbnail-key={key}
      data-thumbnail-status={status}
      data-thumbnail-reason={state?.status === "unavailable" ? state.reason : undefined}
      data-thumbnail-width={state?.status === "ready" ? state.width : undefined}
      data-thumbnail-height={state?.status === "ready" ? state.height : undefined}
      aria-busy={status === "loading" ? true : undefined}
    >
      {state?.status === "ready" ? null : (
        <span className={fault ? "lh-project-preview-initial lh-project-preview-initial--alert" : "lh-project-preview-initial"} aria-hidden="true" data-testid="project-thumbnail-initial">
          {fault ? <TriangleAlert size={22} /> : initial}
        </span>
      )}
      {state?.status === "ready" ? (
        <img
          className="lh-project-thumbnail-image"
          data-testid="project-thumbnail-image"
          src={state.src}
          width={state.width}
          height={state.height}
          alt={t("thumb.alt", { base: baseLabel })}
          draggable={false}
        />
      ) : state?.status === "unavailable" ? (
        <span
          className="lh-project-preview-state"
          role="img"
          aria-label={t("thumb.unavailableAria", { label: unavailableLabel(state, t), base: baseLabel, message: state.message })}
          title={state.reason === "read-failed" ? `${state.message} ${t("thumb.openToRecover")}` : state.message}
          data-testid="project-thumbnail-unavailable"
        >
          <strong>{unavailableLabel(state, t)}</strong>
          {/* The card has room for one line; the rest is in the tip, is read out, and is said in full once the project is open. */}
          {state.reason === "empty" ? null : <span className="lh-sr-only">{state.message}</span>}
          {state.reason === "read-failed" ? <span className="lh-sr-only">{t("thumb.openToRecover")}</span> : null}
        </span>
      ) : (
        <span
          className="lh-project-preview-state"
          role="img"
          aria-label={t("thumb.loadingAria", { base: baseLabel })}
          data-testid="project-thumbnail-loading"
        >
          {t("thumb.loading")}
        </span>
      )}
      {state?.status === "ready" ? <LeftOutMark names={state.leftOut} /> : null}
    </div>
  );
};
