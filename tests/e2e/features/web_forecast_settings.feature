@e2e @web @regression
Feature: Web forecast settings persistence
  Adjust forecast controls in the UI and verify persisted API settings.

  Scenario: User changes horizon and saves settings from web plan tab
    Given the beancount runtime and web app are running
    And I run the ingest refresh command
    When I open the web dashboard
    And I click the element with test id "e2e-view-forecasting"
    Then the element with test id "e2e-view-forecasting" should be selected
    And I should see the element with test id "e2e-forecast-summary"
    When I click the element with test id "e2e-forecast-advanced-toggle"
    And I fill the input with test id "e2e-forecast-horizon-input" with "5"
    And I click the element with test id "e2e-forecast-save"
    Then the forecast save button should eventually show "Settings saved"
    And the API forecast horizon should eventually equal 5
