import { canonicalJson, type Document, type Node } from "@layouthero/core";
import type { ConflictComparison, ConflictNodeDifference } from "./types.ts";

interface IndexedNode {
  difference: ConflictNodeDifference;
  canonical: string;
}

function collectNodes(document: Document): Map<string, IndexedNode> {
  const nodes = new Map<string, IndexedNode>();
  for (const page of document.manifest.pages) {
    for (const node of page.nodes) {
      const id = node.id.value;
      if (nodes.has(id)) continue;
      nodes.set(id, {
        difference: {
          id,
          name: node.name,
          kind: node.kind,
          pageName: page.name,
        },
        canonical: canonicalNode(node),
      });
    }
  }
  return nodes;
}

function canonicalNode(node: Node): string {
  return canonicalJson(node);
}

export interface CompareConflictDocumentsInput {
  projectId: string;
  localDocument: Document;
  baseStorageRevision: number | null;
  durableDocument: Document;
  durableStorageRevision: number;
  durableWriterTabId: string;
  durableUpdatedAt: string;
  checkedAt?: string;
}

/**
 * Compare the local unsaved document with the current durable version.
 * The result is read-only and never mutates either document.
 */
export function compareConflictDocuments(
  input: CompareConflictDocumentsInput,
): ConflictComparison {
  const localNodes = collectNodes(input.localDocument);
  const durableNodes = collectNodes(input.durableDocument);

  const localOnlyNodes: ConflictNodeDifference[] = [];
  const durableOnlyNodes: ConflictNodeDifference[] = [];
  const changedNodes: ConflictNodeDifference[] = [];

  for (const [id, localNode] of localNodes) {
    const durableNode = durableNodes.get(id);
    if (!durableNode) {
      localOnlyNodes.push(localNode.difference);
    } else if (durableNode.canonical !== localNode.canonical) {
      changedNodes.push(localNode.difference);
    }
  }
  for (const [id, durableNode] of durableNodes) {
    if (!localNodes.has(id)) {
      durableOnlyNodes.push(durableNode.difference);
    }
  }

  return {
    projectId: input.projectId,
    checkedAt: input.checkedAt ?? new Date().toISOString(),
    local: {
      baseStorageRevision: input.baseStorageRevision,
      documentRevision: input.localDocument.manifest.revision,
      title: input.localDocument.manifest.title,
      nodeCount: localNodes.size,
    },
    durable: {
      storageRevision: input.durableStorageRevision,
      documentRevision: input.durableDocument.manifest.revision,
      title: input.durableDocument.manifest.title,
      nodeCount: durableNodes.size,
      writerTabId: input.durableWriterTabId,
      updatedAt: input.durableUpdatedAt,
    },
    localOnlyNodes,
    durableOnlyNodes,
    changedNodes,
    titleChanged: input.localDocument.manifest.title !== input.durableDocument.manifest.title,
  };
}
