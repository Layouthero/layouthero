import * as React from "react";
import type { Geometry, Layout } from "@layouthero/core";
import { NumberField, type NumberFieldProps } from "../components/NumberField.tsx";
import { useLiveGeometry, useLiveSpacing } from "./livePicture.ts";

/** A side, a place or an angle of the selected layers. It follows a drag on the canvas. */
export const GeometryNumberField: React.FC<NumberFieldProps & { pageId: string | null; nodeIds: readonly string[]; field: keyof Geometry; stored: readonly number[]; resting?: number }> = ({ pageId, nodeIds, field, stored, resting, ...props }) => (
  <NumberField {...props} live={useLiveGeometry(pageId, nodeIds, field, stored, resting)} />
);

/** A gap or a padding of one auto layout. It follows its handle on the canvas. */
export const SpacingNumberField: React.FC<NumberFieldProps & { value: number; pageId: string | null; nodeId: string; of: (layout: Exclude<Layout, { kind: "none" }>) => number }> = ({ pageId, nodeId, of, ...props }) => (
  <NumberField {...props} live={useLiveSpacing(pageId, nodeId, of, props.value)} />
);
