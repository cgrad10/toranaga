@e2e @api @smoke
Feature: Income and cashflow analytics
  Read month-filtered analytics after ingest refresh.

  Scenario: Income and cashflow endpoints return populated timelines
    Given the beancount sample runtime is running
    And I run the ingest refresh command
    When I request GET "/income?from=2025-01&to=2027-12&group_by=category"
    Then the response status should be 200
    And the response JSON list "points" should not be empty
    When I request GET "/cashflow/monthly?from=2025-01&to=2027-12"
    Then the response status should be 200
    And the response JSON list "points" should not be empty
    And each item in response JSON list "points" should contain keys "month,income_cad,expenses_cad,net_savings_cad,savings_rate"
