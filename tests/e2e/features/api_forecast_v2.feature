@e2e @api @regression
Feature: Forecast v2 planning flow
  Update forecast settings and read projection/compare outputs.

  Scenario: Update horizon and read projection outputs
    Given the beancount sample runtime is running
    And I run the ingest refresh command
    When I request GET "/forecast/v2/settings"
    Then the response status should be 200
    And the response JSON field "settings.default_horizon_months" should be a number
    When I update forecast horizon to 6 months
    Then the response status should be 200
    And the response JSON field "settings.default_horizon_months" should equal 6
    When I request GET "/forecast/v2/projection?scenario=base&months=6"
    Then the response status should be 200
    And the response JSON list "points" should have length 6
    When I request GET "/forecast/v2/projection/compare?months=6"
    Then the response status should be 200
    And the response JSON list "scenarios" should contain scenario keys "base,conservative,optimistic"
