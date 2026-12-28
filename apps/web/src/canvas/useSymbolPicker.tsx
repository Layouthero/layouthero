// V5-E03: the symbols of an icon font as the editor holds them: one dialog, opened from a font field or a font row.
import * as React from "react";
import type { ProjectFont } from "@layouthero/core";
import { SymbolPickerDialog } from "./SymbolPicker.tsx";
import type { SymbolChoice } from "./symbolCommands.ts";

export function useSymbolPicker(host: {
  editable: boolean;
  /** Puts the symbol in, as the canvas does; a message when it could not. */
  insertSymbol: (choice: SymbolChoice) => string | null;
}): { openSymbols: ((font: ProjectFont) => void) | null; symbolPicker: React.ReactNode } {
  const [font, setFont] = React.useState<ProjectFont | null>(null);
  const latest = React.useRef(host);
  latest.current = host;

  const openSymbols = React.useCallback((wanted: ProjectFont) => setFont(wanted), []);
  return {
    openSymbols: host.editable ? openSymbols : null,
    symbolPicker:
      host.editable && font ? (
        <SymbolPickerDialog
          font={font}
          onClose={() => setFont(null)}
          onChoose={(choice) => latest.current.insertSymbol(choice)}
        />
      ) : null,
  };
}
