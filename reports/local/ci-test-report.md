# CI Test Report

Generated at (UTC): `2026-02-26T15:46:01.663628+00:00`

## Coverage Summary
| Scope | Coverage % | Covered Lines | Measured Lines | Missed Lines |
| --- | ---: | ---: | ---: | ---: |
| API | 78.99% | 985 | 1247 | 262 |
| Ingest | 58.42% | 295 | 505 | 210 |
| Combined (weighted) | 73.06% | 1280 | 1752 | 472 |

## Test Execution
| Service | Total | Passed | Failed | Errors | Skipped |
| --- | ---: | ---: | ---: | ---: | ---: |
| API | 18 | 18 | 0 | 0 | 0 |
| Ingest | 6 | 6 | 0 | 0 | 0 |
| E2E | 7 | 7 | 0 | 0 | 0 |

## User Flows Executed
| Flow ID | Flow Name | Source | Service | Risk | Covered | Matched Tests |
| --- | --- | --- | --- | --- | --- | ---: |
| `cashflow_gap_fill` | Cashflow monthly gap fill | unit | api | high | yes | 1 |
| `e2e_api_forecast_v2` | E2E API forecast v2 planning | e2e | api | high | no | 0 |
| `e2e_api_income_cashflow` | E2E API income and cashflow analytics | e2e | api | medium | no | 0 |
| `e2e_api_refresh_readiness` | E2E API refresh readiness | e2e | api | high | no | 0 |
| `e2e_api_schema_readiness` | E2E API schema readiness | e2e | api | high | no | 0 |
| `e2e_api_seed_lifecycle` | E2E API seed lifecycle | e2e | api | high | no | 0 |
| `e2e_web_dashboard_smoke` | E2E web dashboard smoke | e2e | web | high | no | 0 |
| `e2e_web_forecast_settings` | E2E web forecast settings persistence | e2e | web | high | no | 0 |
| `forecast_v2_backtest_gap_exclusion` | Forecast v2 backtest synthetic-gap exclusion | unit | api | high | yes | 1 |
| `forecast_v2_calibration_validation` | Forecast v2 calibration bounds validation | unit | api | medium | yes | 1 |
| `forecast_v2_event_validation` | Forecast v2 event month validation | unit | api | medium | yes | 1 |
| `forecast_v2_low_activity_filter` | Forecast v2 low-activity filtering | unit | api | high | yes | 1 |
| `forecast_v2_migration` | Forecast v2 settings migration | unit | api | high | yes | 1 |
| `forecast_v2_projection_compare` | Forecast v2 projection and compare | unit | api | high | yes | 1 |
| `health_status` | Health endpoint status | unit | api | high | yes | 1 |
| `income_drilldown` | Income drilldown transactions | unit | api | medium | yes | 1 |
| `income_filters` | Income endpoint filtering | unit | api | high | yes | 1 |
| `ingest_budget_lookback` | Ingest budget suggestion lookback | unit | ingest | medium | yes | 1 |
| `ingest_forecast_history_handling` | Ingest forecast empty/history handling | unit | ingest | medium | yes | 1 |
| `ingest_income_pairing_exclusion` | Ingest income pairing exclusion | unit | ingest | high | yes | 1 |
| `ingest_income_sign_and_fallback` | Ingest income sign normalization and fallback categories | unit | ingest | high | yes | 1 |
| `ingest_pair_link_completion` | Ingest pair-link completion logic | unit | ingest | high | yes | 1 |
| `ingest_spending_filters` | Ingest spending currency and pair filters | unit | ingest | high | yes | 1 |
| `periodic_refresh_lifespan` | Periodic refresh scheduler lifecycle | unit | api | medium | yes | 1 |
| `repository_cash_balance_regex` | Repository cash balance regex behavior | unit | api | medium | yes | 1 |
| `repository_forecast_history_gap_fill` | Repository forecast history gap handling | unit | api | medium | yes | 1 |
| `repository_missing_tables` | Repository missing-table detection | unit | api | medium | yes | 1 |
| `schema_not_ready_diagnostics` | Missing ingest schema diagnostics | unit | api | high | yes | 1 |
| `seed_lifecycle_happy_path` | Seed lifecycle happy path | unit | api | high | yes | 1 |
| `seed_refresh_failure` | Seed refresh failure handling | unit | api | high | yes | 1 |
| `seed_validation_missing_entry` | Seed validation for missing entry file | unit | api | medium | yes | 1 |

## Missing Flow Coverage (Required)
- `e2e_api_forecast_v2` (E2E API forecast v2 planning, source=e2e, service=api)
- `e2e_api_income_cashflow` (E2E API income and cashflow analytics, source=e2e, service=api)
- `e2e_api_refresh_readiness` (E2E API refresh readiness, source=e2e, service=api)
- `e2e_api_schema_readiness` (E2E API schema readiness, source=e2e, service=api)
- `e2e_api_seed_lifecycle` (E2E API seed lifecycle, source=e2e, service=api)
- `e2e_web_dashboard_smoke` (E2E web dashboard smoke, source=e2e, service=web)
- `e2e_web_forecast_settings` (E2E web forecast settings persistence, source=e2e, service=web)

## Required Flows Not Evaluated
None

## Missing Code Coverage
- API:
| File | Coverage % | Missed Lines | Example Missed Line Numbers |
| --- | ---: | ---: | --- |
| `services/api/app/settings.py` | 55.77% | 23 | 21, 35, 39, 40, 41, 42, 46, 47, ... |
| `services/api/app/main.py` | 74.93% | 86 | 102, 114, 115, 116, 117, 118, 119, 120, ... |
| `services/api/app/repository.py` | 79.10% | 121 | 270, 275, 289, 293, 300, 301, 302, 303, ... |
| `services/api/app/forecast_v2.py` | 88.28% | 32 | 94, 99, 100, 101, 102, 103, 104, 117, ... |

- Ingest:
| File | Coverage % | Missed Lines | Example Missed Line Numbers |
| --- | ---: | ---: | --- |
| `services/ingest/ingest/cli.py` | 0.00% | 78 | 1, 3, 4, 5, 6, 7, 9, 10, ... |
| `services/ingest/ingest/config.py` | 51.52% | 16 | 24, 28, 29, 30, 31, 35, 36, 37, ... |
| `services/ingest/ingest/pipeline.py` | 69.87% | 113 | 57, 72, 83, 84, 93, 99, 107, 113, ... |
| `services/ingest/ingest/schema.py` | 80.00% | 1 | 129 |
| `services/ingest/ingest/beanquery.py` | 85.71% | 2 | 17, 23 |

## Unmapped Executed Tests
- E2E
  - `steps/test_api_e2e.py::test_api_forecast_v2_update_and_projection`
  - `steps/test_api_e2e.py::test_api_health_schema_not_ready`
  - `steps/test_api_e2e.py::test_api_income_and_cashflow_timeline`
  - `steps/test_api_e2e.py::test_api_ingest_refresh_enables_analytics`
  - `steps/test_api_e2e.py::test_api_seed_lifecycle`
  - `steps/test_web_e2e.py::test_web_dashboard_smoke`
  - `steps/test_web_e2e.py::test_web_forecast_settings_persist`

## Warnings
None
