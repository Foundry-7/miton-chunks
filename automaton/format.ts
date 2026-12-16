/**
 * .miton file format — import and export WorkflowGraph as JSON.
 *
 * The exported format:
 *   {
 *     "format": "miton-workflow",
 *     "version": 2,
 *     "name": "...",
 *     "graph": { version: 2, name: "...", nodes: [...], edges: [...] }
 *   }
 *
 * The import validates format and version, and returns the embedded
 * WorkflowGraph.
 */

import type { WorkflowGraph } from './schema';

export interface MitonFile {
  format: 'miton-workflow';
  version: number;
  name: string;
  graph: WorkflowGraph;
}

export interface ImportError {
  code: string;
  message: string;
}

/**
 * Export a WorkflowGraph as a JSON string in the .miton format.
 */
export function exportGraph(graph: WorkflowGraph): string {
  const file: MitonFile = {
    format: 'miton-workflow',
    version: 2,
    name: graph.name,
    graph,
  };
  return JSON.stringify(file, null, 2);
}

/**
 * Import a WorkflowGraph from a JSON string.
 *
 * @returns The parsed WorkflowGraph, or an ImportError.
 */
export function importGraph(json: string): { graph: WorkflowGraph } | { error: ImportError } {
  let parsed: unknown;
  try {
    parsed = JSON.parse(json);
  } catch {
    return { error: { code: 'invalid_json', message: 'File is not valid JSON.' } };
  }

  if (typeof parsed !== 'object' || parsed === null) {
    return { error: { code: 'invalid_format', message: 'File is not a JSON object.' } };
  }

  const obj = parsed as Record<string, unknown>;

  if (obj.format !== 'miton-workflow') {
    return {
      error: {
        code: 'unknown_format',
        message: `Expected format "miton-workflow", got "${String(obj.format)}".`,
      },
    };
  }

  if (obj.version !== 2) {
    return {
      error: {
        code: 'version_mismatch',
        message: `Expected version 2, got ${String(obj.version)}.`,
      },
    };
  }

  const graph = obj.graph;
  if (typeof graph !== 'object' || graph === null) {
    return { error: { code: 'missing_graph', message: 'File is missing the graph field.' } };
  }

  const g = graph as Record<string, unknown>;
  if (!Array.isArray(g.nodes) || !Array.isArray(g.edges)) {
    return { error: { code: 'invalid_graph', message: 'Graph must have nodes and edges arrays.' } };
  }

  return { graph: graph as WorkflowGraph };
}
