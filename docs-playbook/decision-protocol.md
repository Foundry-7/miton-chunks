# Decision Protocol

| Situation                                        | Action                                  |
| ------------------------------------------------ | --------------------------------------- |
| Two viable approaches, both reversible           | Decide, log in commit message, move on  |
| Reversible + materially affects user experience  | Ask, do not assume                      |
| Cross-cutting, breaks contracts, adds dependency | Write an ADR in `docs/decisions/` first |
| Unsure if reversible                             | Treat as irreversible, ask              |
| Need to ask the user (any case)                  | Use the structured `question` tool      |

When you ask the user, batch questions and offer a recommended option first.

---

## How to Ask

Use the **structured `question` tool**. Do not append a free-text question to the end of a response.
The tool enforces batching, marks a recommended option, and offers a type-your-own-answer fallback —
exactly the contract this protocol requires.

### Rules

- **Tool only.** Every user decision, clarification, or confirmation is routed through the
  `question` tool. Plain-text questions at the end of a response are prohibited.
- **Batch.** Submit all questions for a single decision in one tool call so the user answers them
  together.
- **Recommend first.** Mark the recommended option `(Recommended)` in its label and list it first.
  The user can still pick any other option or type their own.
- **Two-to-five options.** Fewer than two collapses to a statement; more than five becomes a
  multiple-choice test, not a decision.
- **Reusable header.** Keep the header ≤ 30 characters so it fits the tool's chip layout.

### If the structured tool is unavailable

Do not replace it with a free-text question. State that the decision is blocked, record the options
and recommendation in the working plan, and hand control back through a surface that provides the
structured `question` tool. Do not guess or silently choose a user-visible behaviour.

---

## ADR allocation and lifecycle

[`docs/decisions/README.md`](../../decisions/README.md) is the canonical index and numbering
authority. Read its §Numbering before drafting an ADR and use the next available number it declares.
Do not reuse an allocated number such as `0010`, and do not infer the next number from the highest
filename because the index records historical gaps.

Start a new decision as **Proposed**. It becomes **Accepted** only through the repository's decision
process. Keep the original accepted Context, Decision, Consequences and Alternatives intact; use a
dated amendment for non-decision evidence, or a new superseding ADR when the decision changes. See
[`docs/adr-closeout-contract.md`](../../adr-closeout-contract.md) §“Amendment versus immutability”.

The development trail sequences implementation. The ADR index records decisions; neither
`docs/active_context.md` nor `docs/implementation_tracker.md` is a second queue.
