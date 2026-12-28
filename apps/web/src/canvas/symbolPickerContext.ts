// V5-E03: how a font field, wherever it sits, opens the symbols of a project font.
import * as React from "react";
import type { ProjectFont } from "@layouthero/core";

/** Null: there is nothing to open here (a document that cannot be changed). */
export const SymbolPickerContext = React.createContext<((font: ProjectFont) => void) | null>(null);
