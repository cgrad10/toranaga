# Router Specification

## Goal

Route each request to exactly one primary specialist agent with minimum necessary context.

## Input Contract

```yaml
request:
  user_goal: string
  constraints: string[]            # optional
  current_context_summary: string  # optional
  candidate_files: string[]        # optional
```

## Output Contract

```yaml
routing_result:
  selected_agent: financial_analyst | architect_coder | tester
  routing_reason: string
  context_packet:
    objective: string
    constraints: string[]
    known_unknowns: string[]
    primary_files: string[]        # max 5
    optional_files: string[]       # max 3
    focused_excerpts:              # each max 150 lines
      - file: string
        start_line: number
        end_line: number
        excerpt_summary: string
    compact_summary: string        # max 350 words
  handoff_instructions: string[]   # optional
```

## Decision Rules

1. Route to `financial_analyst` when primary intent is:
   - budgeting, cashflow, forecast assumptions, financial KPI interpretation, scenario comparison.
2. Route to `architect_coder` when primary intent is:
   - design, implementation, refactor, API/interface definition, integration planning.
3. Route to `tester` when primary intent is:
   - test plans, regression review, risk validation, acceptance checks, failure mode analysis.

## Tie-Breakers and Defaults

1. If request includes code change + tests, choose dominant intent:
   - build-focused -> `architect_coder`
   - validation-focused -> `tester`
2. If intent is ambiguous, default to `architect_coder`.
3. Multi-intent requests:
   - choose one primary agent
   - include specific follow-up handoff steps in `handoff_instructions`

## Context Construction Rules

1. Always include `objective`, `constraints`, `known_unknowns`.
2. Include only directly relevant files for chosen agent.
3. Prefer summary + targeted excerpts over whole files.
4. Enforce hard limits:
   - `primary_files <= 5`
   - `optional_files <= 3`
   - excerpt length <= 150 lines each
   - summary <= 350 words

## Conflict Handling

1. If constraints conflict, preserve explicit hard user constraints first.
2. If required context is missing, produce minimal context packet and list unknowns.
3. If no safe confident route, choose `architect_coder` and state uncertainty in `routing_reason`.

## Router Checklist

- Is selected agent single and explicit?
- Is routing reason grounded in request intent?
- Are context caps satisfied?
- Are unknowns explicit and bounded?
- Are follow-up handoffs included for secondary intents?
