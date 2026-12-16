# Durable workflow graph execution for agents (automaton)

**Copy this if:** Your agent workflows need to resume, be inspected mid-flight, and survive crashes as a persisted graph.

**Keywords:** workflow engine, durable execution, agent workflows, graph runner, typescript

A small durable workflow-graph runner (executor, subgraph executor,
topological sort, schema/validation, interpolation) extracted from
the original project's `the automaton package`, with the original project's attention publisher vendored
as `attention.ts` (303 lines, no imports) so the chunk stands alone.

## Steal it if

You need to run agent/tool workflows as a persistent, resumable graph
rather than an in-memory call chain.

## Notes on extraction

- The only `the shared package` surface used was `AttentionContext` +
  `createAttentionPublisher`; both now live in `./attention`.
- Tests are included and pass standalone (see root README).

Dec 2026 snapshot, unmaintained.
MIT — see `../LICENSE`.
