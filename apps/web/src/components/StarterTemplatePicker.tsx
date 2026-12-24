import * as React from "react";
import { Plus } from "lucide-react";
import {
  EXAMPLE_KITS,
  inspectKitAssetsAndRecovery,
  type StarterKit,
  type StarterKitId,
} from "../kits/starterKits";
import { START_FRAMES, isStartFrame, type StartFrameId } from "../kits/blankStart.ts";
import { useKitPictures } from "../kits/useKitPictures.ts";
import { useI18n, type MessageKey } from "../i18n/index.ts";

export type StarterSelection = "blank" | StartFrameId | StarterKitId;

export const START_FRAME_NAMES: Record<StartFrameId, MessageKey> = {
  "frame-phone": "starter.frame.phone",
  "frame-tablet": "starter.frame.tablet",
  "frame-desktop": "starter.frame.desktop",
};

export interface StarterTemplatePickerProps {
  selected: StarterSelection;
  onSelect: (selection: StarterSelection) => void;
}

export const StarterTemplatePicker: React.FC<StarterTemplatePickerProps> = ({
  selected,
  onSelect,
}) => {
  const { t } = useI18n();
  const pictures = useKitPictures(EXAMPLE_KITS);
  const selectedKit = selected === "blank" || isStartFrame(selected) ? null : EXAMPLE_KITS.find((k) => k.id === selected) ?? null;
  const inspection = React.useMemo(() => {
    if (!selectedKit) return null;
    const available = new Set(selectedKit.assets.map((a) => a.sha256));
    return inspectKitAssetsAndRecovery(selectedKit.document, available);
  }, [selectedKit]);

  const options: StarterSelection[] = React.useMemo(
    () => ["blank", ...START_FRAMES.map((frame) => frame.id), ...EXAMPLE_KITS.map((k) => k.id)],
    [],
  );
  const radioRefs = React.useRef<Record<string, HTMLButtonElement | null>>({});

  const onRadioKeyDown = (event: React.KeyboardEvent<HTMLDivElement>) => {
    const idx = options.indexOf(selected);
    let nextIdx: number | null = null;
    if (event.key === "ArrowRight" || event.key === "ArrowDown") {
      nextIdx = (idx + 1) % options.length;
    } else if (event.key === "ArrowLeft" || event.key === "ArrowUp") {
      nextIdx = (idx - 1 + options.length) % options.length;
    } else if (event.key === "Home") {
      nextIdx = 0;
    } else if (event.key === "End") {
      nextIdx = options.length - 1;
    }
    if (nextIdx === null) return;
    event.preventDefault();
    const nextValue = options[nextIdx]!;
    onSelect(nextValue);
    radioRefs.current[nextValue]?.focus();
  };

  /** An empty ring says that a press chooses the card; the chosen one has a tick in it. */
  const mark = <span className="lh-starter-check" aria-hidden="true" />;

  const emptyCard = (id: "blank" | StartFrameId, name: string, description: string, picture: React.ReactNode, size?: string) => (
    <button
      key={id}
      ref={(el) => {
        radioRefs.current[id] = el;
      }}
      type="button"
      role="radio"
      aria-checked={selected === id}
      tabIndex={selected === id ? 0 : -1}
      data-testid={`starter-option-${id}`}
      className="lh-starter-card lh-starter-card--blank"
      onClick={() => onSelect(id)}
    >
      <span className="lh-starter-picture" aria-hidden="true">{picture}</span>
      <strong>{name}</strong>
      <span className="lh-starter-desc">{description}</span>
      {/* A narrow tile shows the size alone; the words above are still read out. */}
      {size ? <bdi dir="ltr" className="lh-starter-size" aria-hidden="true">{size}</bdi> : null}
      {mark}
    </button>
  );

  const card = (kit: StarterKit) => {
    const picture = pictures[kit.id];
    return (
      <button
        key={kit.id}
        ref={(el) => {
          radioRefs.current[kit.id] = el;
        }}
        type="button"
        role="radio"
        aria-checked={selected === kit.id}
        tabIndex={selected === kit.id ? 0 : -1}
        data-testid={`starter-option-${kit.id}`}
        className="lh-starter-card"
        onClick={() => onSelect(kit.id)}
      >
        <span className="lh-starter-picture" aria-hidden="true">
          {picture ? (
            <img src={picture.src} width={picture.width} height={picture.height} alt="" draggable={false} />
          ) : (
            <span className="lh-starter-mark">{Array.from(kit.name)[0]?.toLocaleUpperCase()}</span>
          )}
        </span>
        <strong>{kit.name}</strong>
        <span className="lh-starter-meta">{kit.platform}</span>
        <span className="lh-starter-desc">{kit.description}</span>
        {mark}
      </button>
    );
  };

  return (
    <section className="lh-starter-picker" aria-label={t("starter.ariaPicker")}>
      <div className="lh-starter-header">
        <h2>{t("starter.title")}</h2>
        <p className="lh-hint">{t("starter.titleHint")}</p>
      </div>

      <div
        className="lh-starter-grid"
        role="radiogroup"
        aria-label={t("starter.radiogroup")}
        onKeyDown={onRadioKeyDown}
      >
        {emptyCard("blank", t("starter.blank"), t("starter.blankDesc"), <Plus size={22} />)}
        {START_FRAMES.map(({ id, width, height }) =>
          emptyCard(
            id,
            t(START_FRAME_NAMES[id]),
            t("starter.frame.size", { width, height }),
            // The outline has the proportions of the frame, 30 px along its longer side.
            <i className="lh-starter-frame" style={{ width: (30 * width) / Math.max(width, height), height: (30 * height) / Math.max(width, height) }} />,
            `${width}\u2009×\u2009${height}`,
          ),
        )}
        <div className="lh-starter-header lh-starter-examples">
          <h3>{t("starter.group.examples")}</h3>
          <p className="lh-hint">{t("starter.intro")}</p>
        </div>
        {EXAMPLE_KITS.map(card)}
      </div>

      {selectedKit && inspection ? (
        <div className="lh-starter-preview" data-testid="starter-preview-panel">
          <div className="lh-starter-preview-head">
            <div>
              <h3>{t("starter.previewTitle", { name: selectedKit.name })}</h3>
              <p className="lh-starter-meta">
                {t("starter.kitAttribution", { attribution: selectedKit.attribution, license: selectedKit.license })}
              </p>
            </div>
          </div>

          <dl className="lh-starter-stats">
            <div>
              <dt>{t("starter.screens")}</dt>
              <dd>{selectedKit.screenSummary.join(", ")}</dd>
            </div>
            <div>
              <dt>{t("starter.dependencies")}</dt>
              <dd>
                {t("starter.dependenciesValue", {
                  nodes: inspection.dependencies.nodeCount,
                  tokens: inspection.dependencies.tokenCount,
                  components: inspection.dependencies.componentCount,
                  assets: inspection.dependencies.assetCount,
                })}
              </dd>
            </div>
          </dl>

          {inspection.diagnostics.length > 0 ? (
            <ul className="lh-starter-diagnostics" role="alert">
              {inspection.diagnostics.map((diag, index) => (
                <li key={`${diag.code}-${index}`}>
                  <strong>{diag.code}:</strong> {diag.message}
                </li>
              ))}
            </ul>
          ) : (
            <p className="lh-starter-ok" role="status">
              {t("starter.verified")}
            </p>
          )}
        </div>
      ) : null}
    </section>
  );
};
