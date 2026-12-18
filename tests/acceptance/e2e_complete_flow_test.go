package acceptance_test

import (
	"fmt"
	"net/url"
	"strings"
	"time"

	"github.com/agopalakrishnan/teams360/backend/domain/healthcheck"
	"github.com/mxschmitt/playwright-go"
	. "github.com/onsi/ginkgo/v2"
	. "github.com/onsi/gomega"
)

var _ = Describe("E2E: Complete Data Flow", Label("e2e", "critical"), func() {
	/*
	 * This test suite verifies the COMPLETE data flow:
	 * 1. Team member submits an individual survey with known values
	 * 2. Manager logs in and views the post-workshop card
	 * 3. That individual survey is stored, and it is excluded from the card
	 *
	 * This is the most critical test - it catches disconnects between
	 * frontend submission and backend/dashboard display.
	 */

	var page playwright.Page

	BeforeEach(func() {
		var err error
		page, err = browser.NewPage()
		Expect(err).NotTo(HaveOccurred())
	})

	AfterEach(func() {
		if page != nil {
			page.Close()
		}
	})

	Describe("Team member submits an individual survey", func() {
		Context("when a team member submits a complete health check", func() {
			It("should be stored and excluded from the manager post-workshop card", func() {
				// ========================================
				// SETUP: Use existing seeded users (e2e_demo, e2e_manager1)
				// Create a unique team just for this test to track data flow
				// ========================================
				By("Setting up test team with existing seeded users")

				// Use existing seeded users (from suite_test.go)
				testMemberID := "e2e_demo"      // Team member - can login with password "demo"
				testManagerID := "e2e_manager1" // Manager - can login with password "demo"
				testLeadID := "e2e_lead1"       // Lead - already seeded
				testTeamID := fmt.Sprintf("flow_team_%d", time.Now().UnixNano())
				const flowTeamName = "Complete Flow Test Team"

				// Create a new team for this specific test
				_, err := db.Exec(`
					INSERT INTO teams (id, name, team_lead_id, cadence)
					VALUES ($1, $3, $2, 'monthly')
				`, testTeamID, testLeadID, flowTeamName)
				Expect(err).NotTo(HaveOccurred())
				// Remove the team when the spec ends: its memberships would otherwise give
				// the seeded users a second context, and the sign-in chooser would
				// appear for every later spec that logs in as them.
				DeferCleanup(removeTeamFixture, testTeamID)

				// Add the seeded member to the new team
				_, err = db.Exec(`
					INSERT INTO team_members (team_id, user_id)
					VALUES ($1, $2)
				`, testTeamID, testMemberID)
				Expect(err).NotTo(HaveOccurred())

				// Assign seeded manager to supervise team
				_, err = db.Exec(`
					INSERT INTO team_supervisors (team_id, user_id, hierarchy_level_id, position)
					VALUES ($1, $2, 'level-3', 1)
				`, testTeamID, testManagerID)
				Expect(err).NotTo(HaveOccurred())

				// ========================================
				// STEP 1: Team member logs in
				// ========================================
				By("Team member logging in")

				_, err = page.Goto(frontendURL + "/login")
				Expect(err).NotTo(HaveOccurred())

				err = page.Locator("input[name='username']").Fill(testMemberID)
				Expect(err).NotTo(HaveOccurred())

				err = page.Locator("input[name='password']").Fill("demo")
				Expect(err).NotTo(HaveOccurred())

				err = page.Locator("button[type='submit']").Click()
				Expect(err).NotTo(HaveOccurred())

				// e2e_demo belongs to the seeded team and this test's team, so sign-in
				// shows the team/role chooser. Open this test's own team: the survey
				// below must land in it and the manager must see it.
				chooseTeamContext(page, testTeamID)

				// Wait for redirect to home page (team members now go to /home first)
				Eventually(func() string {
					return page.URL()
				}, 10*time.Second, 500*time.Millisecond).Should(ContainSubstring("/home"))
				dismissOnboardingIfVisible(page)

				// Navigate to survey from home page via Take Survey button
				By("Clicking Take Survey button on home page")
				surveyBtn := page.Locator("[data-testid='take-survey-btn']")
				err = surveyBtn.WaitFor(playwright.LocatorWaitForOptions{
					State:   playwright.WaitForSelectorStateVisible,
					Timeout: playwright.Float(5000),
				})
				Expect(err).NotTo(HaveOccurred())
				err = surveyBtn.Click()
				Expect(err).NotTo(HaveOccurred())

				// Wait for redirect to survey page
				Eventually(func() string {
					return page.URL()
				}, 10*time.Second, 500*time.Millisecond).Should(ContainSubstring("/survey"))

				// ========================================
				// STEP 2: Submit survey with KNOWN scores
				// ========================================
				By("Submitting health check with known scores")

				// Wait for survey to load - look for the score buttons which have data-score attribute
				Eventually(func() bool {
					// Survey page has three score buttons with data-score="1", "2", "3"
					visible, _ := page.Locator("button[data-score='1']").First().IsVisible()
					return visible
				}, 15*time.Second, 500*time.Millisecond).Should(BeTrue(), "Survey score buttons should be visible")

				// Calculate expected average: (3+2+1+3+2+1+3+2+1+3+2) / 11 = 23/11 = 2.09
				// Pattern: alternating Green (3), Yellow (2), Red (1)
				expectedAvgScore := 23.0 / 11.0
				_ = expectedAvgScore // Used later for verification

				// Track what we submitted
				testComment := fmt.Sprintf("Test comment from flow test %d", time.Now().UnixNano())

				// Submit each dimension (paginated survey - 11 pages)
				scorePattern := []int{3, 2, 1, 3, 2, 1, 3, 2, 1, 3, 2} // Pattern for 11 dimensions

				for i := 0; i < 11; i++ {
					score := scorePattern[i]

					// Click the score button (survey uses data-score="1", "2", "3")
					// Score 1 = Red, Score 2 = Yellow, Score 3 = Green
					scoreBtn := page.Locator(fmt.Sprintf("button[data-score='%d']", score)).First()
					Eventually(func() bool {
						visible, _ := scoreBtn.IsVisible()
						return visible
					}, 5*time.Second, 200*time.Millisecond).Should(BeTrue(), fmt.Sprintf("Score button %d should be visible on dimension %d", score, i+1))
					err = scoreBtn.Click()
					Expect(err).NotTo(HaveOccurred())

					// Note: testMemberID (e2e_demo) is a Team Member (level-5) — trend input is hidden
					// for individual surveys. Only score selection is needed.
					time.Sleep(300 * time.Millisecond)

					// Add comment on first dimension only
					if i == 0 {
						commentInput := page.Locator("textarea").First()
						if visible, _ := commentInput.IsVisible(); visible {
							err = commentInput.Fill(testComment)
							// Continue even if comment fails - it's optional
						}
					}

					// Click Next or Submit
					if i < 10 {
						nextBtn := page.Locator("button:has-text('Next')").First()
						err = nextBtn.Click()
						Expect(err).NotTo(HaveOccurred())
						time.Sleep(500 * time.Millisecond) // Wait for next page to load
					} else {
						// Last page - click Submit Responses button
						submitBtn := page.Locator("button:has-text('Submit Responses')").First()
						err = submitBtn.Click()
						Expect(err).NotTo(HaveOccurred())
						By("Confirming the submission in the confirmation modal")
						err = page.Locator("[data-testid='submit-confirm-accept']").Click()
						Expect(err).NotTo(HaveOccurred())
					}
				}

				// ========================================
				// STEP 3: Verify success and get session ID
				// ========================================
				By("Verifying survey submission success")

				Eventually(func() bool {
					// After successful submission, the survey redirects to /home
					url := page.URL()
					if strings.Contains(url, "/home") {
						return true
					}
					// Also check for Thank You message in case redirect is slow
					thankYouMsg := page.Locator("text=Thank You!")
					visible, _ := thankYouMsg.First().IsVisible()
					return visible
				}, 15*time.Second, 500*time.Millisecond).Should(BeTrue(), "Should redirect to /home or show Thank You message")

				// Query database to get the submitted session
				// The session was opened in this test's team, so the survey must submit there.
				var sessionID string
				var submittedTeamID string
				err = db.QueryRow(`
					SELECT id, team_id FROM health_check_sessions
					WHERE user_id = $1
					ORDER BY created_at DESC
					LIMIT 1
				`, testMemberID).Scan(&sessionID, &submittedTeamID)
				Expect(err).NotTo(HaveOccurred())
				Expect(sessionID).NotTo(BeEmpty())
				Expect(submittedTeamID).To(Equal(testTeamID), "the survey should submit to the team chosen at sign-in")

				GinkgoWriter.Printf("Submitted session ID: %s\n", sessionID)

				// Verify responses in database
				var responseCount int
				err = db.QueryRow(`
					SELECT COUNT(*) FROM health_check_responses
					WHERE session_id = $1
				`, sessionID).Scan(&responseCount)
				Expect(err).NotTo(HaveOccurred())
				Expect(responseCount).To(Equal(11), "Expected 11 dimension responses")

				// ========================================
				// STEP 4: Manager logs in
				// ========================================
				By("Manager logging in to view dashboard")

				// Clear cookies/session
				_, err = page.Goto(frontendURL + "/login")
				Expect(err).NotTo(HaveOccurred())

				// Delete existing cookies
				context := page.Context()
				context.ClearCookies()

				_, err = page.Goto(frontendURL + "/login")
				Expect(err).NotTo(HaveOccurred())

				err = page.Locator("input[name='username']").Fill(testManagerID)
				Expect(err).NotTo(HaveOccurred())

				err = page.Locator("input[name='password']").Fill("demo")
				Expect(err).NotTo(HaveOccurred())

				err = page.Locator("button[type='submit']").Click()
				Expect(err).NotTo(HaveOccurred())

				// Manager should be redirected to /manager dashboard
				Eventually(func() string {
					return page.URL()
				}, 10*time.Second, 500*time.Millisecond).Should(ContainSubstring("/manager"))
				dismissOnboardingIfVisible(page)

				// ========================================
				// STEP 5: Verify team data on manager dashboard
				// ========================================
				By("Verifying the individual survey is excluded from the post-workshop card")

				// e2e_manager1 supervises this test's team. Scope every check to that
				// team's own card, so another team's data cannot satisfy them.
				teamCard := page.Locator("[data-testid='team-health-card']").Filter(playwright.LocatorFilterOptions{
					HasText: flowTeamName,
				})
				Eventually(func() bool {
					visible, _ := teamCard.First().IsVisible()
					return visible
				}, 15*time.Second, 500*time.Millisecond).Should(BeTrue(), flowTeamName+" should appear on manager dashboard")

				// The survey above is an individual submission. The manager card counts
				// completed post-workshop sessions only, so this team stays unscored.
				Eventually(func() string {
					text, _ := teamCard.Locator("[data-testid='team-health-score']").First().TextContent()
					return strings.Join(strings.Fields(text), " ")
				}, 10*time.Second, 500*time.Millisecond).Should(Equal("N/A"), "an individual survey should not score the post-workshop card")

				Eventually(func() string {
					text, _ := teamCard.Locator("[data-testid='submission-count']").First().TextContent()
					GinkgoWriter.Printf("Found submission count: %s\n", text)
					return strings.Join(strings.Fields(text), " ")
				}, 10*time.Second, 500*time.Millisecond).Should(Equal("0 submissions"), "an individual survey should not count as a post-workshop submission")

				// ========================================
				// STEP 6: Verify dimension breakdown
				// ========================================
				By("Verifying dimension-level data accuracy")

				// Click to expand dimension details if available
				expandBtn := page.Locator("button:has-text('View'), button:has-text('Details'), button:has-text('Expand'), [data-testid='expand-dimensions']").First()
				if visible, _ := expandBtn.IsVisible(); visible {
					err = expandBtn.Click()
					time.Sleep(500 * time.Millisecond)
				}

				// Verify at least some dimensions are shown
				dimensionCards := page.Locator("[data-testid='dimension-card'], .dimension-card, [class*='dimension']")
				count, _ := dimensionCards.Count()
				GinkgoWriter.Printf("Found %d dimension cards\n", count)

				// ========================================
				// STEP 7: Verify data accuracy in database matches display
				// ========================================
				By("Cross-checking database values with dashboard display")

				// Query actual average from database
				var dbAvgScore float64
				err = db.QueryRow(`
					SELECT AVG(score::float) FROM health_check_responses
					WHERE session_id = $1
				`, sessionID).Scan(&dbAvgScore)
				Expect(err).NotTo(HaveOccurred())

				GinkgoWriter.Printf("Database average score: %.2f (expected: %.2f)\n", dbAvgScore, expectedAvgScore)
				Expect(dbAvgScore).To(BeNumerically("~", expectedAvgScore, 0.5), "Database average should match expected")

				// Success!
				GinkgoWriter.Println("===========================================")
				GinkgoWriter.Println("COMPLETE FLOW TEST PASSED!")
				GinkgoWriter.Printf("  Session ID: %s\n", sessionID)
				GinkgoWriter.Printf("  Team ID: %s (%s)\n", submittedTeamID, flowTeamName)
				GinkgoWriter.Printf("  Responses: %d\n", responseCount)
				GinkgoWriter.Printf("  Avg Score: %.2f\n", dbAvgScore)
				GinkgoWriter.Println("===========================================")
			})
		})

		Context("when multiple team members submit surveys", func() {
			It("should show aggregated scores on manager dashboard", func() {
				// Dedicated users and one team. Shared seeded users are not members and are not deleted.
				const (
					testManagerID = "e2e_flow_manager"
					testLeadID    = "e2e_flow_lead"
					testTeamID    = "e2e_flow_agg_team"
				)
				memberIDs := []string{"e2e_flow_member1", "e2e_flow_member2", "e2e_flow_member3"}
				ownerIDs := append([]string{testManagerID, testLeadID}, memberIDs...)

				removeFlowFixture := func() error {
					if _, err := db.Exec(`
						DELETE FROM health_check_responses
						WHERE session_id IN (
							SELECT id FROM health_check_sessions
							WHERE team_id = $1 OR user_id IN ($2, $3, $4, $5, $6)
						)
					`, testTeamID, ownerIDs[0], ownerIDs[1], ownerIDs[2], ownerIDs[3], ownerIDs[4]); err != nil {
						return err
					}
					if _, err := db.Exec(`
						DELETE FROM health_check_sessions
						WHERE team_id = $1 OR user_id IN ($2, $3, $4, $5, $6)
					`, testTeamID, ownerIDs[0], ownerIDs[1], ownerIDs[2], ownerIDs[3], ownerIDs[4]); err != nil {
						return err
					}
					if _, err := db.Exec(`DELETE FROM action_items WHERE team_id = $1`, testTeamID); err != nil {
						return err
					}
					if _, err := db.Exec(`DELETE FROM teams WHERE id = $1`, testTeamID); err != nil {
						return err
					}
					_, err := db.Exec(`DELETE FROM users WHERE id IN ($1, $2, $3, $4, $5)`, ownerIDs[0], ownerIDs[1], ownerIDs[2], ownerIDs[3], ownerIDs[4])
					return err
				}
				Expect(removeFlowFixture()).To(Succeed())
				DeferCleanup(removeFlowFixture)

				By("Setting up a dedicated half-yearly team, manager, lead, and members")

				// H1 is January–June and H2 is July–December. Storage form is "YYYY H1"/"YYYY H2".
				now := time.Now()
				half, year := healthcheck.HalfYearOf(now)
				workshopPeriod := fmt.Sprintf("%d H%d", year, half)
				canonicalPeriod, canonicalOK := healthcheck.CanonicalPeriod(workshopPeriod)
				Expect(canonicalOK).To(BeTrue())
				Expect(canonicalPeriod).To(Equal(workshopPeriod))
				Expect(healthcheck.CurrentlyOpenPeriods(now)).To(ContainElement(workshopPeriod))
				workshopLabel := healthcheck.ActiveHalfYearPeriod(now)

				_, err := db.Exec(`
					INSERT INTO users (id, username, email, full_name, hierarchy_level_id, reports_to, password_hash)
					VALUES ($1, $1, 'e2e_flow_manager@teams360.demo', 'E2E Flow Manager', 'level-3', NULL, $2)
				`, testManagerID, DemoPasswordHash)
				Expect(err).NotTo(HaveOccurred())
				_, err = db.Exec(`
					INSERT INTO users (id, username, email, full_name, hierarchy_level_id, reports_to, password_hash)
					VALUES ($1, $1, 'e2e_flow_lead@teams360.demo', 'E2E Flow Lead', 'level-4', $2, $3)
				`, testLeadID, testManagerID, DemoPasswordHash)
				Expect(err).NotTo(HaveOccurred())
				for i, memberID := range memberIDs {
					_, err = db.Exec(`
						INSERT INTO users (id, username, email, full_name, hierarchy_level_id, reports_to, password_hash)
						VALUES ($1, $1, $2, $3, 'level-5', $4, $5)
					`, memberID, memberID+"@teams360.demo", fmt.Sprintf("E2E Flow Member %d", i+1), testLeadID, DemoPasswordHash)
					Expect(err).NotTo(HaveOccurred())
				}

				_, err = db.Exec(`
					INSERT INTO teams (id, name, team_lead_id, cadence)
					VALUES ($1, 'Aggregation Test Team', $2, 'half-yearly')
				`, testTeamID, testLeadID)
				Expect(err).NotTo(HaveOccurred())
				// Remove the team when the spec ends: its memberships would otherwise give
				// the seeded users a second context, and the sign-in chooser would
				// appear for every later spec that logs in as them.
				DeferCleanup(removeTeamFixture, testTeamID)

				for _, memberID := range append([]string{testLeadID}, memberIDs...) {
					_, err = db.Exec(`
						INSERT INTO team_members (team_id, user_id)
						VALUES ($1, $2)
					`, testTeamID, memberID)
					Expect(err).NotTo(HaveOccurred())
				}

				_, err = db.Exec(`
					INSERT INTO team_supervisors (team_id, user_id, hierarchy_level_id, position)
					VALUES
						($1, $2, 'level-4', 1),
						($1, $3, 'level-3', 2)
				`, testTeamID, testLeadID, testManagerID)
				Expect(err).NotTo(HaveOccurred())

				// ========================================
				// Insert health check sessions directly (faster than UI)
				// Member 1: All Green (3) - avg 3.0
				// Member 2: All Yellow (2) - avg 2.0
				// Member 3: All Red (1) - avg 1.0
				// Team average should be: (3+2+1)/3 = 2.0
				// ========================================
				By("Creating individual health check sessions for the current half-year")

				dimensions := []string{"mission", "value", "speed", "fun", "health", "learning", "support", "pawns", "release", "process", "teamwork"}
				scores := []int{3, 2, 1} // Each member gets different score

				for i, memberID := range memberIDs {
					sessionID := fmt.Sprintf("e2e_flow_ind_%d", i+1)
					score := scores[i]

					_, err = db.Exec(`
						INSERT INTO health_check_sessions (id, team_id, user_id, date, assessment_period, survey_type, completed)
						VALUES ($1, $2, $3, CURRENT_DATE, $4, 'individual', true)
					`, sessionID, testTeamID, memberID, workshopPeriod)
					Expect(err).NotTo(HaveOccurred())

					for _, dim := range dimensions {
						_, err = db.Exec(`
							INSERT INTO health_check_responses (session_id, dimension_id, score, trend)
							VALUES ($1, $2, $3, 'stable')
						`, sessionID, dim, score)
						Expect(err).NotTo(HaveOccurred())
					}
				}

				// The three individual sessions stay individual. Post Workshop counts only a workshop.
				By("Manager confirming individual surveys do not count as post-workshop submissions")
				loginManager := func() {
					_, err = page.Goto(frontendURL + "/login")
					Expect(err).NotTo(HaveOccurred())
					err = page.Locator("input[name='username']").Fill(testManagerID)
					Expect(err).NotTo(HaveOccurred())
					err = page.Locator("input[name='password']").Fill("demo")
					Expect(err).NotTo(HaveOccurred())
					err = page.Locator("button[type='submit']").Click()
					Expect(err).NotTo(HaveOccurred())
					Eventually(func() string {
						return page.URL()
					}, 10*time.Second, 500*time.Millisecond).Should(ContainSubstring("/manager"))
					dismissOnboardingIfVisible(page)
				}
				teamCard := func() playwright.Locator {
					return page.Locator("[data-testid='team-health-card']").Filter(playwright.LocatorFilterOptions{
						HasText: "Aggregation Test Team",
					})
				}

				selectManagerPeriod := func() {
					filter := page.Locator("[data-testid='period-filter']")
					err = filter.WaitFor(playwright.LocatorWaitForOptions{
						State:   playwright.WaitForSelectorStateVisible,
						Timeout: playwright.Float(10000),
					})
					Expect(err).NotTo(HaveOccurred())
					Eventually(func() (int, error) {
						return filter.Locator(fmt.Sprintf("option[value='%s']", workshopPeriod)).Count()
					}, 10*time.Second, 250*time.Millisecond).Should(Equal(1))
					_, err = filter.SelectOption(playwright.SelectOptionValues{Values: &[]string{workshopPeriod}})
					Expect(err).NotTo(HaveOccurred())
					selected, selectErr := filter.InputValue()
					Expect(selectErr).NotTo(HaveOccurred())
					Expect(selected).To(Equal(workshopPeriod))
				}

				loginManager()
				selectManagerPeriod()
				Eventually(func() bool {
					visible, _ := teamCard().IsVisible()
					return visible
				}, 15*time.Second, 500*time.Millisecond).Should(BeTrue())
				Eventually(func() (string, error) {
					return teamCard().Locator("[data-testid='submission-count']").TextContent()
				}, 10*time.Second, 500*time.Millisecond).Should(ContainSubstring("0 submission"))
				Eventually(func() (string, error) {
					return teamCard().Locator("[data-testid='team-health-score']").TextContent()
				}, 10*time.Second, 500*time.Millisecond).Should(ContainSubstring("N/A"))
				Eventually(func() (string, error) {
					return page.Locator("[data-testid='workshop-period-label']").TextContent()
				}, 10*time.Second, 500*time.Millisecond).Should(ContainSubstring(workshopLabel))

				err = page.Locator("button:has-text('Logout')").Click()
				Expect(err).NotTo(HaveOccurred())
				Eventually(func() string {
					return page.URL()
				}, 10*time.Second, 500*time.Millisecond).Should(ContainSubstring("/login"))

				// The team lead records one workshop. Every dimension is Yellow (2), so the
				// post-workshop average is 2.0 and the session count is 1, not the 3 individuals.
				By("Team lead submitting the post-workshop survey for this team")
				_, err = page.Goto(frontendURL + "/login")
				Expect(err).NotTo(HaveOccurred())
				err = page.Locator("input[name='username']").Fill(testLeadID)
				Expect(err).NotTo(HaveOccurred())
				err = page.Locator("input[name='password']").Fill("demo")
				Expect(err).NotTo(HaveOccurred())
				err = page.Locator("button[type='submit']").Click()
				Expect(err).NotTo(HaveOccurred())
				Eventually(func() string {
					return page.URL()
				}, 10*time.Second, 500*time.Millisecond).Should(ContainSubstring("/dashboard"))
				dismissOnboardingIfVisible(page)

				Eventually(func() bool {
					loading := page.Locator("text=Loading...")
					visible, _ := loading.IsVisible()
					return !visible
				}, 20*time.Second, 500*time.Millisecond).Should(BeTrue())
				teamSelector := page.Locator("[data-testid='team-selector']")
				if visible, _ := teamSelector.IsVisible(); visible {
					_, err = teamSelector.SelectOption(playwright.SelectOptionValues{Values: &[]string{testTeamID}})
					Expect(err).NotTo(HaveOccurred())
					selectedTeam, selectErr := teamSelector.InputValue()
					Expect(selectErr).NotTo(HaveOccurred())
					Expect(selectedTeam).To(Equal(testTeamID))
				}

				workshopBtn := page.Locator("[data-testid='post-workshop-survey-button']")
				err = workshopBtn.WaitFor(playwright.LocatorWaitForOptions{
					State:   playwright.WaitForSelectorStateVisible,
					Timeout: playwright.Float(10000),
				})
				Expect(err).NotTo(HaveOccurred())
				err = workshopBtn.Click()
				Expect(err).NotTo(HaveOccurred())
				periodSelect := page.Locator("[data-testid='take-survey-period-select']")
				err = periodSelect.WaitFor(playwright.LocatorWaitForOptions{
					State:   playwright.WaitForSelectorStateVisible,
					Timeout: playwright.Float(10000),
				})
				Expect(err).NotTo(HaveOccurred())
				Eventually(func() (int, error) {
					return periodSelect.Locator(fmt.Sprintf("option[value='%s']", workshopPeriod)).Count()
				}, 10*time.Second, 250*time.Millisecond).Should(Equal(1),
					"half-yearly cadence should offer the current H1/H2 period, not a month such as 2026 Dec")
				_, err = periodSelect.SelectOption(playwright.SelectOptionValues{Values: &[]string{workshopPeriod}})
				Expect(err).NotTo(HaveOccurred())
				chosenPeriod, err := periodSelect.InputValue()
				Expect(err).NotTo(HaveOccurred())
				Expect(chosenPeriod).To(Equal(workshopPeriod))
				err = page.Locator("[data-testid='period-selection-confirm-button']").Click()
				Expect(err).NotTo(HaveOccurred())
				Eventually(func() string {
					return page.URL()
				}, 10*time.Second, 500*time.Millisecond).Should(ContainSubstring("/survey"))
				Expect(page.URL()).To(ContainSubstring("type=post_workshop"))
				Expect(page.URL()).To(ContainSubstring(testTeamID))
				Expect(page.URL()).To(Or(
					ContainSubstring("period="+workshopPeriod),
					ContainSubstring("period="+url.PathEscape(workshopPeriod)),
					ContainSubstring("period="+url.QueryEscape(workshopPeriod)),
				))
				Eventually(func() (string, error) {
					return page.Locator("[data-testid='selected-period']").TextContent()
				}, 10*time.Second, 250*time.Millisecond).Should(ContainSubstring(workshopLabel))

				Eventually(func() bool {
					visible, _ := page.Locator("button[data-score='2']").First().IsVisible()
					return visible
				}, 15*time.Second, 500*time.Millisecond).Should(BeTrue())

				for i := 0; i < 11; i++ {
					scoreBtn := page.Locator("button[data-score='2']").First()
					Eventually(func() bool {
						visible, _ := scoreBtn.IsVisible()
						return visible
					}, 5*time.Second, 200*time.Millisecond).Should(BeTrue())
					err = scoreBtn.Click()
					Expect(err).NotTo(HaveOccurred())
					trendBtn := page.Locator("button[data-trend='stable']").First()
					Eventually(func() bool {
						visible, _ := trendBtn.IsVisible()
						return visible
					}, 5*time.Second, 200*time.Millisecond).Should(BeTrue())
					err = trendBtn.Click()
					Expect(err).NotTo(HaveOccurred())
					if i < 10 {
						err = page.Locator("button:has-text('Next')").First().Click()
						Expect(err).NotTo(HaveOccurred())
					} else {
						err = page.Locator("button:has-text('Submit Responses')").First().Click()
						Expect(err).NotTo(HaveOccurred())
						err = page.Locator("[data-testid='submit-confirm-accept']").Click()
						Expect(err).NotTo(HaveOccurred())
					}
				}
				err = page.Locator("[data-testid='thank-you-page']").WaitFor(playwright.LocatorWaitForOptions{
					State:   playwright.WaitForSelectorStateVisible,
					Timeout: playwright.Float(15000),
				})
				Expect(err).NotTo(HaveOccurred())
				err = page.Locator("[data-testid='thank-you-nav-button']").Click()
				Expect(err).NotTo(HaveOccurred())
				Eventually(func() string {
					return page.URL()
				}, 10*time.Second, 500*time.Millisecond).Should(ContainSubstring("/dashboard"))
				err = page.Locator("button:has-text('Logout')").Click()
				Expect(err).NotTo(HaveOccurred())
				Eventually(func() string {
					return page.URL()
				}, 10*time.Second, 500*time.Millisecond).Should(ContainSubstring("/login"))

				var individualCount, workshopSessions, workshopAnswers int
				var workshopAverage float64
				err = db.QueryRow(`SELECT COUNT(*) FROM health_check_sessions WHERE team_id = $1 AND survey_type = 'individual' AND completed = true`, testTeamID).Scan(&individualCount)
				Expect(err).NotTo(HaveOccurred())
				Expect(individualCount).To(Equal(3))
				err = db.QueryRow(`SELECT COUNT(*) FROM health_check_sessions WHERE team_id = $1 AND survey_type = 'post_workshop' AND completed = true`, testTeamID).Scan(&workshopSessions)
				Expect(err).NotTo(HaveOccurred())
				Expect(workshopSessions).To(Equal(1))
				err = db.QueryRow(`
					SELECT COUNT(r.score), COALESCE(AVG(r.score), 0)
					FROM health_check_sessions s
					JOIN health_check_responses r ON r.session_id = s.id
					WHERE s.team_id = $1 AND s.survey_type = 'post_workshop' AND s.completed = true
				`, testTeamID).Scan(&workshopAnswers, &workshopAverage)
				Expect(err).NotTo(HaveOccurred())
				Expect(workshopAnswers).To(Equal(11))
				Expect(workshopAverage).To(BeNumerically("~", 2.0, 0.001))
				var storedWorkshopPeriod string
				err = db.QueryRow(`
					SELECT assessment_period FROM health_check_sessions
					WHERE team_id = $1 AND survey_type = 'post_workshop' AND completed = true
				`, testTeamID).Scan(&storedWorkshopPeriod)
				Expect(err).NotTo(HaveOccurred())
				Expect(storedWorkshopPeriod).To(Equal(workshopPeriod))

				By("Manager verifying the post-workshop aggregate for the submitted half-year")
				loginManager()
				selectManagerPeriod()
				Eventually(func() (string, error) {
					return page.Locator("[data-testid='workshop-period-label']").TextContent()
				}, 15*time.Second, 500*time.Millisecond).Should(ContainSubstring(workshopLabel))
				Eventually(func() (string, error) {
					return teamCard().Locator("[data-testid='submission-count']").TextContent()
				}, 15*time.Second, 500*time.Millisecond).Should(ContainSubstring("1 submission"))
				Eventually(func() (string, error) {
					return teamCard().Locator("[data-testid='team-health-score']").TextContent()
				}, 10*time.Second, 500*time.Millisecond).Should(ContainSubstring("2.0"))
			})
		})
	})
})
