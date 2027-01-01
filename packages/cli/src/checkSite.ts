// `layouthero check-site`: the checks for the pages or screens the export writes, in words.
// Checks never block: the exit code is 0 whatever the findings say; a page or screen that does not
// exist is a fatal error, as with the neighbours.
import { checkSite, splitDismissed, type SiteCheckRule, type SiteFinding } from "@layouthero/export";
import type { Document } from "@layouthero/core";
import type { LayoutProjection } from "@layouthero/quality";
import { withholding, type McpTool } from "@layouthero/mcp";
import { one } from "./args";

export interface CheckSiteInput {
  document: Document;
  assetHashes?: string[];
  /** The engine's boxes; without them nothing is said about layers the file does not place. */
  layoutProjections?: readonly LayoutProjection[];
}

/** What is left out when there is no engine to say where auto layout puts the layers. */
export const LAYOUT_NOT_CHECKED = "cut text and small targets inside auto layout are not checked";

const RULE_NAMES: Record<SiteCheckRule, string> = {
  IMAGE_MISSING_ALT: "Picture with no alt text",
  CONTROL_MISSING_NAME: "Button or link with no name",
  LINK_NO_ADDRESS: "Link with no address",
  LINK_TARGET_MISSING: "Link whose target is gone",
  LINK_TARGET_PRIVATE: "Link to a private layer",
  LINK_PLACE_ONE_WIDTH: "Link to a place of one width",
  HEADING_MISSING_H1: "No heading of the first level",
  HEADING_MULTIPLE_H1: "More than one heading of the first level",
  HEADING_SKIPPED_LEVEL: "A skipped heading level",
  MULTIPLE_MAIN: "More than one main area",
  NESTED_CONTROL: "Button or link inside another",
  LIST_NOT_KEPT: "List that could not stay a list",
  LANGUAGE_NOT_CHOSEN: "Page language not chosen",
  CONTRAST_LOW: "Low contrast",
  CONTRAST_MANUAL_REVIEW: "Contrast to check by hand",
  TARGET_TOO_SMALL: "Target too small to press",
  MISSING_FONT: "Missing font",
  MISSING_ASSET: "Missing file",
  TEXT_CLIPPED: "Text cut by its box",
  TEXT_TOO_LONG: "Text too long for its box",
};

/** The sentence for a finding, from its named parts. A private layer is named by id and rule only. */
export function checkSiteSentence(finding: SiteFinding): string {
  const name = RULE_NAMES[finding.rule].toLowerCase();
  if (finding.private && finding.layerId) return `Layer ${finding.layerId}: ${name}.`;
  // A layer without a name is told apart by its id.
  const own = finding.layerName?.trim() ? `“${finding.layerName}”` : `layer ${finding.layerId ?? ""}`;
  // Four layers "Photo" on a page: the layer around says which one.
  const quoted = finding.parentName?.trim() ? `${own} in “${finding.parentName}”` : own;
  switch (finding.rule) {
    case "IMAGE_MISSING_ALT":
      return `${quoted} is a picture with no alt text and is not marked decorative.`;
    case "CONTROL_MISSING_NAME":
      return `${quoted} is a ${finding.parts.tag === "a" ? "link" : "button"} with no name.`;
    case "LINK_NO_ADDRESS":
      return `${quoted} is a link with no address.`;
    case "LINK_TARGET_MISSING":
      return `${quoted} has a link whose target is gone.`;
    case "LINK_TARGET_PRIVATE":
      return `${quoted} has a link to a private layer.`;
    case "LINK_PLACE_ONE_WIDTH":
      return `${quoted} has a link to a place that is not on every width of its screen.`;
    case "HEADING_MISSING_H1":
      return `Page “${finding.pageName}” has no h1.`;
    case "HEADING_MULTIPLE_H1":
      return `${quoted} is another h1: the page has ${finding.parts.count} of them.`;
    case "HEADING_SKIPPED_LEVEL":
      return `${quoted} jumps from h${finding.parts.from} to h${finding.parts.to}.`;
    case "MULTIPLE_MAIN":
      return `${quoted} is another main: the page has ${finding.parts.count} of them.`;
    case "NESTED_CONTROL":
      return `${quoted} is a control inside another control.`;
    case "LIST_NOT_KEPT":
      return `${quoted} could not stay a list, so it is written as boxes.`;
    case "LANGUAGE_NOT_CHOSEN":
      return `The language of page “${finding.pageName}” is not chosen.`;
    case "CONTRAST_LOW":
      return finding.parts.ratio !== undefined
        ? `${name} on ${quoted}: ${finding.parts.ratio}:1, needs ${finding.parts.threshold}:1.`
        : `${name} on ${quoted}.`;
    default:
      return finding.layerId ? `${name} on ${quoted}.` : `${name} on page “${finding.pageName}”.`;
  }
}

/** The findings in words: one group per page or screen, one line per finding. */
export function checkSiteLines(input: CheckSiteInput, findings: SiteFinding[], dismissed = 0): string[] {
  const lines = [
    `Site checks: ${input.document.manifest.title}, revision ${input.document.manifest.revision}. ${findings.length} finding${findings.length === 1 ? "" : "s"}.${dismissed > 0 ? ` Dismissed: ${dismissed}.` : ""}`,
  ];
  let current: string | undefined;
  for (const finding of findings) {
    const group = finding.screenName ? `Page “${finding.pageName}”, screen “${finding.screenName}”` : `Page “${finding.pageName}”`;
    if (group !== current) {
      current = group;
      lines.push("", group);
    }
    lines.push(`  ${finding.level.padEnd(7)} ${checkSiteSentence(finding)}`);
  }
  return lines;
}

export function runCheckSite(input: CheckSiteInput, args: string[], print: (line: string) => void): boolean {
  const { listed: findings, dismissed } = splitDismissed(input.document, checkSite(input.document, {
    ...(one(args, "--page") ? { page: one(args, "--page") } : {}),
    ...(one(args, "--screen") ? { screen: one(args, "--screen") } : {}),
    ...(input.assetHashes !== undefined ? { assetHashes: input.assetHashes } : {}),
    ...(input.layoutProjections !== undefined ? { layoutProjections: input.layoutProjections } : {}),
  }));
  if (args.includes("--json")) {
    print(JSON.stringify({
      documentId: input.document.manifest.document_id.value,
      revision: input.document.manifest.revision,
      finding_count: findings.length,
      dismissed_count: dismissed.length,
      findings,
    }, null, 2));
  } else {
    for (const line of checkSiteLines(input, findings, dismissed.length)) print(line);
  }
  return true;
}

/** The `check_site` MCP tool, over the document the server currently holds. `layout` asks the engine for its boxes. */
export function buildCheckSiteTool(
  getDocument: () => Document,
  options: { includeHidden?: boolean; layout?: (document: Document) => Promise<readonly LayoutProjection[] | undefined> } = {},
): McpTool {
  return {
    name: "check_site",
    version: "1.0.0",
    description: "Check the pages or screens the export writes: alt text, names, addresses, headings, landmarks, language, and the existing quality rules (read-only). Findings never block an export. Dismissed findings are counted apart and not listed. Withheld layers are left out of what an agent is told",
    inputSchema: {
      type: "object",
      properties: {
        page: { type: "string", description: "One page, by its name" },
        screen: { type: "string", description: "One screen of a website for different widths, by its name" },
        assetHashes: { type: "array", items: { type: "string" }, description: "Known asset hashes; without them the missing-asset rule is not run" },
      },
      required: [],
      additionalProperties: false,
    },
    requiredScope: "preview",
    handler: async (args) => {
      const document = getDocument();
      const layoutProjections = await options.layout?.(document);
      const withheld = withholding(document, { includeHidden: options.includeHidden });
      const told = checkSite(document, {
        ...(typeof args.page === "string" ? { page: args.page } : {}),
        ...(typeof args.screen === "string" ? { screen: args.screen } : {}),
        ...(Array.isArray(args.assetHashes) ? { assetHashes: args.assetHashes as string[] } : {}),
        ...(layoutProjections ? { layoutProjections } : {}),
      }).map(({ parentName, ...finding }) => (
        // A name around the layer that says too much is left out; the finding stays.
        parentName === undefined || withheld.mentions(parentName) ? finding : { ...finding, parentName }
      )).filter((finding) => !finding.private && (!finding.layerId || !withheld.has(finding.layerId)) && !withheld.mentions(JSON.stringify(finding)));
      const { listed: findings, dismissed } = splitDismissed(document, told);
      return {
        revision: document.manifest.revision,
        finding_count: findings.length,
        dismissed_count: dismissed.length,
        findings: findings.slice(0, 100),
        truncated: findings.length > 100,
        ...(layoutProjections ? {} : { not_checked: `The engine is not there: ${LAYOUT_NOT_CHECKED}` }),
        ...withheld.notice,
      };
    },
  };
}
