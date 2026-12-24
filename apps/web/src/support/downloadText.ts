import { saveFile } from "./saveFile.ts";

/** Hands the person a text made in the browser. */
export const downloadText = (name: string, text: string, type: string): void => saveFile(name, new Blob([text], { type }));

export { saveFile as downloadFile };
