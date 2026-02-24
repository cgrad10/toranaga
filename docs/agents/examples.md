# Routing Examples

These examples show expected router behavior and bounded context packets.

## Example 1

Request: "Analyze why monthly cashflow is slipping and suggest budget adjustments."

- selected_agent: `financial_analyst`
- routing_reason: budget and cashflow analysis intent
- context_packet:
  - primary files: `planning/config/budget.json`, `planning/config/forecast.json`, latest budget report output
  - optional files: relevant ledger summary extract
- expected output keys:
  - `assumptions`
  - `key_findings`
  - `recommendations`
  - `risks_and_uncertainties`

## Example 2

Request: "Design and implement a new API endpoint for rolling 12-month spend trends."

- selected_agent: `architect_coder`
- routing_reason: implementation and API design intent
- context_packet:
  - primary files: `services/api/app/main.py`, `services/api/app/repository.py`, related tests
- expected output keys:
  - `approach_summary`
  - `interface_changes`
  - `task_breakdown`

## Example 3

Request: "Create regression tests for forecast_v2 before we refactor it."

- selected_agent: `tester`
- routing_reason: validation and regression planning intent
- context_packet:
  - primary files: `services/api/app/forecast_v2.py`, `services/api/tests/test_forecast_v2.py`
- expected output keys:
  - `test_matrix`
  - `acceptance_checks`
  - `failure_modes`
  - `residual_risks`

## Example 4

Request: "Build this feature and tell me how to test it."

- selected_agent: `architect_coder`
- routing_reason: mixed request, primary build intent
- handoff_instructions:
  - After implementation plan, hand off to Tester for full regression matrix.

## Example 5

Request: "I want confidence this release will not break income cashflow."

- selected_agent: `tester`
- routing_reason: risk and confidence validation intent
- context_packet:
  - primary files: `services/api/tests/test_income_cashflow.py` plus affected source modules

## Example 6

Request: "I need a better investment contribution strategy for the next 6 months."

- selected_agent: `financial_analyst`
- routing_reason: forward-looking financial recommendation intent

## Example 7

Request: "Not sure what we need, maybe improve architecture?"

- selected_agent: `architect_coder`
- routing_reason: ambiguous/default route
- note: router must state uncertainty in `routing_reason`.

## Example 8

Request: "Summarize bugs we might miss if we change reimbursement pairing logic."

- selected_agent: `tester`
- routing_reason: failure mode and regression risk analysis intent
- context_packet:
  - primary files: reimbursement pairing logic + related ingestion/API tests
