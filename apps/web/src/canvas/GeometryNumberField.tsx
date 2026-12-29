import * as React from "react";
import type { Geometry } from "@layouthero/core";
import { NumberField, type NumberFieldProps } from "../components/NumberField.tsx";
import { useLiveGeometry } from "./livePicture.ts";

/** A side, a place or an angle of the selected layers. It follows a drag on the canvas. */
export const GeometryNumberField: React.FC<NumberFieldProps & { pageId: string | null; nodeIds: readonly string[]; field: keyof Geometry; stored: readonly number[]; resting?: number }> = ({ pageId, nodeIds, field, stored, resting, ...props }) => (
  <NumberField {...props} live={useLiveGeometry(pageId, nodeIds, field, stored, resting)} />
);
