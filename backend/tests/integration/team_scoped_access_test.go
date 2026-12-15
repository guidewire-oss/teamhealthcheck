package integration_test

import (
	"bytes"
	"context"
	"database/sql"
	"encoding/json"
	"errors"
	"net/http"
	"net/http/httptest"
	"os"
	"time"

	"github.com/agopalakrishnan/teams360/backend/application/services"
	"github.com/agopalakrishnan/teams360/backend/infrastructure/persistence/postgres"
	v1 "github.com/agopalakrishnan/teams360/backend/interfaces/api/v1"
	"github.com/agopalakrishnan/teams360/backend/pkg/orgsnapshot"
	"github.com/agopalakrishnan/teams360/backend/tests/testhelpers"
	"github.com/gin-gonic/gin"
	. "github.com/onsi/ginkgo/v2"
	. "github.com/onsi/gomega"
	"golang.org/x/crypto/bcrypt"
)

// Team-scoped access: a person who is L1 in Pod A and a Developer in Pod B must
// lead only Pod A. Covers sync persistence and the API, including forged requests.
// failingRoleStore simulates the role lookup being unavailable.
type failingRoleStore struct{}

func (failingRoleStore) ListTeamRoles(context.Context, string) ([]services.TeamRoleRow, error) {
	return nil, errors.New("db down")
}

func (failingRoleStore) TeamRole(context.Context, string, string) (string, error) {
	return "", errors.New("db down")
}

var _ = Describe("Integration: team-scoped roles and contexts", func() {
	var (
		db         *sql.DB
		cleanup    func()
		router     *gin.Engine
		jwtService *services.JWTService
	)

	BeforeEach(func() {
		os.Setenv("JWT_SECRET", "test-secret-key-for-integration-tests")
		os.Setenv(services.EnvMaxDeletePercent, "100")
		db, cleanup = testhelpers.SetupTestDatabase()

		gin.SetMode(gin.TestMode)
		router = gin.New()
		jwtService = services.NewJWTService()
		userRepo := postgres.NewUserRepository(db)
		orgRepo := postgres.NewOrganizationRepository(db)
		v1.SetupAuthRoutes(router, userRepo, orgRepo, jwtService,
			v1.WithTeamContexts(services.NewTeamContextService(postgres.NewTeamContextRepository(db))))
		v1.SetupTeamDashboardRoutes(router, db, jwtService)
	})

	AfterEach(func() {
		cleanup()
		os.Unsetenv("JWT_SECRET")
		os.Unsetenv(services.EnvMaxDeletePercent)
	})

	str := func(s string) *string { return &s }

	roleOf := func(teamID, userID string) string {
		var role string
		Expect(db.QueryRow(`SELECT team_role FROM team_members WHERE team_id = $1 AND user_id = $2`, teamID, userID).Scan(&role)).To(Succeed())
		return role
	}

	syncMemberships := func(version string, memberships []orgsnapshot.Membership) {
		users := []orgsnapshot.User{
			{ID: "ts-dual", Username: "ts-dual", DisplayName: "Dual", Email: "ts-dual@test.com", HierarchyLevelID: "level-5"},
			{ID: "ts-dev", Username: "ts-dev", DisplayName: "Dev", Email: "ts-dev@test.com", HierarchyLevelID: "level-5"},
		}
		teams := []orgsnapshot.Team{{ID: "ts-a", Name: "Pod A"}, {ID: "ts-b", Name: "Pod B"}}
		snap := &orgsnapshot.Snapshot{
			ContractVersion: version, SnapshotType: orgsnapshot.TypePartial,
			GeneratedAt: time.Now().UTC(), Users: users, Teams: teams, Memberships: memberships,
		}
		service := services.NewOrganizationSyncService(
			postgres.NewOrganizationProviderRepository(db), podLeadFetcher{snapshot: snap},
			postgres.NewUserRepository(db), postgres.NewTeamRepository(db))
		_, err := service.Sync(context.Background())
		Expect(err).NotTo(HaveOccurred())
	}

	syncOrgWide := func(version, level string, memberships []orgsnapshot.Membership) {
		snap := &orgsnapshot.Snapshot{
			ContractVersion: version, SnapshotType: orgsnapshot.TypePartial,
			GeneratedAt: time.Now().UTC(),
			Users:       []orgsnapshot.User{{ID: "ts-org", Username: "ts-org", DisplayName: "Org", Email: "ts-org@test.com", HierarchyLevelID: level}},
			Teams:       []orgsnapshot.Team{{ID: "ts-a", Name: "Pod A"}, {ID: "ts-b", Name: "Pod B"}},
			Memberships: memberships,
		}
		service := services.NewOrganizationSyncService(
			postgres.NewOrganizationProviderRepository(db), podLeadFetcher{snapshot: snap},
			postgres.NewUserRepository(db), postgres.NewTeamRepository(db))
		_, err := service.Sync(context.Background())
		Expect(err).NotTo(HaveOccurred())
	}

	Describe("sync persistence", func() {
		It("stores the role per team, not per person", func() {
			syncMemberships(orgsnapshot.ContractVersionV12, []orgsnapshot.Membership{
				{UserID: "ts-dual", TeamID: "ts-a", Role: str("L1")},
				{UserID: "ts-dual", TeamID: "ts-b", Role: str("Developer")},
				{UserID: "ts-dev", TeamID: "ts-a", Role: str("Developer")},
			})
			Expect(roleOf("ts-a", "ts-dual")).To(Equal("lead"))
			Expect(roleOf("ts-b", "ts-dual")).To(Equal("member"))
			Expect(roleOf("ts-a", "ts-dev")).To(Equal("member"))
		})

		It("stores a pod's L2 as manager, apart from Developer", func() {
			syncMemberships(orgsnapshot.ContractVersionV12, []orgsnapshot.Membership{
				{UserID: "ts-dual", TeamID: "ts-a", Role: str("L2")},
				{UserID: "ts-dual", TeamID: "ts-b", Role: str("Developer")},
			})
			Expect(roleOf("ts-a", "ts-dual")).To(Equal("manager"))
			Expect(roleOf("ts-b", "ts-dual")).To(Equal("member"))
		})

		It("treats a membership without a role as a plain member", func() {
			syncMemberships(orgsnapshot.ContractVersion, []orgsnapshot.Membership{{UserID: "ts-dual", TeamID: "ts-a"}})
			Expect(roleOf("ts-a", "ts-dual")).To(Equal("member"))
		})

		It("stores an org-wide user's pods as manager unless the snapshot names them a Developer there", func() {
			memberships := []orgsnapshot.Membership{
				{UserID: "ts-org", TeamID: "ts-a"},
				{UserID: "ts-org", TeamID: "ts-b", Role: str("Developer")},
			}
			syncOrgWide(orgsnapshot.ContractVersionV12, "level-1", memberships)
			Expect(roleOf("ts-a", "ts-org")).To(Equal("manager"))
			Expect(roleOf("ts-b", "ts-org")).To(Equal("member"))

			syncOrgWide(orgsnapshot.ContractVersionV12, "level-1", memberships)
			Expect(roleOf("ts-a", "ts-org")).To(Equal("manager"))
			Expect(roleOf("ts-b", "ts-org")).To(Equal("member"))
		})

		It("gives an org-wide user no pod dashboard from a snapshot without per-pod roles", func() {
			syncOrgWide(orgsnapshot.ContractVersionV11, "level-3", []orgsnapshot.Membership{
				{UserID: "ts-org", TeamID: "ts-a"}, {UserID: "ts-org", TeamID: "ts-b"},
			})
			Expect(roleOf("ts-a", "ts-org")).To(Equal("manager"))
			Expect(roleOf("ts-b", "ts-org")).To(Equal("manager"))

			// What the user is actually offered: the organization context only.
			pair, err := jwtService.GenerateTokenPair(context.Background(), "ts-org", "ts-org", "ts-org@test.com", "level-3", nil)
			Expect(err).NotTo(HaveOccurred())
			request := func(method, path string, body []byte) *httptest.ResponseRecorder {
				req := httptest.NewRequest(method, path, bytes.NewReader(body))
				req.Header.Set("Content-Type", "application/json")
				req.Header.Set("Authorization", "Bearer "+pair.AccessToken)
				w := httptest.NewRecorder()
				router.ServeHTTP(w, req)
				return w
			}

			w := request("GET", "/api/v1/auth/contexts", nil)
			Expect(w.Code).To(Equal(http.StatusOK))
			var listed struct {
				Contexts []struct {
					Type   string `json:"type"`
					TeamID string `json:"teamId"`
				} `json:"contexts"`
			}
			Expect(json.Unmarshal(w.Body.Bytes(), &listed)).To(Succeed())
			Expect(listed.Contexts).To(HaveLen(1), "only the organization context should be offered")
			Expect(listed.Contexts[0].Type).To(Equal("org"))
			Expect(listed.Contexts[0].TeamID).To(BeEmpty())

			// And neither pod can be opened as a team dashboard.
			for _, teamID := range []string{"ts-a", "ts-b"} {
				body, err := json.Marshal(map[string]string{"type": "team", "teamId": teamID})
				Expect(err).NotTo(HaveOccurred())
				Expect(request("POST", "/api/v1/auth/context", body).Code).To(Equal(http.StatusForbidden), "pod "+teamID)
			}
		})

		// A sync changes only what it was sent. These two users are org-wide and
		// hold a plain member row in Pod A, but neither is part of the snapshot's
		// own memberships: one is protected, the other simply not mentioned.
		It("does not rewrite the pod rows of a protected admin or of org-wide users the snapshot does not list", func() {
			_, err := db.Exec(`INSERT INTO teams (id, name) VALUES ('ts-a', 'Pod A')`)
			Expect(err).NotTo(HaveOccurred())
			for _, u := range []struct{ id, level string }{{"ts-admin", "level-admin"}, {"ts-bystander", "level-3"}} {
				_, err = db.Exec(`INSERT INTO users (id, username, email, full_name, hierarchy_level_id, password_hash)
					VALUES ($1::varchar, $1::varchar, $1::varchar || '@test.com', $1::varchar, $2, '')`, u.id, u.level)
				Expect(err).NotTo(HaveOccurred())
				_, err = db.Exec(`INSERT INTO team_members (team_id, user_id, team_role) VALUES ('ts-a', $1, 'member')`, u.id)
				Expect(err).NotTo(HaveOccurred())
			}

			// The sync lists a different org-wide user, which is rewritten as before.
			syncOrgWide(orgsnapshot.ContractVersionV12, "level-1", []orgsnapshot.Membership{{UserID: "ts-org", TeamID: "ts-a"}})

			Expect(roleOf("ts-a", "ts-org")).To(Equal("manager"), "a listed org-wide user is still marked manager")
			Expect(roleOf("ts-a", "ts-admin")).To(Equal("member"), "a protected user must not be changed by a sync")
			Expect(roleOf("ts-a", "ts-bystander")).To(Equal("member"), "a user the snapshot does not list must not be changed")
		})

		It("downgrades a lead on the next sync and is stable on a repeat", func() {
			lead := []orgsnapshot.Membership{{UserID: "ts-dual", TeamID: "ts-a", Role: str("L1")}}
			syncMemberships(orgsnapshot.ContractVersionV12, lead)
			syncMemberships(orgsnapshot.ContractVersionV12, lead)
			Expect(roleOf("ts-a", "ts-dual")).To(Equal("lead"))

			syncMemberships(orgsnapshot.ContractVersionV12, []orgsnapshot.Membership{{UserID: "ts-dual", TeamID: "ts-a", Role: str("Developer")}})
			Expect(roleOf("ts-a", "ts-dual")).To(Equal("member"))
		})

		It("leaves a stored lead alone when a snapshot too old to carry roles lists the membership", func() {
			syncMemberships(orgsnapshot.ContractVersionV12, []orgsnapshot.Membership{{UserID: "ts-dual", TeamID: "ts-a", Role: str("L1")}})
			Expect(roleOf("ts-a", "ts-dual")).To(Equal("lead"))

			for _, version := range []string{orgsnapshot.ContractVersion, orgsnapshot.ContractVersionV11} {
				syncMemberships(version, []orgsnapshot.Membership{{UserID: "ts-dual", TeamID: "ts-a"}})
				Expect(roleOf("ts-a", "ts-dual")).To(Equal("lead"), "contract version "+version)
			}

			// A v1.2 snapshot that omits the role is still an explicit plain member.
			syncMemberships(orgsnapshot.ContractVersionV12, []orgsnapshot.Membership{{UserID: "ts-dual", TeamID: "ts-a"}})
			Expect(roleOf("ts-a", "ts-dual")).To(Equal("member"))
		})

		It("rejects a membership role on a v1.1 snapshot and writes nothing", func() {
			snap := &orgsnapshot.Snapshot{
				ContractVersion: orgsnapshot.ContractVersionV11, SnapshotType: orgsnapshot.TypePartial,
				GeneratedAt: time.Now().UTC(),
				Users:       []orgsnapshot.User{{ID: "ts-x", Username: "ts-x", DisplayName: "X", Email: "ts-x@test.com", HierarchyLevelID: "level-5"}},
				Teams:       []orgsnapshot.Team{{ID: "ts-a", Name: "Pod A"}},
				Memberships: []orgsnapshot.Membership{{UserID: "ts-x", TeamID: "ts-a", Role: str("L1")}},
			}
			Expect(snap.Validate()).NotTo(BeEmpty())

			service := services.NewOrganizationSyncService(
				postgres.NewOrganizationProviderRepository(db), podLeadFetcher{snapshot: snap},
				postgres.NewUserRepository(db), postgres.NewTeamRepository(db))
			_, err := service.Sync(context.Background())
			Expect(err).To(MatchError(services.ErrInvalidSnapshot))

			count := func(query string, args ...interface{}) int {
				var n int
				Expect(db.QueryRow(query, args...).Scan(&n)).To(Succeed())
				return n
			}
			Expect(count(`SELECT COUNT(*) FROM users WHERE id = $1`, "ts-x")).To(BeZero())
			Expect(count(`SELECT COUNT(*) FROM teams WHERE id = $1`, "ts-a")).To(BeZero())
			Expect(count(`SELECT COUNT(*) FROM team_members WHERE team_id = $1 AND user_id = $2`, "ts-a", "ts-x")).To(BeZero())
		})
	})

	Describe("API", func() {
		const password = "ctxpass"

		call := func(method, path, token string, body any) *httptest.ResponseRecorder {
			var buf bytes.Buffer
			if body != nil {
				Expect(json.NewEncoder(&buf).Encode(body)).To(Succeed())
			}
			req := httptest.NewRequest(method, path, &buf)
			req.Header.Set("Content-Type", "application/json")
			if token != "" {
				req.Header.Set("Authorization", "Bearer "+token)
			}
			w := httptest.NewRecorder()
			router.ServeHTTP(w, req)
			return w
		}
		data := func(w *httptest.ResponseRecorder) map[string]any {
			var env struct {
				Data map[string]any `json:"data"`
			}
			Expect(json.Unmarshal(w.Body.Bytes(), &env)).To(Succeed())
			if env.Data == nil {
				var flat map[string]any
				Expect(json.Unmarshal(w.Body.Bytes(), &flat)).To(Succeed())
				return flat
			}
			return env.Data
		}

		var loginToken string

		BeforeEach(func() {
			hash, err := bcrypt.GenerateFromPassword([]byte(password), bcrypt.MinCost)
			Expect(err).NotTo(HaveOccurred())
			_, err = db.Exec(`INSERT INTO users (id, username, email, full_name, hierarchy_level_id, password_hash)
				VALUES ('ctx-u', 'ctx-u', 'ctx-u@test.com', 'Ctx User', 'level-4', $1)`, string(hash))
			Expect(err).NotTo(HaveOccurred())
			_, err = db.Exec(`INSERT INTO teams (id, name, team_lead_id) VALUES ('ctx-a', 'Pod A', 'ctx-u'), ('ctx-b', 'Pod B', NULL), ('ctx-c', 'Pod C', NULL)`)
			Expect(err).NotTo(HaveOccurred())
			_, err = db.Exec(`INSERT INTO team_members (team_id, user_id, team_role) VALUES ('ctx-a', 'ctx-u', 'lead'), ('ctx-b', 'ctx-u', 'member')`)
			Expect(err).NotTo(HaveOccurred())

			w := call("POST", "/api/v1/auth/login", "", map[string]string{"username": "ctx-u", "password": password})
			Expect(w.Code).To(Equal(http.StatusOK))
			loginToken = data(w)["accessToken"].(string)
		})

		selectTeam := func(teamID string) *httptest.ResponseRecorder {
			return call("POST", "/api/v1/auth/context", loginToken, map[string]string{"type": "team", "teamId": teamID})
		}
		tokenFor := func(teamID string) string {
			w := selectTeam(teamID)
			Expect(w.Code).To(Equal(http.StatusOK))
			return data(w)["accessToken"].(string)
		}
		individual := func(token, teamID string) int {
			return call("GET", "/api/v1/teams/"+teamID+"/dashboard/individual-responses", token, nil).Code
		}

		It("offers Pod A as lead and Pod B as user", func() {
			w := call("GET", "/api/v1/auth/contexts", loginToken, nil)
			Expect(w.Code).To(Equal(http.StatusOK))
			contexts := data(w)["contexts"].([]any)
			Expect(contexts).To(HaveLen(2))
			a, b := contexts[0].(map[string]any), contexts[1].(map[string]any)
			Expect(a["teamId"]).To(Equal("ctx-a"))
			Expect(a["role"]).To(Equal("lead"))
			Expect(b["teamId"]).To(Equal("ctx-b"))
			Expect(b["role"]).To(Equal("member"))
		})

		It("refuses a team the user does not belong to", func() {
			Expect(selectTeam("ctx-c").Code).To(Equal(http.StatusForbidden))
			Expect(selectTeam("does-not-exist").Code).To(Equal(http.StatusForbidden))
		})

		It("rejects a client-supplied role that does not match the stored role", func() {
			w := call("POST", "/api/v1/auth/context", loginToken, map[string]string{"type": "team", "teamId": "ctx-b", "role": "lead"})
			Expect(w.Code).To(Equal(http.StatusForbidden))
			w = call("POST", "/api/v1/auth/context", loginToken, map[string]string{"type": "team", "teamId": "ctx-a", "role": "member"})
			Expect(w.Code).To(Equal(http.StatusForbidden))
		})

		It("accepts a client-supplied role that matches the stored role", func() {
			w := call("POST", "/api/v1/auth/context", loginToken, map[string]string{"type": "team", "teamId": "ctx-b", "role": "member"})
			Expect(w.Code).To(Equal(http.StatusOK))
			Expect(data(w)["context"].(map[string]any)["role"]).To(Equal("member"))
		})

		It("lets the Pod A lead context read lead-only data for A only", func() {
			token := tokenFor("ctx-a")
			Expect(individual(token, "ctx-a")).To(Equal(http.StatusOK))
			Expect(individual(token, "ctx-b")).To(Equal(http.StatusForbidden))
			Expect(individual(token, "ctx-c")).To(Equal(http.StatusForbidden))
		})

		It("denies lead-only data in the Pod B member context, even though the user leads A", func() {
			token := tokenFor("ctx-b")
			Expect(individual(token, "ctx-b")).To(Equal(http.StatusForbidden))
			Expect(individual(token, "ctx-a")).To(Equal(http.StatusForbidden))
		})

		It("denies the unselected session lead data for a team where the user is only a member", func() {
			Expect(individual(loginToken, "ctx-b")).To(Equal(http.StatusForbidden))
		})

		It("keeps the context across a token refresh", func() {
			w := selectTeam("ctx-b")
			refresh := data(w)["refreshToken"].(string)
			r := call("POST", "/api/v1/auth/refresh", "", map[string]string{"refreshToken": refresh})
			Expect(r.Code).To(Equal(http.StatusOK))
			Expect(individual(data(r)["accessToken"].(string), "ctx-a")).To(Equal(http.StatusForbidden))
		})

		It("ends a context on refresh once the membership is removed", func() {
			refresh := data(selectTeam("ctx-a"))["refreshToken"].(string)
			_, err := db.Exec(`UPDATE team_members SET is_active = false WHERE team_id = 'ctx-a' AND user_id = 'ctx-u'`)
			Expect(err).NotTo(HaveOccurred())
			Expect(call("POST", "/api/v1/auth/refresh", "", map[string]string{"refreshToken": refresh}).Code).To(Equal(http.StatusUnauthorized))
		})

		It("keeps the session when the role lookup fails during refresh, instead of treating it as revoked", func() {
			refresh := data(selectTeam("ctx-a"))["refreshToken"].(string)

			broken := gin.New()
			v1.SetupAuthRoutes(broken, postgres.NewUserRepository(db), postgres.NewOrganizationRepository(db), jwtService,
				v1.WithTeamContexts(services.NewTeamContextService(failingRoleStore{})))
			body, err := json.Marshal(map[string]string{"refreshToken": refresh})
			Expect(err).NotTo(HaveOccurred())
			req := httptest.NewRequest("POST", "/api/v1/auth/refresh", bytes.NewReader(body))
			req.Header.Set("Content-Type", "application/json")
			w := httptest.NewRecorder()
			broken.ServeHTTP(w, req)

			// 401 would make the client clear the session as if access was revoked.
			Expect(w.Code).To(Equal(http.StatusInternalServerError))

			// The same refresh token still works once the lookup recovers.
			Expect(call("POST", "/api/v1/auth/refresh", "", map[string]string{"refreshToken": refresh}).Code).To(Equal(http.StatusOK))
		})

		It("revokes lead access immediately when a sync downgrades the role", func() {
			token := tokenFor("ctx-a")
			Expect(individual(token, "ctx-a")).To(Equal(http.StatusOK))

			_, err := db.Exec(`UPDATE team_members SET team_role = 'member' WHERE team_id = 'ctx-a' AND user_id = 'ctx-u'`)
			Expect(err).NotTo(HaveOccurred())
			_, err = db.Exec(`UPDATE teams SET team_lead_id = NULL WHERE id = 'ctx-a'`)
			Expect(err).NotTo(HaveOccurred())
			Expect(individual(token, "ctx-a")).To(Equal(http.StatusForbidden))
		})

		It("requires authentication", func() {
			Expect(call("GET", "/api/v1/auth/contexts", "", nil).Code).To(Equal(http.StatusUnauthorized))
			Expect(call("POST", "/api/v1/auth/context", "", map[string]string{"type": "team", "teamId": "ctx-a"}).Code).To(Equal(http.StatusUnauthorized))
		})
	})
})
