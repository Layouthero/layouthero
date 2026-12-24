import * as React from "react";

/**
 * A file let go beside a place that takes files does nothing. Without this the browser opens it, in a new tab or in
 * place of the project.
 * A file field takes its file by itself.
 */
export function useFileDropGuard(): void {
  React.useEffect(() => {
    const guard = (event: DragEvent) => {
      if (event.defaultPrevented || !event.dataTransfer?.types.includes("Files")) return;
      if (event.target instanceof Element && event.target.closest('input[type="file"]')) return;
      event.preventDefault();
      event.dataTransfer.dropEffect = "none";
    };
    window.addEventListener("dragover", guard);
    window.addEventListener("drop", guard);
    return () => {
      window.removeEventListener("dragover", guard);
      window.removeEventListener("drop", guard);
    };
  }, []);
}
