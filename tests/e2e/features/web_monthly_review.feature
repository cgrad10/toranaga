@e2e @web @regression
Feature: Web monthly review
  Open the review workflow and verify the summary surfaces render.

  Scenario: User opens the monthly review and sees status, flags, and scenario outcomes
    Given the beancount runtime and web app are running
    And I run the ingest refresh command
    When I open the web dashboard
    And I click the element with test id "e2e-view-review"
    Then the element with test id "e2e-view-review" should be selected
    And I should see the element with test id "e2e-review-status"
    And I should see the element with test id "e2e-review-flags"
    And I should see the element with test id "e2e-review-variance"
    And I should see the element with test id "e2e-review-scenarios"
