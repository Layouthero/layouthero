// Custom site files (`site.files.1`) over MCP: list (path and size), read one, and propose set/delete.
import { siteFileByteLength, type DocumentStore, type Operation } from "@layouthero/core";
import type { ProposalEngine } from "@layouthero/proposal";
import { proposeOperations } from "./proposeOperations";
import type { BuildDefaultToolsOptions, McpTool } from "./types";

/** Tools for managing custom site files (`site.files.1`) via proposals. */
export function buildSiteFileTools(
  store: DocumentStore,
  engine: ProposalEngine,
  options: BuildDefaultToolsOptions = {},
): McpTool[] {
  return [
    {
      name: "list_site_files",
      version: "1.0.0",
      description: "List custom text files of the website with their path and UTF-8 byte size (read-only)",
      inputSchema: {
        type: "object",
        properties: {},
        required: [],
        additionalProperties: false,
      },
      requiredScope: "preview",
      handler: async () => {
        const doc = store.getDocument();
        const files = (doc.manifest.site?.files ?? []).map((file) => ({
          path: file.path,
          size: siteFileByteLength(file.text),
        }));
        return { revision: store.getRevision(), files };
      },
    },
    {
      name: "read_site_file",
      version: "1.0.0",
      description: "Read the text contents of one custom site file by path (read-only)",
      inputSchema: {
        type: "object",
        properties: {
          path: { type: "string", description: "Relative path of the site file" },
        },
        required: ["path"],
        additionalProperties: false,
      },
      requiredScope: "preview",
      handler: async (args) => {
        if (typeof args.path !== "string" || args.path.length === 0) {
          throw new Error("path must be a non-empty string");
        }
        const doc = store.getDocument();
        const lower = args.path.toLowerCase();
        const found = (doc.manifest.site?.files ?? []).find((file) => file.path.toLowerCase() === lower);
        if (!found) {
          throw new Error(`Site file "${args.path}" not found`);
        }
        return {
          revision: store.getRevision(),
          path: found.path,
          size: siteFileByteLength(found.text),
          text: found.text,
        };
      },
    },
    {
      name: "set_site_file",
      version: "1.0.0",
      description: "Propose adding or replacing a custom UTF-8 text file on the exported website",
      inputSchema: {
        type: "object",
        properties: {
          path: { type: "string", description: "Relative path of the site file" },
          text: { type: "string", description: "Full UTF-8 text content of the file" },
          brief: { type: "string" },
        },
        required: ["path", "text"],
        additionalProperties: false,
      },
      requiredScope: "preview",
      handler: async (args) => {
        if (typeof args.path !== "string" || typeof args.text !== "string") {
          throw new Error("path and text must be strings");
        }
        const ops: Operation[] = [{ kind: "PutSiteFile", path: args.path, text: args.text }];
        const brief = typeof args.brief === "string" ? args.brief : `Set site file ${args.path}`;
        return proposeOperations(store, engine, options, ops, brief);
      },
    },
    {
      name: "delete_site_file",
      version: "1.0.0",
      description: "Propose deleting a custom site file by path",
      inputSchema: {
        type: "object",
        properties: {
          path: { type: "string", description: "Relative path of the site file to delete" },
          brief: { type: "string" },
        },
        required: ["path"],
        additionalProperties: false,
      },
      requiredScope: "preview",
      handler: async (args) => {
        if (typeof args.path !== "string" || args.path.length === 0) {
          throw new Error("path must be a non-empty string");
        }
        const ops: Operation[] = [{ kind: "DeleteSiteFile", path: args.path }];
        const brief = typeof args.brief === "string" ? args.brief : `Delete site file ${args.path}`;
        return proposeOperations(store, engine, options, ops, brief);
      },
    },
  ];
}
