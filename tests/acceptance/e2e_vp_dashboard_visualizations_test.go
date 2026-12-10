package acceptance_test

import (
	"fmt"
	"time"

	"github.com/agopalakrishnan/teams360/backend/domain/healthcheck"
	"github.com/mxschmitt/playwright-go"
	. "github.com/onsi/ginkgo/v2"
	. "github.com/onsi/gomega"
)

var _ = Describe("E2E: VP Dashboard Visualizations", Label("e2e"), func() {
	var (
		page playwright.Page
		ctx  playwright.BrowserContext
	)

	BeforeEach(func() {
		var err error
		ctx, err = browser.NewContext()
		Expect(err).NotTo(HaveOccurred())

		page, err = ctx.NewPage()
		Expect(err).NotTo(HaveOccurred())

		// Clean up test data before each test
		_, err = db.Exec(`
			DELETE FROM health_check_responses WHERE session_id LIKE 'e2e_vp_%';
			DELETE FROM health_check_sessions WHERE id LIKE 'e2e_vp_%';
			DELETE FROM team_supervisors WHERE team_id LIKE 'e2e_vp_%';
			DELETE FROM team_members WHERE team_id LIKE 'e2e_vp_%';
			DELETE FROM teams WHERE id LIKE 'e2e_vp_%';
			DELETE FROM users WHERE id LIKE 'e2e_vp_%';
		`)
		Expect(err).NotTo(HaveOccurred())
	})

	AfterEach(func() {
		if page != nil {
			page.Close()
		}
		if ctx != nil {
			ctx.Close()
		}
	})

	// Trends shows one selected team. The chart and the no-history message are both behind that choice.
	selectTrendTeam := func(name string) {
		By("Selecting " + name + " for trends")
		pill := page.Locator("button").Filter(playwright.LocatorFilterOptions{HasText: name})
		err := pill.First().WaitFor(playwright.LocatorWaitForOptions{
			State:   playwright.WaitForSelectorStateVisible,
			Timeout: playwright.Float(10000),
		})
		Expect(err).NotTo(HaveOccurred())
		err = pill.First().Click()
		Expect(err).NotTo(HaveOccurred())
	}

	// Overview is grouped bars. By Dimension is the line chart. Neither is "All Teams".
	selectTrendsSubview := func(view string) {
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

	Describe("VP views aggregated radar chart", func() {
		Context("when VP has multiple teams with health check data", func() {
			It("should display radar chart showing aggregated health scores across all teams", func() {
				// Given: VP with multiple teams having health check submissions
				By("Setting up VP with multiple teams and health check data")

				// Create VP user
				_, err := db.Exec(`
					INSERT INTO users (id, username, email, full_name, hierarchy_level_id, password_hash)
					VALUES ('e2e_vp_radar', 'e2e_vp_radar', 'e2e_vp_radar@test.com', 'E2E VP Radar Test', 'level-1', $1)
				`, DemoPasswordHash)
				Expect(err).NotTo(HaveOccurred())

				// Create teams under VP
				_, err = db.Exec(`
					INSERT INTO teams (id, name, team_lead_id)
					VALUES
						('e2e_vp_team1', 'E2E VP Alpha Squad', 'e2e_vp_radar'),
						('e2e_vp_team2', 'E2E VP Beta Squad', 'e2e_vp_radar')
				`)
				Expect(err).NotTo(HaveOccurred())

				// Add supervisor chains (VP supervises both teams)
				_, err = db.Exec(`
					INSERT INTO team_supervisors (team_id, user_id, hierarchy_level_id, position)
					VALUES
						('e2e_vp_team1', 'e2e_vp_radar', 'level-1', 1),
						('e2e_vp_team2', 'e2e_vp_radar', 'level-1', 1)
				`)
				Expect(err).NotTo(HaveOccurred())

				// The stored period is the current canonical half-year, and the session date
				// falls inside that half. H1 is January–June; H2 is July–December.
				now := time.Now()
				half, year := healthcheck.HalfYearOf(now)
				radarPeriod := fmt.Sprintf("%d H%d", year, half)
				canonicalPeriod, canonicalOK := healthcheck.CanonicalPeriod(radarPeriod)
				Expect(canonicalOK).To(BeTrue())
				Expect(canonicalPeriod).To(Equal(radarPeriod))
				_, err = db.Exec(`
					INSERT INTO health_check_sessions (id, team_id, user_id, date, assessment_period, survey_type, completed)
					VALUES
						('e2e_vp_sess1', 'e2e_vp_team1', 'e2e_vp_radar', $1, $2, 'post_workshop', true),
						('e2e_vp_sess2', 'e2e_vp_team2', 'e2e_vp_radar', $1, $2, 'post_workshop', true)
				`, now.Format("2006-01-02"), radarPeriod)
				Expect(err).NotTo(HaveOccurred())

				// Add responses with different scores per dimension
				// Team 1: mission=3, value=2, speed=3, fun=2 (avg 2.5)
				// Team 2: mission=2, value=3, speed=2, fun=3 (avg 2.5)
				// Aggregated avg per dimension: mission=2.5, value=2.5, speed=2.5, fun=2.5
				_, err = db.Exec(`
					INSERT INTO health_check_responses (session_id, dimension_id, score, trend, comment)
					VALUES
						('e2e_vp_sess1', 'mission', 3, 'improving', 'Clear goals'),
						('e2e_vp_sess1', 'value', 2, 'stable', 'Good value'),
						('e2e_vp_sess1', 'speed', 3, 'improving', 'Fast delivery'),
						('e2e_vp_sess1', 'fun', 2, 'stable', 'Could be better'),
						('e2e_vp_sess2', 'mission', 2, 'stable', 'Some clarity needed'),
						('e2e_vp_sess2', 'value', 3, 'improving', 'Great value'),
						('e2e_vp_sess2', 'speed', 2, 'declining', 'Need to speed up'),
						('e2e_vp_sess2', 'fun', 3, 'improving', 'Fun team')
				`)
				Expect(err).NotTo(HaveOccurred())

				// When: VP logs in and navigates to manager dashboard
				By("VP logging in to the application")
				_, err = page.Goto(frontendURL + "/login")
				Expect(err).NotTo(HaveOccurred())

				err = page.Locator("input[name='username']").Fill("e2e_vp_radar")
				Expect(err).NotTo(HaveOccurred())

				err = page.Locator("input[name='password']").Fill("demo")
				Expect(err).NotTo(HaveOccurred())

				err = page.Locator("button[type='submit']").Click()
				Expect(err).NotTo(HaveOccurred())

				By("Waiting for redirect to manager dashboard")
				Eventually(func() string {
					return page.URL()
				}, 10*time.Second, 500*time.Millisecond).Should(ContainSubstring("/manager"))
				dismissOnboardingIfVisible(page)

				// Wait for dashboard to load
				_, err = page.WaitForSelector("text=Team Health Overview", playwright.PageWaitForSelectorOptions{
					Timeout: playwright.Float(10000),
				})
				Expect(err).NotTo(HaveOccurred())

				By("Selecting the canonical half-year that contains the workshop sessions")
				periodFilter := page.Locator("[data-testid='period-filter']")
				err = periodFilter.WaitFor(playwright.LocatorWaitForOptions{
					State:   playwright.WaitForSelectorStateVisible,
					Timeout: playwright.Float(10000),
				})
				Expect(err).NotTo(HaveOccurred())
				Eventually(func() (int, error) {
					return periodFilter.Locator(fmt.Sprintf("option[value='%s']", radarPeriod)).Count()
				}, 10*time.Second, 250*time.Millisecond).Should(Equal(1))
				_, err = periodFilter.SelectOption(playwright.SelectOptionValues{
					Values: &[]string{radarPeriod},
				})
				Expect(err).NotTo(HaveOccurred())
				selectedPeriod, err := periodFilter.InputValue()
				Expect(err).NotTo(HaveOccurred())
				Expect(selectedPeriod).To(Equal(radarPeriod))

				By("VP clicking on Radar tab")
				// Click on the Radar tab to view aggregated radar chart
				radarTab := page.Locator("[data-testid='radar-tab']")
				err = radarTab.Click()
				Expect(err).NotTo(HaveOccurred())

				// Wait for loading spinner to appear and disappear (indicates data fetch complete)
				By("Waiting for radar data to load")
				Eventually(func() bool {
					loadingSpinner := page.Locator(".animate-spin")
					visible, _ := loadingSpinner.IsVisible()
					return !visible // Wait for spinner to disappear
				}, 15*time.Second, 500*time.Millisecond).Should(BeTrue())

				// Then: Radar chart should be visible with aggregated data
				By("Verifying radar chart is displayed")
				Eventually(func() bool {
					radarChart := page.Locator("[data-testid='vp-radar-chart']")
					visible, _ := radarChart.IsVisible()
					return visible
				}, 15*time.Second, 500*time.Millisecond).Should(BeTrue())

				// Verify the radar chart title indicates aggregated view
				By("Verifying radar chart shows aggregated title")
				radarTitle := page.Locator("text=Aggregated Health Overview")
				visible, err := radarTitle.IsVisible()
				Expect(err).NotTo(HaveOccurred())
				Expect(visible).To(BeTrue())

				// Polar labels are the dimension names from HEALTH_DIMENSIONS, drawn on
				// .recharts-polar-angle-axis-tick-value. A page-wide text=Mission locator
				// also matches the inner tspan, and IsVisible then errors.
				By("Verifying the radar axis shows the aggregated dimension names")
				axisLabels := page.Locator("[data-testid='vp-radar-chart'] .recharts-polar-angle-axis-tick-value")
				Eventually(func() ([]string, error) {
					return axisLabels.AllTextContents()
				}, 10*time.Second, 250*time.Millisecond).Should(ConsistOf(
					"Mission",
					"Delivering Value",
					"Speed",
					"Fun",
				))
			})
		})
	})

	Describe("VP views health trends over time", func() {
		Context("when VP has teams with health data across multiple assessment periods", func() {
			It("should display trends chart showing health changes over time", func() {
				// Given: VP with teams that have health checks in multiple periods
				By("Setting up VP with historical health check data")

				// Create VP user
				_, err := db.Exec(`
					INSERT INTO users (id, username, email, full_name, hierarchy_level_id, password_hash)
					VALUES ('e2e_vp_trends', 'e2e_vp_trends', 'e2e_vp_trends@test.com', 'E2E VP Trends Test', 'level-1', $1)
				`, DemoPasswordHash)
				Expect(err).NotTo(HaveOccurred())

				// Create team under VP
				_, err = db.Exec(`
					INSERT INTO teams (id, name, team_lead_id)
					VALUES ('e2e_vp_trend_team', 'E2E VP Trends Squad', 'e2e_vp_trends')
				`)
				Expect(err).NotTo(HaveOccurred())

				// Add supervisor chain
				_, err = db.Exec(`
					INSERT INTO team_supervisors (team_id, user_id, hierarchy_level_id, position)
					VALUES ('e2e_vp_trend_team', 'e2e_vp_trends', 'level-1', 1)
				`)
				Expect(err).NotTo(HaveOccurred())

				// Create health check sessions across different periods (showing improvement)
				_, err = db.Exec(`
					INSERT INTO health_check_sessions (id, team_id, user_id, date, assessment_period, survey_type, completed)
					VALUES
						('e2e_vp_trend_s1', 'e2e_vp_trend_team', 'e2e_vp_trends', '2023-07-15', '2023 - 1st Half', 'post_workshop', true),
						('e2e_vp_trend_s2', 'e2e_vp_trend_team', 'e2e_vp_trends', '2024-01-15', '2023 - 2nd Half', 'post_workshop', true),
						('e2e_vp_trend_s3', 'e2e_vp_trend_team', 'e2e_vp_trends', '2024-07-15', '2024 - 1st Half', 'post_workshop', true)
				`)
				Expect(err).NotTo(HaveOccurred())

				// Add responses showing improvement over time
				// Period 1 (2023 - 1st Half): mission=1, value=2 (avg 1.5)
				// Period 2 (2023 - 2nd Half): mission=2, value=2 (avg 2.0)
				// Period 3 (2024 - 1st Half): mission=3, value=3 (avg 3.0)
				_, err = db.Exec(`
					INSERT INTO health_check_responses (session_id, dimension_id, score, trend, comment)
					VALUES
						('e2e_vp_trend_s1', 'mission', 1, 'declining', 'Unclear direction'),
						('e2e_vp_trend_s1', 'value', 2, 'stable', 'Some value'),
						('e2e_vp_trend_s2', 'mission', 2, 'improving', 'Getting better'),
						('e2e_vp_trend_s2', 'value', 2, 'stable', 'Consistent'),
						('e2e_vp_trend_s3', 'mission', 3, 'improving', 'Crystal clear'),
						('e2e_vp_trend_s3', 'value', 3, 'improving', 'Great value')
				`)
				Expect(err).NotTo(HaveOccurred())

				// When: VP logs in and navigates to trends view
				By("VP logging in to the application")
				_, err = page.Goto(frontendURL + "/login")
				Expect(err).NotTo(HaveOccurred())

				err = page.Locator("input[name='username']").Fill("e2e_vp_trends")
				Expect(err).NotTo(HaveOccurred())

				err = page.Locator("input[name='password']").Fill("demo")
				Expect(err).NotTo(HaveOccurred())

				err = page.Locator("button[type='submit']").Click()
				Expect(err).NotTo(HaveOccurred())

				By("Waiting for redirect to manager dashboard")
				Eventually(func() string {
					return page.URL()
				}, 10*time.Second, 500*time.Millisecond).Should(ContainSubstring("/manager"))
				dismissOnboardingIfVisible(page)

				// Wait for dashboard to load
				_, err = page.WaitForSelector("text=Team Health Overview", playwright.PageWaitForSelectorOptions{
					Timeout: playwright.Float(10000),
				})
				Expect(err).NotTo(HaveOccurred())

				By("VP clicking on Trends tab")
				// Click on the Trends tab to view health trends over time
				trendsTab := page.Locator("[data-testid='trends-tab']")
				err = trendsTab.Click()
				Expect(err).NotTo(HaveOccurred())

				selectTrendTeam("E2E VP Trends Squad")

				By("Verifying trends chart shows appropriate title")
				trendsTitle := page.Locator("text=Health Trends Over Time")
				visible, err := trendsTitle.IsVisible()
				Expect(err).NotTo(HaveOccurred())
				Expect(visible).To(BeTrue())

				selectTrendsSubview("dimensions")

				// Mission and value each have a score in all three stored periods, so each card draws a line.
				By("Verifying By Dimension draws a line for a dimension with more than one period")
				missionLine := page.Locator("[data-testid='vp-trends-chart'] [data-testid='dimension-trend-mission'] .recharts-line-curve")
				Eventually(func() (int, error) {
					return missionLine.Count()
				}, 10*time.Second, 250*time.Millisecond).Should(BeNumerically(">", 0))
				valueLine := page.Locator("[data-testid='vp-trends-chart'] [data-testid='dimension-trend-value'] .recharts-line-curve")
				Eventually(func() (int, error) {
					return valueLine.Count()
				}, 5*time.Second, 250*time.Millisecond).Should(BeNumerically(">", 0))
				speedCards, err := page.Locator("[data-testid='dimension-trend-speed']").Count()
				Expect(err).NotTo(HaveOccurred())
				Expect(speedCards).To(Equal(0))

				selectTrendsSubview("overview")

				By("Verifying Overview draws grouped bars for the stored half-year periods")
				overviewBars := page.Locator("[data-testid='vp-trends-chart'] [data-testid='manager-period-bars'] .recharts-bar-rectangle")
				Eventually(func() (int, error) {
					return overviewBars.Count()
				}, 10*time.Second, 250*time.Millisecond).Should(BeNumerically(">", 0))
				overviewLines, err := page.Locator("[data-testid='manager-period-bars'] .recharts-line-curve").Count()
				Expect(err).NotTo(HaveOccurred())
				Expect(overviewLines).To(Equal(0))
				missionCards, err := page.Locator("[data-testid='dimension-trend-mission']").Count()
				Expect(err).NotTo(HaveOccurred())
				Expect(missionCards).To(Equal(0))
				bars := page.Locator("[data-testid='manager-period-bars']")
				for _, period := range []string{"2023 - 1st Half", "2023 - 2nd Half", "2024 - 1st Half"} {
					label := legacyHalfYearLabel(period)
					Eventually(func() bool {
						visible, _ := bars.GetByText(label).IsVisible()
						return visible
					}, 5*time.Second, 250*time.Millisecond).Should(BeTrue(), "Overview should show %s for %s", label, period)
				}
			})
		})

		Context("when VP has no historical data", func() {
			It("should display empty state message for trends", func() {
				// Given: VP with team but no health check sessions
				By("Setting up VP with team but no health checks")

				_, err := db.Exec(`
					INSERT INTO users (id, username, email, full_name, hierarchy_level_id, password_hash)
					VALUES ('e2e_vp_empty_trend', 'e2e_vp_empty_trend', 'e2e_vp_empty_trend@test.com', 'E2E VP Empty Trends', 'level-1', $1)
				`, DemoPasswordHash)
				Expect(err).NotTo(HaveOccurred())

				_, err = db.Exec(`
					INSERT INTO teams (id, name, team_lead_id)
					VALUES ('e2e_vp_empty_team', 'E2E VP Empty Squad', 'e2e_vp_empty_trend')
				`)
				Expect(err).NotTo(HaveOccurred())

				_, err = db.Exec(`
					INSERT INTO team_supervisors (team_id, user_id, hierarchy_level_id, position)
					VALUES ('e2e_vp_empty_team', 'e2e_vp_empty_trend', 'level-1', 1)
				`)
				Expect(err).NotTo(HaveOccurred())

				// When: VP logs in and navigates to trends view
				By("VP logging in")
				_, err = page.Goto(frontendURL + "/login")
				Expect(err).NotTo(HaveOccurred())

				err = page.Locator("input[name='username']").Fill("e2e_vp_empty_trend")
				Expect(err).NotTo(HaveOccurred())

				err = page.Locator("input[name='password']").Fill("demo")
				Expect(err).NotTo(HaveOccurred())

				err = page.Locator("button[type='submit']").Click()
				Expect(err).NotTo(HaveOccurred())

				Eventually(func() string {
					return page.URL()
				}, 10*time.Second, 500*time.Millisecond).Should(ContainSubstring("/manager"))
				dismissOnboardingIfVisible(page)

				_, err = page.WaitForSelector("text=Team Health Overview", playwright.PageWaitForSelectorOptions{
					Timeout: playwright.Float(10000),
				})
				Expect(err).NotTo(HaveOccurred())

				By("VP clicking on Trends tab")
				trendsTab := page.Locator("[data-testid='trends-tab']")
				err = trendsTab.Click()
				Expect(err).NotTo(HaveOccurred())

				By("Verifying a team must be selected before trend data is requested")
				Eventually(func() bool {
					prompt := page.Locator("text=Select a team to see its post-workshop periods")
					visible, _ := prompt.IsVisible()
					return visible
				}, 10*time.Second, 500*time.Millisecond).Should(BeTrue())

				selectTrendTeam("E2E VP Empty Squad")

				selectTrendsSubview("dimensions")
				By("Verifying By Dimension has no line when the team has no post-workshop scores")
				Eventually(func() bool {
					emptyMessage := page.Locator("[data-testid='vp-trends-chart']").GetByText("No trend data available")
					visible, _ := emptyMessage.IsVisible()
					return visible
				}, 10*time.Second, 500*time.Millisecond).Should(BeTrue())
				dimensionLines, err := page.Locator("[data-testid='vp-trends-chart'] .recharts-line-curve").Count()
				Expect(err).NotTo(HaveOccurred())
				Expect(dimensionLines).To(Equal(0))

				selectTrendsSubview("overview")
				By("Verifying Overview has no bars when the team has no post-workshop scores")
				Eventually(func() bool {
					emptyMessage := page.Locator("[data-testid='vp-trends-chart']").GetByText("No post-workshop trend data for this team")
					visible, _ := emptyMessage.IsVisible()
					return visible
				}, 10*time.Second, 500*time.Millisecond).Should(BeTrue())
				overviewBars, err := page.Locator("[data-testid='manager-period-bars'] .recharts-bar-rectangle").Count()
				Expect(err).NotTo(HaveOccurred())
				Expect(overviewBars).To(Equal(0))
			})
		})
	})

	Describe("VP navigates between visualization tabs", func() {
		Context("when VP has full dashboard access", func() {
			It("should allow seamless navigation between Teams, Radar, and Trends tabs", func() {
				// Given: VP with team data
				By("Setting up VP with team and health data")

				_, err := db.Exec(`
					INSERT INTO users (id, username, email, full_name, hierarchy_level_id, password_hash)
					VALUES ('e2e_vp_nav', 'e2e_vp_nav', 'e2e_vp_nav@test.com', 'E2E VP Navigation', 'level-1', $1)
				`, DemoPasswordHash)
				Expect(err).NotTo(HaveOccurred())

				_, err = db.Exec(`
					INSERT INTO teams (id, name, team_lead_id)
					VALUES ('e2e_vp_nav_team', 'E2E VP Nav Squad', 'e2e_vp_nav')
				`)
				Expect(err).NotTo(HaveOccurred())

				_, err = db.Exec(`
					INSERT INTO team_supervisors (team_id, user_id, hierarchy_level_id, position)
					VALUES ('e2e_vp_nav_team', 'e2e_vp_nav', 'level-1', 1)
				`)
				Expect(err).NotTo(HaveOccurred())

				currentDate := time.Now().Format("2006-01-02")
				_, err = db.Exec(`
					INSERT INTO health_check_sessions (id, team_id, user_id, date, assessment_period, survey_type, completed)
					VALUES ('e2e_vp_nav_sess', 'e2e_vp_nav_team', 'e2e_vp_nav', $1, '2024 - 2nd Half', 'post_workshop', true)
				`, currentDate)
				Expect(err).NotTo(HaveOccurred())

				_, err = db.Exec(`
					INSERT INTO health_check_responses (session_id, dimension_id, score, trend, comment)
					VALUES
						('e2e_vp_nav_sess', 'mission', 3, 'improving', 'Clear mission'),
						('e2e_vp_nav_sess', 'value', 2, 'stable', 'Good value')
				`)
				Expect(err).NotTo(HaveOccurred())

				// When: VP logs in
				By("VP logging in")
				_, err = page.Goto(frontendURL + "/login")
				Expect(err).NotTo(HaveOccurred())

				err = page.Locator("input[name='username']").Fill("e2e_vp_nav")
				Expect(err).NotTo(HaveOccurred())

				err = page.Locator("input[name='password']").Fill("demo")
				Expect(err).NotTo(HaveOccurred())

				err = page.Locator("button[type='submit']").Click()
				Expect(err).NotTo(HaveOccurred())

				Eventually(func() string {
					return page.URL()
				}, 10*time.Second, 500*time.Millisecond).Should(ContainSubstring("/manager"))
				dismissOnboardingIfVisible(page)

				_, err = page.WaitForSelector("text=Team Health Overview", playwright.PageWaitForSelectorOptions{
					Timeout: playwright.Float(10000),
				})
				Expect(err).NotTo(HaveOccurred())

				// Select the assessment period that matches our test data
				By("Selecting assessment period filter")
				periodFilter := page.Locator("[data-testid='period-filter']")
				_, err = periodFilter.SelectOption(playwright.SelectOptionValues{
					Values: &[]string{"2024 - 2nd Half"},
				})
				Expect(err).NotTo(HaveOccurred())
				time.Sleep(500 * time.Millisecond) // Wait for data refresh

				// Then: Should be able to navigate between all tabs
				By("Verifying Post Workshop Survey Results tab is active by default and shows team data")
				teamCard := page.Locator("[data-testid='team-health-card']").First()
				err = teamCard.WaitFor(playwright.LocatorWaitForOptions{
					State:   playwright.WaitForSelectorStateVisible,
					Timeout: playwright.Float(10000),
				})
				Expect(err).NotTo(HaveOccurred())

				By("Clicking on Radar tab and verifying content")
				radarTab := page.Locator("[data-testid='radar-tab']")
				err = radarTab.Click()
				Expect(err).NotTo(HaveOccurred())

				// Wait for loading spinner to disappear
				Eventually(func() bool {
					loadingSpinner := page.Locator(".animate-spin")
					visible, _ := loadingSpinner.IsVisible()
					return !visible
				}, 15*time.Second, 500*time.Millisecond).Should(BeTrue())

				Eventually(func() bool {
					radarContent := page.Locator("[data-testid='vp-radar-chart']")
					visible, _ := radarContent.IsVisible()
					return visible
				}, 15*time.Second, 500*time.Millisecond).Should(BeTrue())

				By("Clicking on Trends tab and verifying content")
				trendsTab := page.Locator("[data-testid='trends-tab']")
				err = trendsTab.Click()
				Expect(err).NotTo(HaveOccurred())

				selectTrendTeam("E2E VP Nav Squad")

				// Wait for loading spinner to disappear
				Eventually(func() bool {
					loadingSpinner := page.Locator(".animate-spin")
					visible, _ := loadingSpinner.IsVisible()
					return !visible
				}, 15*time.Second, 500*time.Millisecond).Should(BeTrue())

				Eventually(func() bool {
					trendsContent := page.Locator("[data-testid='vp-trends-chart']")
					visible, _ := trendsContent.IsVisible()
					return visible
				}, 15*time.Second, 500*time.Millisecond).Should(BeTrue())

				By("Clicking back to Post Workshop Survey Results tab")
				teamsTab := page.Locator("button:has-text('Post Workshop Survey Results')")
				err = teamsTab.Click()
				Expect(err).NotTo(HaveOccurred())

				Eventually(func() bool {
					teamCard := page.Locator("[data-testid='team-health-card']").First()
					visible, _ := teamCard.IsVisible()
					return visible
				}, 5*time.Second, 500*time.Millisecond).Should(BeTrue())
			})
		})
	})
})
