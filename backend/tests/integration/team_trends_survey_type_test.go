package integration_test

import (
	"context"
	"encoding/json"
	"net/http"
	"net/http/httptest"
	"os"

	"github.com/agopalakrishnan/teams360/backend/application/services"
	v1 "github.com/agopalakrishnan/teams360/backend/interfaces/api/v1"
	"github.com/agopalakrishnan/teams360/backend/tests/testhelpers"
	"github.com/gin-gonic/gin"
	. "github.com/onsi/ginkgo/v2"
	. "github.com/onsi/gomega"
)

// Explicit surveyType=individual must not follow the historical mixed series.
// Empty surveyType stays mixed. Completed drafts and other teams stay out.
var _ = Describe("Integration: team trend survey type", func() {
	var (
		router *gin.Engine
		token  string
	)

	BeforeEach(func() {
		os.Setenv("JWT_SECRET", "test-secret-key-for-integration-tests")
		db, cleanup := testhelpers.SetupTestDatabase()
		DeferCleanup(func() {
			cleanup()
			os.Unsetenv("JWT_SECRET")
		})

		_, err := db.Exec(`
			INSERT INTO users (id, username, email, full_name, hierarchy_level_id, password_hash)
			VALUES
				('trend-user', 'trend-user', 'trend-user@test.com', 'Trend User', 'level-4', 'x'),
				('trend-b-user', 'trend-b-user', 'trend-b-user@test.com', 'Trend B User', 'level-5', 'x')
		`)
		Expect(err).NotTo(HaveOccurred())
		_, err = db.Exec(`
			INSERT INTO teams (id, name, team_lead_id)
			VALUES ('trend-a', 'Trend A', 'trend-user'), ('trend-b', 'Trend B', NULL)
		`)
		Expect(err).NotTo(HaveOccurred())
		_, err = db.Exec(`
			INSERT INTO team_members (team_id, user_id, team_role)
			VALUES ('trend-a', 'trend-user', 'lead')
		`)
		Expect(err).NotTo(HaveOccurred())
		_, err = db.Exec(`
			INSERT INTO health_check_sessions (id, team_id, user_id, date, assessment_period, completed, survey_type)
			VALUES
				('trend-a-ind', 'trend-a', 'trend-user', '2026-03-01', '2026 H1', true, 'individual'),
				('trend-a-pw', 'trend-a', 'trend-user', '2026-03-02', '2026 H1', true, 'post_workshop'),
				('trend-a-pw-only', 'trend-a', 'trend-user', '2025-10-01', '2025 H2', true, 'post_workshop'),
				('trend-a-draft', 'trend-a', 'trend-user', '2026-03-03', '2026 H1', false, 'individual'),
				('trend-b-ind', 'trend-b', 'trend-b-user', '2026-03-04', '2026 H1', true, 'individual')
		`)
		Expect(err).NotTo(HaveOccurred())
		_, err = db.Exec(`
			INSERT INTO health_check_responses (session_id, dimension_id, score, trend)
			VALUES
				('trend-a-ind', 'mission', 1, 'stable'),
				('trend-a-pw', 'mission', 3, 'stable'),
				('trend-a-pw-only', 'mission', 2, 'stable'),
				('trend-a-draft', 'mission', 1, 'stable'),
				('trend-b-ind', 'mission', 3, 'stable')
		`)
		Expect(err).NotTo(HaveOccurred())

		gin.SetMode(gin.TestMode)
		router = gin.New()
		jwtService := services.NewJWTService()
		v1.SetupTeamDashboardRoutes(router, db, jwtService)
		pair, err := jwtService.GenerateTokenPair(context.Background(), "trend-user", "trend-user", "trend-user@test.com", "level-4", []string{"trend-a"})
		Expect(err).NotTo(HaveOccurred())
		token = pair.AccessToken
	})

	get := func(path string) *httptest.ResponseRecorder {
		req := httptest.NewRequest(http.MethodGet, path, nil)
		req.Header.Set("Authorization", "Bearer "+token)
		w := httptest.NewRecorder()
		router.ServeHTTP(w, req)
		return w
	}

	missionScores := func(w *httptest.ResponseRecorder) (periods []string, scores []float64) {
		var body struct {
			Periods    []string `json:"periods"`
			Dimensions []struct {
				DimensionID string    `json:"dimensionId"`
				Scores      []float64 `json:"scores"`
			} `json:"dimensions"`
		}
		Expect(json.Unmarshal(w.Body.Bytes(), &body)).To(Succeed())
		Expect(body.Dimensions).To(HaveLen(11))
		for _, dimension := range body.Dimensions {
			if dimension.DimensionID == "mission" {
				return body.Periods, dimension.Scores
			}
		}
		Fail("mission dimension missing")
		return nil, nil
	}

	It("returns individual, post-workshop, and mixed team trends without drafts or another team", func() {
		individual := get("/api/v1/teams/trend-a/dashboard/trends?surveyType=individual")
		Expect(individual.Code).To(Equal(http.StatusOK))
		periods, scores := missionScores(individual)
		Expect(periods).To(Equal([]string{"2026 H1"}))
		Expect(scores).To(Equal([]float64{1}))

		workshop := get("/api/v1/teams/trend-a/dashboard/trends?surveyType=post_workshop")
		Expect(workshop.Code).To(Equal(http.StatusOK))
		periods, scores = missionScores(workshop)
		Expect(periods).To(Equal([]string{"2025 H2", "2026 H1"}))
		Expect(scores).To(Equal([]float64{2, 3}))

		mixed := get("/api/v1/teams/trend-a/dashboard/trends")
		Expect(mixed.Code).To(Equal(http.StatusOK))
		periods, scores = missionScores(mixed)
		Expect(periods).To(Equal([]string{"2025 H2", "2026 H1"}))
		Expect(scores[0]).To(BeNumerically("==", 2))
		Expect(scores[1]).To(BeNumerically("==", 2))

		Expect(get("/api/v1/teams/trend-b/dashboard/trends?surveyType=individual").Code).To(Equal(http.StatusForbidden))

		responses := get("/api/v1/teams/trend-a/dashboard/individual-responses")
		Expect(responses.Code).To(Equal(http.StatusOK))
		body := responses.Body.String()
		Expect(body).To(ContainSubstring(`"surveyType":"individual"`))
		Expect(body).To(ContainSubstring(`"surveyType":"post_workshop"`))
		Expect(body).NotTo(ContainSubstring("trend-a-draft"))
		Expect(body).NotTo(ContainSubstring("trend-b-ind"))
	})

	It("rejects an unsupported trends surveyType", func() {
		w := get("/api/v1/teams/trend-a/dashboard/trends?surveyType=quarterly")
		Expect(w.Code).To(Equal(http.StatusBadRequest))
		Expect(w.Body.String()).To(ContainSubstring("surveyType must be 'individual' or 'post_workshop'"))
	})
})
