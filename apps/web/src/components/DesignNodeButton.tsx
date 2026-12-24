import { useNavigate } from "react-router-dom";
import { useI18n } from "../i18n/index.ts";

/** The way from a remark about a layer to that layer on the canvas, the same in Review and Deliver. */
export function DesignNodeButton({
  projectId,
  pageId,
  nodeId,
  nameId,
  name,
  onSelect,
}: {
  projectId: string;
  pageId: string;
  nodeId: string;
  /** Id of the element that shows the layer name; it describes the button. */
  nameId: string;
  name: string;
  onSelect?: () => void;
}) {
  const navigate = useNavigate();
  const { t } = useI18n();
  return (
    <button
      type="button"
      className="lh-button lh-button--ghost lh-button--compact"
      aria-label={t("review.showInDesign", { name })}
      aria-describedby={nameId}
      onClick={() => {
        onSelect?.();
        navigate(`/p/${encodeURIComponent(projectId)}/design/${encodeURIComponent(pageId)}?node=${encodeURIComponent(nodeId)}`);
      }}
    >
      {t("review.showInDesignShort")}
    </button>
  );
}
