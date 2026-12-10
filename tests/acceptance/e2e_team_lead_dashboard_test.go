package acceptance_test

import (
	"fmt"
	"strconv"
	"strings"
	"time"

	"github.com/mxschmitt/playwright-go"
	. "github.com/onsi/ginkgo/v2"
	. "github.com/onsi/gomega"
)

// legacyHalfYearLabel is the display label for a stored "YYYY - 1st/2nd Half" period.
// formatPeriodLabel, locked by frontend/lib/__tests__/assessment-period.test.ts, maps
// "YYYY - 1st Half" to July–December of that year (H2 YYYY) and
// "YYYY - 2nd Half" to January–June of the next year (H1 YYYY+1).
func legacyHalfYearLabel(period string) string {
	parts := strings.Split(period, " - ")
	Expect(parts).To(HaveLen(2), "legacy period %q", period)
	year, err := strconv.Atoi(parts[0])
	Expect(err).NotTo(HaveOccurred())
	switch parts[1] {
	case "1st Half":
		return fmt.Sprintf("H2 %d", year)
	case "2nd Half":
		return fmt.Sprintf("H1 %d", year+1)
	default:
		Fail("unsupported legacy period " + period)
		return ""
	}
}

var _ = Describe("E2E: Team Lead Dashboard", func() {
	var (
		testTeamID = "e2e_team1"
	)

	BeforeEach(func() {
		// Clean up any existing test sessions to ensure fresh data
		_, _ = db.Exec(`DELETE FROM health_check_responses WHERE session_id IN ('e2e_tl_session1', 'e2e_tl_session2', 'e2e_tl_session3')`)
		_, _ = db.Exec(`DELETE FROM health_check_sessions WHERE id IN ('e2e_tl_session1', 'e2e_tl_session2', 'e2e_tl_session3')`)

		// Ensure test data exists for team lead dashboard testing
		// Insert additional responses for better visualization
		_, err := db.Exec(`
			INSERT INTO health_check_sessions (id, team_id, user_id, date, assessment_period, completed) VALUES
			('e2e_tl_session1', $1, 'e2e_member1', '2024-10-01', '2024 - 2nd Half', true),
			('e2e_tl_session2', $1, 'e2e_member2', '2024-10-02', '2024 - 2nd Half', true),
			('e2e_tl_session3', $1, 'e2e_demo', '2024-10-03', '2024 - 2nd Half', true)
			ON CONFLICT (id) DO NOTHING
		`, testTeamID)
		Expect(err).NotTo(HaveOccurred(), "Failed to insert test sessions")

		_, err = db.Exec(`
			INSERT INTO health_check_responses (session_id, dimension_id, score, trend, comment) VALUES
			-- Session 1 responses (all dimensions)
			('e2e_tl_session1', 'mission', 3, 'improving', 'Great clarity'),
			('e2e_tl_session1', 'value', 2, 'stable', 'Good delivery'),
			('e2e_tl_session1', 'speed', 1, 'declining', 'Too slow'),
			('e2e_tl_session1', 'fun', 3, 'improving', 'Enjoying work'),
			('e2e_tl_session1', 'health', 2, 'stable', 'OK codebase'),
			('e2e_tl_session1', 'learning', 3, 'improving', 'Learning a lot'),
			('e2e_tl_session1', 'support', 2, 'stable', 'Adequate support'),
			('e2e_tl_session1', 'pawns', 3, 'improving', 'We are players'),
			('e2e_tl_session1', 'release', 1, 'declining', 'Hard to release'),
			('e2e_tl_session1', 'process', 2, 'stable', 'OK process'),
			('e2e_tl_session1', 'teamwork', 3, 'improving', 'Great teamwork'),
			-- Session 2 responses
			('e2e_tl_session2', 'mission', 2, 'stable', 'Clear enough'),
			('e2e_tl_session2', 'value', 3, 'improving', 'Great value'),
			('e2e_tl_session2', 'speed', 2, 'stable', 'OK speed'),
			('e2e_tl_session2', 'fun', 2, 'declining', 'Less fun'),
			('e2e_tl_session2', 'health', 3, 'improving', 'Better code'),
			('e2e_tl_session2', 'learning', 2, 'stable', 'Some learning'),
			('e2e_tl_session2', 'support', 3, 'improving', 'Great support'),
			('e2e_tl_session2', 'pawns', 2, 'stable', 'OK autonomy'),
			('e2e_tl_session2', 'release', 2, 'stable', 'Manageable'),
			('e2e_tl_session2', 'process', 3, 'improving', 'Better process'),
			('e2e_tl_session2', 'teamwork', 2, 'stable', 'OK teamwork'),
			-- Session 3 responses
			('e2e_tl_session3', 'mission', 3, 'improving', 'Crystal clear'),
			('e2e_tl_session3', 'value', 2, 'stable', 'Decent value'),
			('e2e_tl_session3', 'speed', 2, 'improving', 'Getting faster'),
			('e2e_tl_session3', 'fun', 3, 'improving', 'Fun team'),
			('e2e_tl_session3', 'health', 2, 'stable', 'Technical debt'),
			('e2e_tl_session3', 'learning', 3, 'improving', 'Learning lots'),
			('e2e_tl_session3', 'support', 2, 'stable', 'OK support'),
			('e2e_tl_session3', 'pawns', 3, 'improving', 'Empowered'),
			('e2e_tl_session3', 'release', 2, 'improving', 'Easier now'),
			('e2e_tl_session3', 'process', 2, 'stable', 'Works OK'),
			('e2e_tl_session3', 'teamwork', 3, 'improving', 'Great collaboration')
			ON CONFLICT DO NOTHING
		`)
		Expect(err).NotTo(HaveOccurred(), "Failed to insert test responses")
	})

	// loginAsTeamLead logs in as e2e_lead1 and navigates to /dashboard, waiting for data to load
	loginAsTeamLead := func(page playwright.Page) {
		_, err := page.Goto(frontendURL + "/login")
		Expect(err).NotTo(HaveOccurred())

		err = page.Locator("#username").Fill("e2e_lead1")
		Expect(err).NotTo(HaveOccurred())
		err = page.Locator("#password").Fill("demo")
		Expect(err).NotTo(HaveOccurred())
		err = page.Locator("button[type='submit']:has-text('Sign In')").Click()
		Expect(err).NotTo(HaveOccurred())

		// Wait for redirect to dashboard
		err = page.WaitForURL("**/dashboard", playwright.PageWaitForURLOptions{
			Timeout: playwright.Float(15000),
		})
		Expect(err).NotTo(HaveOccurred())

		// Wait for loading to finish — the "Loading..." text should disappear
		Eventually(func() bool {
			loadingEl := page.Locator("text=Loading...")
			visible, _ := loadingEl.IsVisible()
			return !visible
		}, 20*time.Second, 500*time.Millisecond).Should(BeTrue(), "Dashboard should finish loading")

		// Dismiss onboarding modal if shown (fresh Playwright context has empty localStorage)
		dismissOnboardingIfVisible(page)

		// e2e_lead1 is also assigned as team lead by other specs in this suite
		// (e.g. cadence, member-management, admin edit/assign/delete-team tests),
		// so the dashboard's default team (user's alphabetically-first led team)
		// is not guaranteed to be testTeamID. Pin the team explicitly whenever
		// the multi-team selector is present so this suite's assertions always
		// target the fixture data seeded for testTeamID.
		teamSelector := page.Locator("[data-testid='team-selector']")
		selectorVisible := false
		Eventually(func() bool {
			selectorVisible, _ = teamSelector.IsVisible()
			if selectorVisible {
				return true
			}
			heading, _ := page.Locator("h1").TextContent()
			return strings.Contains(heading, "E2E Team Alpha")
		}, 10*time.Second, 250*time.Millisecond).Should(BeTrue(), "Dashboard should select the fixture team")
		if selectorVisible {
			_, err = teamSelector.SelectOption(playwright.SelectOptionValues{
				Values: &[]string{testTeamID},
			})
			Expect(err).NotTo(HaveOccurred())
			selected, err := teamSelector.InputValue()
			Expect(err).NotTo(HaveOccurred())
			Expect(selected).To(Equal(testTeamID))

			// Wait for the dashboard to reload data for the selected team
			Eventually(func() bool {
				loadingEl := page.Locator("text=Loading...")
				visible, _ := loadingEl.IsVisible()
				return !visible
			}, 10*time.Second, 500*time.Millisecond).Should(BeTrue(), "Dashboard should finish reloading after team switch")
		}
	}

	// Response Distribution and Individual Responses default to the current half-year.
	// The seeded sessions stay on their stored legacy label, which is still a real option.
	const teamLeadFixturePeriod = "2024 - 2nd Half"

	selectFixturePeriod := func(page playwright.Page) {
		By("Selecting the seeded assessment period")
		periodFilter := page.Locator("[data-testid='period-filter']")
		err := periodFilter.WaitFor(playwright.LocatorWaitForOptions{
			State:   playwright.WaitForSelectorStateVisible,
			Timeout: playwright.Float(10000),
		})
		Expect(err).NotTo(HaveOccurred())
		_, err = periodFilter.SelectOption(playwright.SelectOptionValues{
			Values: &[]string{teamLeadFixturePeriod},
		})
		Expect(err).NotTo(HaveOccurred())
		selected, err := periodFilter.InputValue()
		Expect(err).NotTo(HaveOccurred())
		Expect(selected).To(Equal(teamLeadFixturePeriod))
	}

	Describe("Radar Chart View", func() {
		Context("when Team Lead views team health radar chart", func() {
			It("should display radar chart with all 11 dimensions", func() {
				page, err := browser.NewPage()
				Expect(err).NotTo(HaveOccurred())
				defer page.Close()

				By("Logging in as Team Lead")
				loginAsTeamLead(page)

				By("Verifying radar chart section is displayed")
				// Wait for the radar chart section (data-testid on wrapper div)
				radarSection := page.Locator("[data-testid='radar-chart-section']")
				err = radarSection.WaitFor(playwright.LocatorWaitForOptions{
					State:   playwright.WaitForSelectorStateVisible,
					Timeout: playwright.Float(15000),
				})
				Expect(err).NotTo(HaveOccurred())

				chart := page.Locator("[data-testid='radar-chart'], .recharts-radar, svg:has(.recharts-polar-grid)")
				err = chart.First().WaitFor(playwright.LocatorWaitForOptions{
					State:   playwright.WaitForSelectorStateVisible,
					Timeout: playwright.Float(10000),
				})
				Expect(err).NotTo(HaveOccurred())

				GinkgoWriter.Printf("Radar chart section displayed successfully\n")
			})
		})
	})

	Describe("Response Distribution Tab", func() {
		Context("when Team Lead views response distribution", func() {
			It("should display bar chart showing score distribution per dimension", func() {
				page, err := browser.NewPage()
				Expect(err).NotTo(HaveOccurred())
				defer page.Close()

				By("Logging in as Team Lead")
				loginAsTeamLead(page)

				By("Clicking on Response Distribution tab")
				distributionTab := page.Locator("[data-testid='distribution-tab']")
				err = distributionTab.WaitFor(playwright.LocatorWaitForOptions{
					State:   playwright.WaitForSelectorStateVisible,
					Timeout: playwright.Float(10000),
				})
				Expect(err).NotTo(HaveOccurred())
				err = distributionTab.Click()
				Expect(err).NotTo(HaveOccurred())
				time.Sleep(1 * time.Second)

				By("Verifying distribution section is displayed")
				distSection := page.Locator("[data-testid='distribution-chart-section']")
				err = distSection.WaitFor(playwright.LocatorWaitForOptions{
					State:   playwright.WaitForSelectorStateVisible,
					Timeout: playwright.Float(10000),
				})
				Expect(err).NotTo(HaveOccurred())

				// Distribution follows one period and defaults to the current half, which has no seeded rows.
				selectFixturePeriod(page)

				// Verify test data exists in the database before waiting for UI
				var sessionCount int
				dbErr := db.QueryRow("SELECT COUNT(*) FROM health_check_sessions WHERE team_id = $1 AND completed = true", testTeamID).Scan(&sessionCount)
				Expect(dbErr).NotTo(HaveOccurred())
				var responseCount int
				dbErr = db.QueryRow("SELECT COUNT(*) FROM health_check_responses WHERE session_id LIKE 'e2e_tl_%'").Scan(&responseCount)
				Expect(dbErr).NotTo(HaveOccurred())
				GinkgoWriter.Printf("Distribution tab: DB sessions=%d responses=%d\n", sessionCount, responseCount)

				// Click the "Chart" button to switch from breakdown view to chart view
				By("Switching to chart view")
				chartViewBtn := page.Locator("[data-testid='distribution-chart-btn']")
				err = chartViewBtn.WaitFor(playwright.LocatorWaitForOptions{
					State:   playwright.WaitForSelectorStateVisible,
					Timeout: playwright.Float(15000),
				})
				if err != nil {
					// Log page HTML for diagnosis before failing
					html, _ := page.Content()
					GinkgoWriter.Printf("distribution-chart-btn not visible. DB: sessions=%d responses=%d. Page excerpt: %s\n",
						sessionCount, responseCount,
						html[max(0, len(html)-2000):])
				}
				Expect(err).NotTo(HaveOccurred())

				err = chartViewBtn.Click()
				Expect(err).NotTo(HaveOccurred())

				// Wait for the chart to be visible after clicking
				By("Verifying bar chart is displayed")
				chartElement := page.Locator("[data-testid='distribution-chart']")
				err = chartElement.WaitFor(playwright.LocatorWaitForOptions{
					State:   playwright.WaitForSelectorStateVisible,
					Timeout: playwright.Float(10000),
				})
				Expect(err).NotTo(HaveOccurred())

				GinkgoWriter.Printf("Response distribution tab displayed successfully\n")
			})
		})
	})

	Describe("Individual Responses Tab", func() {
		Context("when Team Lead views individual responses", func() {
			It("should display list of team member responses with scores", func() {
				page, err := browser.NewPage()
				Expect(err).NotTo(HaveOccurred())
				defer page.Close()

				By("Logging in as Team Lead")
				loginAsTeamLead(page)

				By("Clicking on Individual Responses tab")
				responsesTab := page.Locator("[data-testid='responses-tab']")
				err = responsesTab.WaitFor(playwright.LocatorWaitForOptions{
					State:   playwright.WaitForSelectorStateVisible,
					Timeout: playwright.Float(10000),
				})
				Expect(err).NotTo(HaveOccurred())
				err = responsesTab.Click()
				Expect(err).NotTo(HaveOccurred())
				time.Sleep(1 * time.Second)

				By("Verifying individual responses section is displayed")
				responsesSection := page.Locator("[data-testid='responses-section']")
				err = responsesSection.WaitFor(playwright.LocatorWaitForOptions{
					State:   playwright.WaitForSelectorStateVisible,
					Timeout: playwright.Float(10000),
				})
				Expect(err).NotTo(HaveOccurred())

				// Cards and matrix rows exist only for the selected period. The current half is empty.
				selectFixturePeriod(page)

				responseCards := page.Locator("[data-testid='responses-section'] [data-testid='response-card']")
				err = responseCards.First().WaitFor(playwright.LocatorWaitForOptions{
					State:   playwright.WaitForSelectorStateVisible,
					Timeout: playwright.Float(10000),
				})
				Expect(err).NotTo(HaveOccurred())

				GinkgoWriter.Printf("Individual responses tab displayed successfully\n")
			})

			It("should show comments from team members", func() {
				page, err := browser.NewPage()
				Expect(err).NotTo(HaveOccurred())
				defer page.Close()

				By("Logging in as Team Lead")
				loginAsTeamLead(page)

				By("Navigating to Individual Responses")
				responsesTab := page.Locator("[data-testid='responses-tab']")
				_ = responsesTab.WaitFor(playwright.LocatorWaitForOptions{
					State:   playwright.WaitForSelectorStateVisible,
					Timeout: playwright.Float(10000),
				})
				_ = responsesTab.Click()
				time.Sleep(1 * time.Second)

				// The Matrix/Cards row is hidden while the selected period has no responses.
				selectFixturePeriod(page)

				By("Switching to Cards view")
				cardsButton := page.Locator("[data-testid='cards-view-btn']")
				err = cardsButton.Click()
				Expect(err).NotTo(HaveOccurred())

				By("Verifying a seeded team member comment is displayed")
				comment := page.GetByText("Great clarity")
				err = comment.WaitFor(playwright.LocatorWaitForOptions{
					State:   playwright.WaitForSelectorStateVisible,
					Timeout: playwright.Float(10000),
				})
				Expect(err).NotTo(HaveOccurred())

				GinkgoWriter.Printf("Team member comment displayed successfully\n")
			})
		})
	})

	Describe("Trends Tab", func() {
		Context("when Team Lead views trends over time", func() {
			BeforeEach(func() {
				// These two ids belong to this context. Delete then insert so a previous
				// individual row with the same id cannot survive via ON CONFLICT DO NOTHING.
				// Dates are submission dates. The stored assessment periods are the legacy
				// labels: "2022 - 1st Half" is H2 2022, and "2022 - 2nd Half" is H1 2023.
				_, err := db.Exec(`
					DELETE FROM health_check_responses
					WHERE session_id IN (
						SELECT id FROM health_check_sessions
						WHERE id IN ('e2e_tl_workshop_h1', 'e2e_tl_workshop_h2', 'e2e_trend_h1', 'e2e_trend_h2')
							OR (team_id = $1 AND survey_type = 'post_workshop' AND assessment_period IN ('2022 - 1st Half', '2022 - 2nd Half'))
					)
				`, testTeamID)
				Expect(err).NotTo(HaveOccurred())
				_, err = db.Exec(`
					DELETE FROM health_check_sessions
					WHERE id IN ('e2e_tl_workshop_h1', 'e2e_tl_workshop_h2', 'e2e_trend_h1', 'e2e_trend_h2')
						OR (team_id = $1 AND survey_type = 'post_workshop' AND assessment_period IN ('2022 - 1st Half', '2022 - 2nd Half'))
				`, testTeamID)
				Expect(err).NotTo(HaveOccurred())

				_, err = db.Exec(`
					INSERT INTO health_check_sessions (id, team_id, user_id, date, assessment_period, survey_type, completed) VALUES
					('e2e_tl_workshop_h1', $1, 'e2e_member1', '2023-01-15', '2022 - 2nd Half', 'post_workshop', true),
					('e2e_tl_workshop_h2', $1, 'e2e_member1', '2022-07-15', '2022 - 1st Half', 'post_workshop', true)
				`, testTeamID)
				Expect(err).NotTo(HaveOccurred(), "Failed to insert trend sessions")

				_, err = db.Exec(`
					INSERT INTO health_check_responses (session_id, dimension_id, score, trend, comment) VALUES
					('e2e_tl_workshop_h1', 'mission', 1, 'declining', 'Was unclear'),
					('e2e_tl_workshop_h1', 'value', 1, 'declining', 'Low value'),
					('e2e_tl_workshop_h1', 'speed', 1, 'declining', 'Very slow'),
					('e2e_tl_workshop_h2', 'mission', 2, 'improving', 'Getting better'),
					('e2e_tl_workshop_h2', 'value', 2, 'improving', 'More value'),
					('e2e_tl_workshop_h2', 'speed', 2, 'improving', 'Faster now')
				`)
				Expect(err).NotTo(HaveOccurred(), "Failed to insert trend responses")
			})

			selectTrendsSubview := func(page playwright.Page, view string) {
				testID := "trends-dimensions-btn"
				label := "By Dimension"
				if view == "overview" {
					testID = "trends-overview-btn"
					label = "Overview"
				}
				By("Selecting the " + label + " trends subview")
				button := page.Locator("[data-testid='" + testID + "']")
				err := button.WaitFor(playwright.LocatorWaitForOptions{
					State:   playwright.WaitForSelectorStateVisible,
					Timeout: playwright.Float(10000),
				})
				Expect(err).NotTo(HaveOccurred())
				err = button.Click()
				Expect(err).NotTo(HaveOccurred())
				Eventually(func() (string, error) {
					return button.GetAttribute("aria-pressed")
				}, 5*time.Second, 200*time.Millisecond).Should(Equal("true"))
			}

			It("should display line chart showing health trends across periods", func() {
				page, err := browser.NewPage()
				Expect(err).NotTo(HaveOccurred())
				defer page.Close()

				By("Logging in as Team Lead and selecting the fixture team")
				loginAsTeamLead(page)
				teamSelector := page.Locator("[data-testid='team-selector']")
				if visible, _ := teamSelector.IsVisible(); visible {
					selected, selectErr := teamSelector.InputValue()
					Expect(selectErr).NotTo(HaveOccurred())
					Expect(selected).To(Equal(testTeamID))
				}

				By("Clicking on Trends tab")
				trendsTab := page.Locator("[data-testid='trends-tab']")
				err = trendsTab.WaitFor(playwright.LocatorWaitForOptions{
					State:   playwright.WaitForSelectorStateVisible,
					Timeout: playwright.Float(10000),
				})
				Expect(err).NotTo(HaveOccurred())
				err = trendsTab.Click()
				Expect(err).NotTo(HaveOccurred())

				trendsSection := page.Locator("[data-testid='trends-chart-section']")
				err = trendsSection.WaitFor(playwright.LocatorWaitForOptions{
					State:   playwright.WaitForSelectorStateVisible,
					Timeout: playwright.Float(10000),
				})
				Expect(err).NotTo(HaveOccurred())

				selectTrendsSubview(page, "dimensions")

				By("Verifying By Dimension draws a line for mission across the two half-year periods")
				missionLine := trendsSection.Locator("[data-testid='dimension-trend-mission'] .recharts-line-curve")
				Eventually(func() (int, error) {
					return missionLine.Count()
				}, 10*time.Second, 250*time.Millisecond).Should(BeNumerically(">", 0))
				valueLine := trendsSection.Locator("[data-testid='dimension-trend-value'] .recharts-line-curve")
				Eventually(func() (int, error) {
					return valueLine.Count()
				}, 5*time.Second, 250*time.Millisecond).Should(BeNumerically(">", 0))

				selectTrendsSubview(page, "overview")

				By("Verifying Overview draws grouped bars for the stored half-year periods")
				overviewBars := trendsSection.Locator("[data-testid='manager-period-bars'] .recharts-bar-rectangle")
				Eventually(func() (int, error) {
					return overviewBars.Count()
				}, 10*time.Second, 250*time.Millisecond).Should(BeNumerically(">", 0))
				overviewLines, err := trendsSection.Locator("[data-testid='manager-period-bars'] .recharts-line-curve").Count()
				Expect(err).NotTo(HaveOccurred())
				Expect(overviewLines).To(Equal(0))
				missionCards, err := trendsSection.Locator("[data-testid='dimension-trend-mission']").Count()
				Expect(err).NotTo(HaveOccurred())
				Expect(missionCards).To(Equal(0))
				h2Of2022 := legacyHalfYearLabel("2022 - 1st Half")
				h1Of2023 := legacyHalfYearLabel("2022 - 2nd Half")
				Expect(h2Of2022).To(Equal("H2 2022"))
				Expect(h1Of2023).To(Equal("H1 2023"))
				bars := page.Locator("[data-testid='manager-period-bars']")
				for _, label := range []string{h2Of2022, h1Of2023} {
					Eventually(func() bool {
						visible, _ := bars.GetByText(label).IsVisible()
						return visible
					}, 5*time.Second, 250*time.Millisecond).Should(BeTrue(), "Overview should show %s", label)
				}
				individualLabel := legacyHalfYearLabel("2024 - 2nd Half")
				individualCount, err := bars.GetByText(individualLabel).Count()
				Expect(err).NotTo(HaveOccurred())
				Expect(individualCount).To(Equal(0))
			})

			It("should show no trend line or bars when only individual sessions exist", func() {
				_, err := db.Exec(`DELETE FROM health_check_responses WHERE session_id IN ('e2e_tl_workshop_h1', 'e2e_tl_workshop_h2')`)
				Expect(err).NotTo(HaveOccurred())
				_, err = db.Exec(`DELETE FROM health_check_sessions WHERE id IN ('e2e_tl_workshop_h1', 'e2e_tl_workshop_h2')`)
				Expect(err).NotTo(HaveOccurred())

				page, err := browser.NewPage()
				Expect(err).NotTo(HaveOccurred())
				defer page.Close()

				By("Logging in as Team Lead against individual sessions only")
				loginAsTeamLead(page)

				trendsTab := page.Locator("[data-testid='trends-tab']")
				err = trendsTab.WaitFor(playwright.LocatorWaitForOptions{
					State:   playwright.WaitForSelectorStateVisible,
					Timeout: playwright.Float(10000),
				})
				Expect(err).NotTo(HaveOccurred())
				err = trendsTab.Click()
				Expect(err).NotTo(HaveOccurred())

				selectTrendsSubview(page, "dimensions")
				Eventually(func() bool {
					message := page.Locator("[data-testid='trends-chart-section']").GetByText("No trend data available")
					visible, _ := message.IsVisible()
					return visible
				}, 10*time.Second, 250*time.Millisecond).Should(BeTrue())
				dimensionLines, err := page.Locator("[data-testid='trends-chart-section'] .recharts-line-curve").Count()
				Expect(err).NotTo(HaveOccurred())
				Expect(dimensionLines).To(Equal(0))

				selectTrendsSubview(page, "overview")
				Eventually(func() bool {
					message := page.Locator("[data-testid='trends-chart-section']").GetByText("No post-workshop trend data for this team")
					visible, _ := message.IsVisible()
					return visible
				}, 10*time.Second, 250*time.Millisecond).Should(BeTrue())
				overviewBars, err := page.Locator("[data-testid='manager-period-bars'] .recharts-bar-rectangle").Count()
				Expect(err).NotTo(HaveOccurred())
				Expect(overviewBars).To(Equal(0))
			})
		})
	})

	Describe("Score Band Legend", func() {
		Context("when Team Lead views the radar chart tab", func() {
			It("should display the score band legend", func() {
				page, err := browser.NewPage()
				Expect(err).NotTo(HaveOccurred())
				defer page.Close()

				By("Logging in as Team Lead")
				loginAsTeamLead(page)

				By("Verifying score band legend is visible on radar tab")
				legend := page.Locator("[data-testid='score-band-legend']")
				err = legend.WaitFor(playwright.LocatorWaitForOptions{
					State:   playwright.WaitForSelectorStateVisible,
					Timeout: playwright.Float(15000),
				})
				Expect(err).NotTo(HaveOccurred())

				By("Verifying all four bands are shown")
				legendText, err := legend.InnerText()
				Expect(err).NotTo(HaveOccurred())
				Expect(legendText).To(ContainSubstring("Excellent"))
				Expect(legendText).To(ContainSubstring("Good"))
				Expect(legendText).To(ContainSubstring("Fair"))
				Expect(legendText).To(ContainSubstring("Poor"))

				GinkgoWriter.Printf("Score band legend displayed successfully\n")
			})
		})
	})

	Describe("Export to Excel", func() {
		Context("when Team Lead has data and clicks export", func() {
			It("should show the export button when individual responses are loaded", func() {
				page, err := browser.NewPage()
				Expect(err).NotTo(HaveOccurred())
				defer page.Close()

				By("Logging in as Team Lead")
				loginAsTeamLead(page)

				By("Waiting for data to load on dashboard")
				radarSection := page.Locator("[data-testid='radar-chart-section']")
				err = radarSection.WaitFor(playwright.LocatorWaitForOptions{
					State:   playwright.WaitForSelectorStateVisible,
					Timeout: playwright.Float(15000),
				})
				Expect(err).NotTo(HaveOccurred())

				By("Clicking Individual Responses tab to load data for export")
				responsesTab := page.Locator("[data-testid='responses-tab']")
				err = responsesTab.WaitFor(playwright.LocatorWaitForOptions{
					State:   playwright.WaitForSelectorStateVisible,
					Timeout: playwright.Float(10000),
				})
				Expect(err).NotTo(HaveOccurred())
				err = responsesTab.Click()
				Expect(err).NotTo(HaveOccurred())

				selectFixturePeriod(page)

				By("Waiting for response cards to load")
				Eventually(func() bool {
					cards := page.Locator("[data-testid='responses-section'] [data-testid='response-card']")
					count, _ := cards.Count()
					return count > 0
				}, 15*time.Second, 500*time.Millisecond).Should(BeTrue(), "Response cards should load")

				By("Going back to radar tab where export button is shown")
				radarTab := page.Locator("[data-testid='radar-tab']")
				err = radarTab.Click()
				Expect(err).NotTo(HaveOccurred())

				By("Verifying export button is visible")
				exportBtn := page.Locator("[data-testid='export-excel-btn']")
				err = exportBtn.WaitFor(playwright.LocatorWaitForOptions{
					State:   playwright.WaitForSelectorStateVisible,
					Timeout: playwright.Float(10000),
				})
				Expect(err).NotTo(HaveOccurred())

				GinkgoWriter.Printf("Export to Excel button is visible for Team Lead\n")
			})
		})
	})

	Describe("Team Lead Survey Access", func() {
		Context("when Team Lead wants to take a survey", func() {
			It("should allow Team Lead to complete health check survey", func() {
				page, err := browser.NewPage()
				Expect(err).NotTo(HaveOccurred())
				defer page.Close()

				By("Logging in as Team Lead")
				loginAsTeamLead(page)

				By("Navigating to survey page")
				_, err = page.Goto(frontendURL + "/survey")
				Expect(err).NotTo(HaveOccurred())

				err = page.WaitForLoadState(playwright.PageWaitForLoadStateOptions{
					State: playwright.LoadStateNetworkidle,
				})
				Expect(err).NotTo(HaveOccurred())

				By("Verifying survey page loads with dimensions")
				missionLabel := page.Locator("text=Mission")
				err = missionLabel.WaitFor(playwright.LocatorWaitForOptions{
					State:   playwright.WaitForSelectorStateVisible,
					Timeout: playwright.Float(10000),
				})
				Expect(err).NotTo(HaveOccurred())

				GinkgoWriter.Printf("Team Lead can access survey successfully\n")
			})
		})
	})
})
