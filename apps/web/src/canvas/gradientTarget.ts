// Which gradient has its handles on the canvas. The inspector asks for them and the canvas shows them.
import * as React from "react";

export interface GradientTarget {
  nodeId: string;
  of: "fill" | "stroke";
  /** The fill or stroke of the layer. */
  id: string;
}

export interface GradientEditing {
  target: GradientTarget | null;
  setTarget: (target: GradientTarget | null) => void;
}

/** Missing outside the editor: the inspector then offers no handles. */
export const GradientEditContext = React.createContext<GradientEditing | null>(null);
