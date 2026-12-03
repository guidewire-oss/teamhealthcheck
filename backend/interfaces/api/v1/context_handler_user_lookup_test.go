package v1_test

import (
	"context"
	"errors"
	"fmt"
	"net/http"
	"net/http/httptest"
	"strings"
	"testing"

	"github.com/agopalakrishnan/teams360/backend/application/services"
	"github.com/agopalakrishnan/teams360/backend/domain/user"
	v1 "github.com/agopalakrishnan/teams360/backend/interfaces/api/v1"
	"github.com/gin-gonic/gin"
)

// lookupUserRepo answers FindByID only. Any other call panics via the nil
// embedded interface, which fails the test.
type lookupUserRepo struct {
	user.Repository
	found *user.User
	err   error
}

func (r lookupUserRepo) FindByID(context.Context, string) (*user.User, error) {
	return r.found, r.err
}

type emptyRoleStore struct{}

func (emptyRoleStore) ListTeamRoles(context.Context, string) ([]services.TeamRoleRow, error) {
	return nil, nil
}
func (emptyRoleStore) TeamRole(context.Context, string, string) (string, error) { return "", nil }

// A failed user lookup is not a missing user. Only a confirmed miss, or a
// deactivated user, is a 401; a database error must be a 500 so the client
// does not read an outage as a dead session.
func TestContextHandlerUserLookup(t *testing.T) {
	gin.SetMode(gin.TestMode)
	cases := []struct {
		name string
		repo lookupUserRepo
		want int
	}{
		{"database error", lookupUserRepo{err: errors.New("db down")}, http.StatusInternalServerError},
		{"confirmed missing user", lookupUserRepo{err: user.ErrNotFound}, http.StatusUnauthorized},
		{"missing user wrapped by the repository", lookupUserRepo{err: fmt.Errorf("lookup: %w", user.ErrNotFound)}, http.StatusUnauthorized},
		{"deactivated user", lookupUserRepo{found: &user.User{ID: "u1", IsActive: false}}, http.StatusUnauthorized},
	}
	requests := []struct{ name, method, path, body string }{
		{"list contexts", http.MethodGet, "/contexts", ""},
		{"select context", http.MethodPost, "/context", `{"type":"org"}`},
	}
	for _, tc := range cases {
		for _, rq := range requests {
			t.Run(tc.name+"/"+rq.name, func(t *testing.T) {
				h := v1.NewContextHandler(tc.repo, nil, nil, services.NewTeamContextService(emptyRoleStore{}))
				r := gin.New()
				r.Use(func(c *gin.Context) { c.Set("userID", "u1") })
				r.GET("/contexts", h.ListContexts)
				r.POST("/context", h.SelectContext)

				req := httptest.NewRequest(rq.method, rq.path, strings.NewReader(rq.body))
				req.Header.Set("Content-Type", "application/json")
				w := httptest.NewRecorder()
				r.ServeHTTP(w, req)

				if w.Code != tc.want {
					t.Errorf("status = %d, want %d (body %s)", w.Code, tc.want, w.Body.String())
				}
			})
		}
	}
}
