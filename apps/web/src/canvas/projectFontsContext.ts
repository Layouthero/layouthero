// V5-E02: how a font field, wherever it sits, opens the fonts of the project.
import * as React from "react";

/** Null: there is nothing to manage here (a document that cannot be changed). */
export const ProjectFontsContext = React.createContext<(() => void) | null>(null);
