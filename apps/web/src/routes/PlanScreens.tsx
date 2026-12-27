// The screens of the plan as a row of pictures: what is planned stands next to what is drawn.
import * as React from "react";
import { Link } from "react-router-dom";
import { Frame } from "lucide-react";
import type { BriefDocument } from "@layouthero/core";
import { LeftOutMark } from "../components/LeftOutNote.tsx";
import { useI18n } from "../i18n/index.ts";
import type { FrameRasterResult } from "../play/framePreview.ts";
import { pictureShape, useFramePictures } from "../play/useFramePictures.ts";
import { useNearViewport } from "../projects/useNearViewport.ts";

interface PlanScreensProps {
  brief: BriefDocument;
  frames: ReadonlyArray<{ id: string; name: string }>;
  openPathOf: (nodeId: string) => string | null;
  /** The states of each screen in words, when no part below lists them. */
  withStates: boolean;
  draw: (frameId: string) => Promise<FrameRasterResult>;
}

export function PlanScreens({ brief, frames, openPathOf, withStates, draw }: PlanScreensProps): React.ReactElement {
  const { t } = useI18n();
  const { near, observe } = useNearViewport();
  const pictures = useFramePictures(near, draw);
  return (
    <ul className="lh-plan-screens" data-testid="plan-read-screens">
      {brief.screens.map((screen) => {
        const frame = frames.find((entry) => entry.id === screen.frameId);
        const missing = Boolean(screen.frameId) && !frame;
        const path = frame ? openPathOf(frame.id) : null;
        const requirement = brief.requirements.find((entry) => entry.id === screen.requirementId);
        const picture = frame ? pictures[frame.id] : undefined;
        const shape = picture?.ok ? pictureShape(picture.raster) : null;
        return (
          <li key={screen.id} ref={frame ? observe(frame.id) : undefined} data-link={path ? true : undefined}>
            <span className="lh-plan-screen-picture" data-picture={!frame ? "none" : picture ? (picture.ok ? "ready" : "failed") : "loading"} data-fit={shape?.fit} data-shape={picture?.ok && picture.raster.height > picture.raster.width ? "portrait" : undefined}>
              {picture?.ok ? <img src={picture.raster.src} alt="" style={shape?.style} draggable={false} /> : !frame || picture ? <Frame size={18} aria-hidden="true" /> : null}
              {picture?.ok ? <LeftOutMark names={picture.raster.leftOut} /> : null}
            </span>
            <strong>{screen.name}</strong>
            {requirement && requirement.title !== screen.name ? <p>{t("plan.read.fromRequirement", { title: requirement.title })}</p> : null}
            {withStates ? <p>{t("plan.read.states", { states: screen.states.map((state) => state.name).join(", ") })}</p> : null}
            {missing || !frame ? (
              <p className={missing ? "lh-plan-missing" : undefined} role={missing ? "status" : undefined}>{t(missing ? "plan.frameMissing" : "plan.noFrame")}</p>
            ) : path ? (
              <Link to={path} aria-label={t("plan.openFrame", { name: frame.name })} title={frame.name}>{t("plan.openScreen")}</Link>
            ) : (
              <p>{t("plan.read.screenFrame", { frame: frame.name })}</p>
            )}
          </li>
        );
      })}
    </ul>
  );
}
