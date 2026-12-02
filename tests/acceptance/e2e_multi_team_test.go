package acceptance_test

import (
	"time"

	. "github.com/onsi/ginkgo/v2"
	. "github.com/onsi/gomega"
	"github.com/mxschmitt/playwright-go"
)

var _ = Describe("E2E: Multi-Team Switcher", Label("e2e"), func() {
	var (
		page     playwright.Page
		ctx      playwright.BrowserContext
		userID   = "e2e_multi_user"
		teamAID  = "e2e_multi_team_a"
		teamBID  = "e2e_multi_team_b"
	)

	BeforeEach(func() {
		// Clean up any previous test data
		_, _ = db.Exec(`DELETE FROM health_check_responses WHERE session_id IN ('e2e_multi_s1', 'e2e_multi_s2')`)
		_, _ = db.Exec(`DELETE FROM health_check_sessions WHERE team_id IN ($1, $2)`, teamAID, teamBID)
		_, _ = db.Exec(`DELETE FROM team_members WHERE team_id IN ($1, $2)`, teamAID, teamBID)
		_, _ = db.Exec(`DELETE FROM team_supervisors WHERE team_id IN ($1, $2)`, teamAID, teamBID)
		_, _ = db.Exec(`DELETE FROM teams WHERE id IN ($1, $2)`, teamAID, teamBID)
		_, _ = db.Exec(`DELETE FROM users WHERE id = $1`, userID)

		// Create test user (team lead level)
		_, err := db.Exec(`
			INSERT INTO users (id, username, email, full_name, hierarchy_level_id, password_hash)
			VALUES ($1, $2, $3, 'E2E Multi-Team User', 'level-4', $4)
		`, userID, userID, userID+"@teams360.demo", DemoPasswordHash)
		Expect(err).NotTo(HaveOccurred())

		// Create two teams with this user as lead
		_, err = db.Exec(`
			INSERT INTO teams (id, name, team_lead_id) VALUES
			($1, 'Alpha Squad', $3),
			($2, 'Beta Squad', $3)
		`, teamAID, teamBID, userID)
		Expect(err).NotTo(HaveOccurred())

		// The user leads both teams (team_members rows with team_role 'lead'),
		// so sign-in offers one Team Lead context per team.
		_, err = db.Exec(`
			INSERT INTO team_members (team_id, user_id, team_role) VALUES
			($1, $3, 'lead'),
			($2, $3, 'lead')
		`, teamAID, teamBID, userID)
		Expect(err).NotTo(HaveOccurred())

		// Seed health check sessions for each team
		_, err = db.Exec(`
			INSERT INTO health_check_sessions (id, team_id, user_id, date, assessment_period, completed) VALUES
			('e2e_multi_s1', $1, 'e2e_member1', '2022-01-15', '2021 - 2nd Half', true),
			('e2e_multi_s2', $2, 'e2e_member2', '2022-01-16', '2021 - 2nd Half', true)
			ON CONFLICT (id) DO NOTHING
		`, teamAID, teamBID)
		Expect(err).NotTo(HaveOccurred())

		// Seed responses for team A session
		_, err = db.Exec(`
			INSERT INTO health_check_responses (session_id, dimension_id, score, trend, comment) VALUES
			('e2e_multi_s1', 'mission', 3, 'improving', ''),
			('e2e_multi_s1', 'value', 2, 'stable', ''),
			('e2e_multi_s1', 'speed', 1, 'declining', ''),
			('e2e_multi_s1', 'fun', 3, 'improving', ''),
			('e2e_multi_s1', 'health', 2, 'stable', ''),
			('e2e_multi_s1', 'learning', 3, 'improving', ''),
			('e2e_multi_s1', 'support', 2, 'stable', ''),
			('e2e_multi_s1', 'pawns', 3, 'improving', ''),
			('e2e_multi_s1', 'release', 1, 'declining', ''),
			('e2e_multi_s1', 'process', 2, 'stable', ''),
			('e2e_multi_s1', 'teamwork', 3, 'improving', '')
			ON CONFLICT DO NOTHING
		`)
		Expect(err).NotTo(HaveOccurred())

		// Seed responses for team B session
		_, err = db.Exec(`
			INSERT INTO health_check_responses (session_id, dimension_id, score, trend, comment) VALUES
			('e2e_multi_s2', 'mission', 2, 'stable', ''),
			('e2e_multi_s2', 'value', 3, 'improving', ''),
			('e2e_multi_s2', 'speed', 2, 'stable', ''),
			('e2e_multi_s2', 'fun', 2, 'declining', ''),
			('e2e_multi_s2', 'health', 3, 'improving', ''),
			('e2e_multi_s2', 'learning', 2, 'stable', ''),
			('e2e_multi_s2', 'support', 3, 'improving', ''),
			('e2e_multi_s2', 'pawns', 2, 'stable', ''),
			('e2e_multi_s2', 'release', 2, 'stable', ''),
			('e2e_multi_s2', 'process', 3, 'improving', ''),
			('e2e_multi_s2', 'teamwork', 2, 'stable', '')
			ON CONFLICT DO NOTHING
		`)
		Expect(err).NotTo(HaveOccurred())

		var err2 error
		ctx, err2 = browser.NewContext()
		Expect(err2).NotTo(HaveOccurred())
		page, err2 = ctx.NewPage()
		Expect(err2).NotTo(HaveOccurred())
	})

	AfterEach(func() {
		_, _ = db.Exec(`DELETE FROM health_check_responses WHERE session_id IN ('e2e_multi_s1', 'e2e_multi_s2')`)
		_, _ = db.Exec(`DELETE FROM health_check_sessions WHERE team_id IN ($1, $2)`, teamAID, teamBID)
		_, _ = db.Exec(`DELETE FROM team_members WHERE team_id IN ($1, $2)`, teamAID, teamBID)
		_, _ = db.Exec(`DELETE FROM team_supervisors WHERE team_id IN ($1, $2)`, teamAID, teamBID)
		_, _ = db.Exec(`DELETE FROM teams WHERE id IN ($1, $2)`, teamAID, teamBID)
		_, _ = db.Exec(`DELETE FROM users WHERE id = $1`, userID)
		if page != nil {
			page.Close()
		}
		if ctx != nil {
			ctx.Close()
		}
	})

	login := func() {
		_, err := page.Goto(frontendURL + "/login")
		Expect(err).NotTo(HaveOccurred())

		err = page.Locator("input[name='username']").WaitFor(playwright.LocatorWaitForOptions{
			State:   playwright.WaitForSelectorStateVisible,
			Timeout: playwright.Float(10000),
		})
		Expect(err).NotTo(HaveOccurred())

		err = page.Locator("input[name='username']").Fill(userID)
		Expect(err).NotTo(HaveOccurred())
		err = page.Locator("input[name='password']").Fill("demo")
		Expect(err).NotTo(HaveOccurred())
		err = page.Locator("button[type='submit']").Click()
		Expect(err).NotTo(HaveOccurred())
	}

	// A lead of several teams no longer switches teams inside one session. Sign-in
	// shows a chooser, and each choice opens a session scoped to that one team.
	Describe("Team context chooser", func() {
		It("should offer one Team Lead context per team and scope the dashboard to the chosen team", func() {
			login()

			By("Verifying the chooser offers both teams")
			for _, teamID := range []string{teamAID, teamBID} {
				radio := page.Locator("input[name='context'][value='team:" + teamID + "']")
				Eventually(func() bool {
					visible, _ := radio.IsVisible()
					return visible
				}, 10*time.Second, 500*time.Millisecond).Should(BeTrue(), "chooser should list "+teamID)
			}

			By("Choosing the second team")
			Expect(page.Locator("input[name='context'][value='team:" + teamBID + "']").Check()).To(Succeed())
			Expect(page.Locator("button[type='submit']:has-text('Continue')").Click()).To(Succeed())

			By("Landing on the Team Lead dashboard")
			Eventually(func() string {
				return page.URL()
			}, 10*time.Second, 500*time.Millisecond).Should(ContainSubstring("/dashboard"))

			By("Verifying the session is scoped to one team, so there is no in-page team selector")
			Eventually(func() bool {
				loading := page.Locator("text=Loading...")
				visible, _ := loading.IsVisible()
				return visible
			}, 10*time.Second, 500*time.Millisecond).Should(BeFalse())
			count, err := page.Locator("[data-testid='team-selector']").Count()
			Expect(err).NotTo(HaveOccurred())
			Expect(count).To(Equal(0))
		})

		It("should open the survey for the chosen team without an in-page team selector", func() {
			login()
			chooseTeamContext(page, teamAID)

			By("Waiting for redirect")
			Eventually(func() string {
				return page.URL()
			}, 10*time.Second, 500*time.Millisecond).Should(ContainSubstring("/dashboard"))

			By("Navigating to survey")
			_, err := page.Goto(frontendURL + "/survey")
			Expect(err).NotTo(HaveOccurred())

			By("Waiting for survey to load")
			err = page.Locator("text=Mission").WaitFor(playwright.LocatorWaitForOptions{
				State:   playwright.WaitForSelectorStateVisible,
				Timeout: playwright.Float(10000),
			})
			Expect(err).NotTo(HaveOccurred())

			By("Verifying the session is scoped to one team, so there is no team selector")
			count, err := page.Locator("[data-testid='team-selector']").Count()
			Expect(err).NotTo(HaveOccurred())
			Expect(count).To(Equal(0))
		})
	})
})
