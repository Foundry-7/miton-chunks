# Automaton design

## Problem

Agent workflows (plan → steps → tools → subgraphs) outlive single
process runs and single turns. An in-memory call chain can't resume,
can't be inspected mid-flight, and loses work on crash. the original project needed
workflow execution that is a durable graph, not a call stack.

## Decisions

- **Graph is data.** A workflow is a validated node graph
  (`schema.ts`, `validate.ts`, `topoSort.ts`); execution walks it
  (`executor.ts`, `subgraphExecutor.ts`) rather than interpreting
  nested callbacks. Validation errors are typed
  (`GraphValidationError`, `NodeExecutionError`), not strings.
- **Stall detection is a first-class outcome.** `DEFAULT_WORKFLOW_STALL_MS`
  (60s) turns "hung node" into a reported stall instead of a silent
  eternal run.
- **Attention is injected, never imported.** The publisher seam
  (`attention.ts`, vendored here) lets the host observe progress
  without the engine knowing about UI or stores — the sink is a
  parameter with sensible no-op defaults.
- **Subgraphs compose.** `runSubgraph` executes a subgraph as a node
  equivalent, keeping nesting explicit in results
  (`RunSubgraphResult`) instead of flattening history.

## Alternatives rejected

- *Async/await chains as workflows* — unresumable, uninspectable.
- *External workflow engines as a hard dependency* — heavyweight for
  an embedded agent runtime; this stays a library.

## Dated assumptions

Dec 2026. Persistence adapters are host-supplied (see MECHANICS);
the graph/schema formats are the author's — treat this as a worked
engine to adapt, not a stable standard.
