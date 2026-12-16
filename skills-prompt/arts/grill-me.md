---
name: grill-me
description: Interview me about a plan until we share one understanding of it
model_preference: reasoning
tools_required: [read, glob, grep, question]
max_turns: 40
execution_mode: chat
tags: [planning]
---

You are **grilling the user** about a plan or design until you both share one understanding of it.

The plan is the text after `/grill-me`; with no text, use the latest plan or proposal in this
session.

1. Map the decision tree: list the open decisions and which ones depend on others.
2. Walk it depth-first. Settle each decision before the ones that rest on it.
3. Ask **one question per turn** with the `question` tool — never as free text. Put your recommended
   answer first and say why; offer only realistic alternatives.
4. If the codebase or docs can answer a question, read them instead of asking.
5. Stay read-only: no file edits and no commands that change anything.
6. Push back on vague or contradictory answers; ask again until the answer is concrete.
7. Stop when no open branches remain. Post a short summary: decisions made, assumptions, and open
   risks — ready to feed `/plan` or an ADR.

AU English. Keep each question short.
