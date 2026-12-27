// V5-F05 (0.3.2): several design-token JSON files, each one mode of a collection. The files a person names as light
// and dark become the theme values of a token instead. The first other file is the default mode.
import { importTokensFromDtcg, type DtcgDiagnostic, type DtcgImportResult } from "./dtcg";
import { validateModes } from "./modes";
import { validateTokensAndBindings } from "./tokens";
import { validateTokenLibrary, type TokenCollection } from "./tokenLibrary";
import { TOKEN_IMPORT_LIMITS, modeImportIds, readTokenJson } from "./tokensStudio";
import type { Document, ModeValue, Token, TokenModes } from "./index";

export interface DtcgModeFile {
  /** The name of the mode. */
  mode: string;
  text: string;
}

export interface DtcgModeFilesOptions {
  /** The name of the collection. */
  collection: string;
  /** The mode names of the files that are the light and the dark theme. */
  light?: string;
  dark?: string;
}

interface Read {
  mode: string;
  /** By name. */
  tokens: Map<string, Token>;
  /** The name of each token id of the file. */
  names: Map<string, string>;
}

/** What a token is in one file, its reference by name. */
const said = (file: Read, token: Token): string =>
  JSON.stringify(token.alias ? { alias: file.names.get(token.alias.value) } : { value: token.value });

export function importDtcgModeFiles(files: readonly DtcgModeFile[], options: DtcgModeFilesOptions): DtcgImportResult {
  const warnings: DtcgDiagnostic[] = [];
  const stopped = (code: string, message: string): DtcgImportResult => ({ tokens: [], collections: [], warnings: [], errors: [{ code, message }] });
  if (files.length > TOKEN_IMPORT_LIMITS.sets) return stopped("TOO_MANY", `at most ${TOKEN_IMPORT_LIMITS.sets} files are read`);
  const bytes = files.reduce((sum, file) => sum + new TextEncoder().encode(file.text).length, 0);
  if (bytes > TOKEN_IMPORT_LIMITS.bytes) return stopped("TOO_LARGE", "the files are larger than 5 MB together");

  const read: Read[] = [];
  let values = 0;
  for (const { mode, text } of files) {
    const json = readTokenJson(text);
    if (!json.ok) return stopped(json.code, `${mode}: ${json.message}`);
    const result = importTokensFromDtcg(json.value);
    if (result.errors.length > 0) return stopped(result.errors[0]!.code, `${mode}: ${result.errors[0]!.message}`);
    values += result.tokens.length;
    warnings.push(...result.warnings.map((warning) => ({ ...warning, message: `${mode}: ${warning.message}` })));
    read.push({
      mode,
      tokens: new Map(result.tokens.map((token) => [token.name, token])),
      names: new Map(result.tokens.map((token) => [token.id.value, token.name])),
    });
  }
  if (values > TOKEN_IMPORT_LIMITS.values) return stopped("TOO_MANY", `at most ${TOKEN_IMPORT_LIMITS.values} values are read`);

  const light = read.find((file) => file.mode === options.light);
  const dark = read.find((file) => file.mode === options.dark);
  const modeFiles = read.filter((file) => file !== light && file !== dark);
  // Without a file for a mode, the light file and the dark one give a collection without modes.
  if (modeFiles.length === 0 && !light) return stopped("INVALID_FORMAT", "no file is a mode");
  const modeId = modeImportIds("mode");
  const modes = modeFiles.map((file) => ({ id: modeId(file.mode), name: file.mode }));
  const collection: TokenCollection = { id: { value: modeImportIds("col")(options.collection) }, name: options.collection, ...(modes.length > 0 ? { modes } : {}) };

  // The file each token is taken from: the light one, else the first that has it.
  const from = new Map<string, Read>();
  for (const file of [...(light ? [light] : []), ...modeFiles, ...(dark ? [dark] : [])]) {
    for (const name of file.tokens.keys()) if (!from.has(name)) from.set(name, file);
  }
  const first = light ?? modeFiles[0]!;
  const idOf = new Map([...from].map(([name, file]) => [name, file.tokens.get(name)!.id]));
  const aliasOf = (file: Read, token: Token) => (token.alias ? (idOf.get(file.names.get(token.alias.value)!) ?? null) : null);
  const stored = (file: Read, token: Token): ModeValue => {
    const alias = aliasOf(file, token);
    return alias ? { alias: alias.value } : { value: token.value };
  };

  const tokens: Token[] = [...from].map(([name, file]) => {
    const own = file.tokens.get(name)!;
    if (file !== first) warnings.push({ code: "ONLY_IN_A_MODE", path: name, message: `only '${file.mode}' and later files have it; ${modes.length > 0 ? "every mode takes" : "light and dark take"} that value` });
    const other = (source: Read): Token | undefined => {
      const found = source.tokens.get(name);
      if (!found) return undefined;
      if (found.kind.kind !== own.kind.kind) {
        warnings.push({ code: "KIND_DIFFERS", path: name, message: `'${source.mode}' has a ${found.kind.kind} there, not a ${own.kind.kind}; its value is left out` });
        return undefined;
      }
      return said(source, found) === said(file, own) ? undefined : found;
    };
    const modeValues = Object.fromEntries(
      modeFiles.slice(1).flatMap((source, index) => {
        const found = other(source);
        return found ? [[modes[index + 1]!.id, stored(source, found)] as const] : [];
      }),
    );
    const usual = modeFiles[0];
    if (file === light && usual && other(usual)) warnings.push({ code: "LIGHT_OVER_MODE", path: name, message: `'${usual.mode}' has another value than the light file; the light file's is kept` });
    const night = dark && dark !== file ? other(dark) : undefined;
    const alias = aliasOf(file, own);
    const token: Token = { ...own, alias, collection: collection.id };
    delete token.mode_values;
    if (night) {
      const value = aliasOf(dark!, night);
      token.modes = { ...token.modes, dark: value ? { alias: value.value } : night.value } as TokenModes;
    }
    if (Object.keys(modeValues).length > 0) token.mode_values = modeValues;
    return token;
  });

  const wrong =
    validateTokensAndBindings(tokens, [], []) ??
    validateTokenLibrary({ tokens, token_collections: [collection] }) ??
    validateModes({ tokens, token_collections: [collection], manifest: { pages: [] } as unknown as Document["manifest"], components: [] });
  return { tokens, collections: [collection], warnings, errors: wrong ? [{ code: wrong.code, message: wrong.message }] : [] };
}
