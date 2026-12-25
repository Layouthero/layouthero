// V5-E02: the "Project fonts" dialog as the editor holds it: what adding and removing a file does, and font
// files let go on the window.
import * as React from "react";
import { fontUses, type ApplyResult, type CommandResult, type Document, type FontUses, type Operation } from "@layouthero/core";
import { FONT_FILE_NAME, type PreparedFont } from "../canvas/projectFontFile.ts";
import { commandErrorText } from "../i18n/commandErrors.ts";
import { ProjectFontsDialog, type FontChange } from "./ProjectFontsDialog.tsx";

export interface ProjectFontsHost {
  /** Null: the project cannot be changed, so there is no dialog. */
  document: Document | null;
  run: ((batch: { expected_revision: number; operations: Operation[] }) => CommandResult<ApplyResult>) | undefined;
  sizes: Readonly<Record<string, number>>;
  /** The characters of the chosen text layer, to try a typeface with. */
  sampleText?: string;
  /** Keeps the bytes with the project; a message when they were not kept. */
  keep: (prepared: PreparedFont) => Promise<string | null>;
}

/** Whether a drag can hold a font file. Its name is not known before the drop, and many systems give a font no type. */
function mayHoldFont(transfer: DataTransfer): boolean {
  return [...transfer.items].some((item) => item.kind === "file" && (item.type === "" || item.type.includes("font")));
}

/** A drop on a file field, or in a dialog that is not this one, is not for the editor. */
function takenElsewhere(target: EventTarget | null): boolean {
  if (!(target instanceof Element)) return false;
  if (target.closest('input[type="file"]')) return true;
  const dialog = target.closest("[role=dialog]");
  return dialog !== null && dialog.querySelector('[data-testid="project-fonts"]') === null;
}

export function useProjectFonts(host: ProjectFontsHost): { openFonts: (() => void) | null; fontsDialog: React.ReactNode } {
  const [open, setOpen] = React.useState(false);
  const [dropped, setDropped] = React.useState<readonly File[]>([]);
  const latest = React.useRef(host);
  latest.current = host;
  const editable = host.document !== null && host.run !== undefined;

  React.useEffect(() => {
    if (!editable) return undefined;
    // Capture, so this is heard before the guard that turns away files nothing takes.
    const over = (event: DragEvent) => {
      if (!event.dataTransfer?.types.includes("Files") || takenElsewhere(event.target) || !mayHoldFont(event.dataTransfer)) return;
      event.preventDefault();
      event.dataTransfer.dropEffect = "copy";
    };
    const drop = (event: DragEvent) => {
      if (takenElsewhere(event.target)) return;
      const files = [...(event.dataTransfer?.files ?? [])].filter((file) => FONT_FILE_NAME.test(file.name));
      if (files.length === 0) return;
      // Not stopped: the canvas still takes the pictures of the same drop.
      event.preventDefault();
      setDropped((current) => [...current, ...files]);
      setOpen(true);
    };
    window.addEventListener("dragover", over, true);
    window.addEventListener("drop", drop, true);
    return () => {
      window.removeEventListener("dragover", over, true);
      window.removeEventListener("drop", drop, true);
    };
  }, [editable]);

  const onAdd = async (prepared: PreparedFont): Promise<string | null> => {
    const fault = await latest.current.keep(prepared);
    if (fault !== null || prepared.listed) return fault;
    const { document, run } = latest.current;
    if (!document || !run) return commandErrorText({ code: "FORBIDDEN" });
    const result = run({ expected_revision: document.manifest.revision, operations: [{ kind: "AddProjectFont", font: prepared.font }] });
    return result.ok ? null : commandErrorText(result.error);
  };

  const onChange = (operation: Operation): FontChange => {
    const { document, run } = latest.current;
    if (!document || !run) return { ok: false, message: commandErrorText({ code: "FORBIDDEN" }) };
    const result = run({ expected_revision: document.manifest.revision, operations: [operation] });
    if (result.ok) return { ok: true };
    const uses: FontUses | undefined =
      result.error.code === "FONT_IN_USE" && operation.kind === "RemoveProjectFont" ? fontUses(document, operation.sha256) : undefined;
    return { ok: false, message: commandErrorText(result.error), ...(uses ? { uses } : {}) };
  };

  const onDroppedTaken = React.useCallback(() => setDropped([]), []);
  const openFonts = React.useCallback(() => setOpen(true), []);

  return {
    openFonts: editable ? openFonts : null,
    fontsDialog:
      editable && open ? (
        <ProjectFontsDialog
          open
          onClose={() => setOpen(false)}
          document={host.document!}
          sizes={host.sizes}
          sampleText={host.sampleText}
          dropped={dropped}
          onDroppedTaken={onDroppedTaken}
          onAdd={onAdd}
          onChange={onChange}
        />
      ) : null,
  };
}
