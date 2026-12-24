/** How long the browser may take to begin: on a busy computer it reads the address well after the press. */
export const FILE_KEPT_MS = 60_000;

/**
 * Hands the person a file made in the browser. The address is given back late: taken away at once, a download that has
 * not begun yet is lost, and nobody is told.
 */
export function saveFile(name: string, content: Blob): void {
  const url = URL.createObjectURL(content);
  try {
    const link = window.document.createElement("a");
    link.href = url;
    link.download = name;
    link.click();
  } finally {
    setTimeout(() => {
      try {
        URL.revokeObjectURL(url);
      } catch {
        // Only memory is at stake here.
      }
    }, FILE_KEPT_MS);
  }
}
