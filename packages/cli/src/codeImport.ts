// AI15: `layouthero code import`: a page of a folder the person names becomes a project with editable
// layers, a source map and a report of what was left out. The page is read as text: no script runs,
// nothing is fetched and no file outside the folder is opened.
import { randomUUID } from "node:crypto";
import { basename, dirname, relative, resolve } from "node:path";
import { realpathSync } from "node:fs";
import { packArchive, parseId } from "@layouthero/core";
import { importCodePage, parseHtml, type HtmlElement, type HtmlNode } from "@layouthero/platform";
import { need, one, readInside, writeNewFolder } from "./args";
import { safeText } from "./changePreview";

const MAX_PAGE_BYTES = 1024 * 1024;

interface Gap {
  code: string;
  dom_path: string | null;
  message: string;
}

/** The page's own styles in document order: <style> elements and style sheets inside the folder. */
function pageCss(html: string, root: string, pageDir: string, gaps: Gap[]): string {
  const gap = (code: string, message: string): void => void gaps.push({ code, dom_path: null, message });
  const parts: string[] = [];
  const visit = (nodes: HtmlNode[]): void => {
    for (const node of nodes) {
      if (node.type !== "element") continue;
      const element: HtmlElement = node;
      if (element.tag === "style") {
        for (const child of element.children) if (child.type === "text") parts.push(child.text);
        if (element.attrs.media) gap("CSS_RULE_UNSUPPORTED", `<style media="${element.attrs.media}"> is read for every width.`);
      } else if (element.tag === "link" && /\bstylesheet\b/i.test(element.attrs.rel ?? "")) {
        const href = element.attrs.href ?? "";
        if (/^([a-z][a-z0-9+.-]*:|\/\/)/i.test(href)) {
          gap("EXTERNAL_ASSET_UNSUPPORTED", `Style sheet ${href} is outside the folder and was not fetched.`);
          continue;
        }
        let path = href.replace(/[?#].*$/, "");
        try {
          path = decodeURIComponent(path);
        } catch {
          // Kept as written: the file is then simply not found.
        }
        const bytes = readInside(root, path.startsWith("/") ? `.${path}` : relative(root, resolve(pageDir, path)), MAX_PAGE_BYTES);
        if (bytes) parts.push(bytes.toString("utf8"));
        else gap("EXTERNAL_ASSET_UNSUPPORTED", `Style sheet ${href} is missing, too large or outside the folder and was not read.`);
      }
      for (const [name, value] of Object.entries(element.attrs)) {
        if (/^on[a-z]+$/.test(name)) gap("SCRIPT_NOT_EXECUTED", `${name} on <${element.tag}> is a script and was ignored: ${value.slice(0, 80)}`);
      }
      visit(element.children);
    }
  };
  visit(parseHtml(html));
  // Statements without a block would swallow the rule after them.
  return parts.join("\n").replace(/\/\*[\s\S]*?\*\//g, "").replace(/@(import|charset|namespace|layer)\b[^;{}]*;/gi, (rule) => {
    gap("CSS_RULE_UNSUPPORTED", `${rule.trim()} was not followed.`);
    return "";
  });
}

export async function runImport(args: string[], print: (line: string) => void): Promise<boolean> {
  const page = args[0];
  if (!page || page.startsWith("--")) throw new Error("code import requires an .html file");
  const out = need(args, "--out");
  const file = realpathSync(page);
  const root = realpathSync(one(args, "--root") ?? dirname(page));
  const width = Number(one(args, "--width") ?? 1280);
  if (!Number.isInteger(width) || width < 200 || width > 4000) throw new Error("--width must be a whole number from 200 to 4000");
  const name = relative(root, file);
  const bytes = readInside(root, name, MAX_PAGE_BYTES);
  if (!bytes) throw new Error(`the page must be a file of at most ${MAX_PAGE_BYTES} bytes inside ${safeText(root)}`);
  const html = bytes.toString("utf8");
  const gaps: Gap[] = [];
  const css = pageCss(html, root, dirname(file), gaps);
  const result = importCodePage({ page_name: name, html, css }, { flow: true, viewport_width: width, document_id: randomUUID(), project_id: randomUUID(), title: basename(name).replace(/\.html?$/i, "") });
  const { document, report } = result;
  const now = new Date().toISOString();
  document.manifest.created_at = now;
  document.manifest.updated_at = now;
  document.manifest.pages[0]!.id = parseId(randomUUID());
  report.missing.unshift(...(gaps as typeof report.missing));
  report.missing_summary = {};
  for (const entry of report.missing) report.missing_summary[entry.code] = (report.missing_summary[entry.code] ?? 0) + 1;
  const archive = await packArchive({ document, assets: {}, manifest: { assets: {} } });
  if (!archive.ok || !archive.bytes) throw new Error(`could not pack the project: ${archive.errors.join("; ")}`);
  const json = (value: unknown): string => `${JSON.stringify(value, null, 2)}\n`;
  writeNewFolder(out, {
    "page.lhproj": archive.bytes,
    "source-map.json": json({ schema: "layouthero-source-map-v1", page: name, width, document_id: document.manifest.document_id.value, entries: result.source_map }),
    "report.json": json(report),
  });
  print(`Imported ${safeText(name)} at ${width} px: ${report.supported.frames} frames and ${report.supported.text_layers} text layers, all editable; no picture of the page.`);
  print(`Scripts run: 0. Requests sent: 0. Left out or changed: ${report.missing.length}`);
  for (const entry of report.missing) print(`  ${entry.code}${entry.dom_path ? ` ${safeText(entry.dom_path)}` : ""}: ${safeText(entry.message)}`);
  print(`Written to ${out}: page.lhproj (open it in LayoutHero), source-map.json, report.json`);
  return true;
}
