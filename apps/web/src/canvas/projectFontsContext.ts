// V5-E02: how a font field, wherever it sits, opens the fonts of the project.
import * as React from "react";

/** Null: there is nothing to manage here (a document that cannot be changed). */
export const ProjectFontsContext = React.createContext<(() => void) | null>(null);

/** Opens "Replace missing fonts". Null: nothing is missing, or the document cannot be changed. */
export const ReplaceFontsContext = React.createContext<(() => void) | null>(null);
