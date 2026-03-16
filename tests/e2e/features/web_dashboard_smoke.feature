@e2e @web @smoke
Feature: Web dashboard smoke flow
  Open the web dashboard and interact with high-level controls.

  Scenario: User opens dashboard and switches time range
    Given the beancount runtime and web app are running
    When I open the web dashboard
    Then I should see the element with test id "e2e-dashboard-ready"
    And I should see the element with test id "e2e-time-range-6M"
    When I click the element with test id "e2e-time-range-3M"
    Then the element with test id "e2e-time-range-3M" should be selected
    When I click the element with test id "e2e-view-forecasting"
    Then the element with test id "e2e-view-forecasting" should be selected
