@e2e @api @smoke
Feature: API health and ingest schema readiness
  Validate that schema readiness is reported before and after ingest refresh.

  Scenario: Health reports schema not ready before refresh
    Given the beancount sample runtime is running
    When I request GET "/health"
    Then the response status should be 200
    And the response JSON field "schema_ready" should be false
    When I request GET "/net-worth"
    Then the response status should be 503
    And the response JSON field "code" should equal "INGEST_SCHEMA_NOT_READY"

  Scenario: Refreshing ingest makes analytics endpoints ready
    Given the beancount sample runtime is running
    When I run the ingest refresh command
    And I request GET "/health"
    Then the response status should be 200
    And the response JSON field "schema_ready" should be true
    When I request GET "/net-worth"
    Then the response status should be 200
    And the response JSON list "points" should not be empty
