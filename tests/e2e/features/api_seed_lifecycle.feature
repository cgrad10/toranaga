@e2e @api @regression
Feature: Seed lifecycle flow
  Manage local-path seed sources through create, list, get, and refresh actions.

  Scenario: Create and refresh a local path seed
    Given the beancount sample runtime is running
    And I have a temporary local ledger file for seed creation
    When I create a seed from the temporary ledger file
    Then the response status should be 200
    And the response JSON field "seed.status" should equal "ready"
    When I request GET "/v1/seeds"
    Then the response status should be 200
    And the response JSON list "seeds" should not be empty
    When I request GET "/v1/seeds/{created_seed_id}"
    Then the response status should be 200
    And the response JSON field "seed.seed_id" should equal "{created_seed_id}"
    When I request POST "/v1/seeds/{created_seed_id}/refresh"
    Then the response status should be 200
    And the response JSON field "ok" should be true
    And the response JSON field "seed.status" should equal "active"
