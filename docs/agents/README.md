# Agent Orchestration

This directory defines a prompt-spec orchestration layer to improve context usage per agent.

## Scope

- Documentation-first contracts only.
- Intent-based single-agent routing.
- Three specialist sub-agents:
  - Financial Analyst
  - Architect/Coder
  - Tester

## Directory

- `router.md`: routing contract and decision logic.
- `financial-analyst.md`: finance reasoning contract.
- `architect-coder.md`: implementation/design contract.
- `tester.md`: validation/regression contract.
- `examples.md`: sample requests and expected routed behavior.

## Router Model

- The router chooses one primary agent per request.
- If intent is ambiguous, default route is `architect_coder`.
- If request has multiple intents, route by primary intent and include follow-up handoff notes.

## Context Budget Policy (Balanced Caps)

- Max files per context packet: 5 primary + 3 optional.
- Max excerpt per file: 150 lines.
- Max summary size: 350 words.
- Required packet fields:
  - Objective
  - Constraints
  - Known unknowns
- Exclusions:
  - Unrelated modules/directories
  - Duplicate excerpts
  - Verbose logs/raw dumps unless explicitly requested

## Operating Flow

1. Normalize request and constraints.
2. Classify intent using `router.md`.
3. Build bounded context packet for selected agent.
4. Execute selected sub-agent prompt contract.
5. Return response in that agent's output schema.

## Failure Behavior

- Missing critical context: sub-agent returns a missing-context request block.
- Conflicting constraints: router marks conflict and applies explicit user hard constraints first.
- Unknown route: use `architect_coder` fallback and include routing rationale.
