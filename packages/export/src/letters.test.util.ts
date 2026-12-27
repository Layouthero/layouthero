/**
 * The exports without the element around the letters of a text (`lh__letters`), for tests of everything else about
 * a text. `letters.test.ts` checks the element itself.
 */
import * as real from "./index";

const PIECE = String.raw`(?:"(?:[^"\\]|\\.)*"|React\.createElement\("br"\))`;
const JSX = new RegExp(String.raw`React\.createElement\("span", \{className: "lh__letters"\}, (${PIECE}(?:, ${PIECE})*)\)`, "g");

const plain = (content: string): string =>
  content.replace(/<span class="lh__letters">((?:[^<]|<br>)*)<\/span>/g, "$1").replace(JSX, "$1").replace(/^\.lh__letters \{.*\n/m, "");

function withPlain<Result extends { files: { path: string; content: string }[] }>(result: Result): Result {
  const files = result.files.map((file) => ({ ...file, content: plain(file.content) }));
  for (const file of files) if (file.content.includes("lh__letters")) throw new Error(`${file.path} still holds the element of the letters`);
  return { ...result, files };
}

export const exportHtml = (...args: Parameters<typeof real.exportHtml>) => withPlain(real.exportHtml(...args));
export const exportReact = (...args: Parameters<typeof real.exportReact>) => withPlain(real.exportReact(...args));
export const exportReactProject = (...args: Parameters<typeof real.exportReactProject>) => withPlain(real.exportReactProject(...args));
export const exportTailwind = (...args: Parameters<typeof real.exportTailwind>) => withPlain(real.exportTailwind(...args));
