package middleware

import (
	"context"
	"errors"
	"net/http"
	"net/http/httptest"
	"testing"

	"github.com/gin-gonic/gin"
)

type activeCtx struct{ typ, team, role string }

func runTeamLead(t *testing.T, userID, level, teamID string, checker TeamLeadChecker) int {
	t.Helper()
	return runTeamLeadCtx(t, userID, level, teamID, checker, activeCtx{})
}

func runTeamLeadCtx(t *testing.T, userID, level, teamID string, checker TeamLeadChecker, a activeCtx) int {
	t.Helper()
	gin.SetMode(gin.TestMode)
	r := gin.New()
	r.Use(func(c *gin.Context) {
		if userID != "" {
			c.Set("userID", userID)
		}
		if level != "" {
			c.Set("hierarchyLevel", level)
		}
		c.Set("activeType", a.typ)
		c.Set("activeTeamID", a.team)
		c.Set("activeRole", a.role)
	})
	r.GET("/teams/:teamId/x", TeamLeadMiddleware("teamId", checker), func(c *gin.Context) {
		c.Status(http.StatusOK)
	})
	w := httptest.NewRecorder()
	r.ServeHTTP(w, httptest.NewRequest(http.MethodGet, "/teams/"+teamID+"/x", nil))
	return w.Code
}

// leadOf reports lead only for the given user and only on the listed teams, so a
// test fails if the middleware asks about anyone but the authenticated user.
func leadOf(leader string, led ...string) TeamLeadChecker {
	return func(_ context.Context, teamID, userID string) (bool, error) {
		if userID != leader {
			return false, nil
		}
		for _, id := range led {
			if id == teamID {
				return true, nil
			}
		}
		return false, nil
	}
}

func TestTeamLeadMiddleware(t *testing.T) {
	failing := func(context.Context, string, string) (bool, error) { return false, errors.New("db down") }
	neverCalled := func(context.Context, string, string) (bool, error) {
		t.Fatal("checker must not run for org-wide levels")
		return false, nil
	}

	cases := []struct {
		name    string
		userID  string
		level   string
		team    string
		checker TeamLeadChecker
		want    int
	}{
		{"level-4 leading team A opens A", "u1", "level-4", "podA", leadOf("u1", "podA"), http.StatusOK},
		{"level-4 leading A is denied B", "u1", "level-4", "podB", leadOf("u1", "podA"), http.StatusForbidden},
		{"level-5 member is denied", "u2", "level-5", "podA", leadOf("u2"), http.StatusForbidden},
		{"another user leading A does not open A for u2", "u2", "level-5", "podA", leadOf("u1", "podA"), http.StatusForbidden},
		{"level-5 cannot escalate by leading flag elsewhere", "u2", "level-5", "podB", leadOf("u1", "podA"), http.StatusForbidden},
		{"lookup error fails closed", "u1", "level-4", "podA", failing, http.StatusInternalServerError},
		{"missing user is denied", "", "level-4", "podA", leadOf("u1", "podA"), http.StatusForbidden},
		{"missing level is denied", "u1", "", "podA", leadOf("u1", "podA"), http.StatusForbidden},
		{"manager bypasses", "m1", "level-3", "podB", neverCalled, http.StatusOK},
		{"director bypasses", "d1", "level-2", "podB", neverCalled, http.StatusOK},
		{"admin bypasses", "a1", "level-admin", "podB", neverCalled, http.StatusOK},
	}
	for _, tc := range cases {
		t.Run(tc.name, func(t *testing.T) {
			if got := runTeamLead(t, tc.userID, tc.level, tc.team, tc.checker); got != tc.want {
				t.Errorf("status = %d, want %d", got, tc.want)
			}
		})
	}
}

func TestTeamLeadMiddleware_ActiveContext(t *testing.T) {
	// The DB says u1 leads both pods; the active context is what narrows access.
	leadsBoth := leadOf("u1", "podA", "podB")

	cases := []struct {
		name string
		team string
		a    activeCtx
		want int
	}{
		{"lead context opens its own team", "podA", activeCtx{"team", "podA", "lead"}, http.StatusOK},
		{"lead context for A is denied B", "podB", activeCtx{"team", "podA", "lead"}, http.StatusForbidden},
		{"member context is denied even for its own team", "podA", activeCtx{"team", "podA", "member"}, http.StatusForbidden},
		{"forged lead role on wrong team is denied", "podB", activeCtx{"team", "podA", "lead"}, http.StatusForbidden},
		{"no context falls back to the DB check", "podA", activeCtx{}, http.StatusOK},
	}
	for _, tc := range cases {
		t.Run(tc.name, func(t *testing.T) {
			if got := runTeamLeadCtx(t, "u1", "level-4", tc.team, leadsBoth, tc.a); got != tc.want {
				t.Errorf("status = %d, want %d", got, tc.want)
			}
		})
	}

	// A token claiming lead is still refused when the DB no longer agrees.
	if got := runTeamLeadCtx(t, "u1", "level-4", "podA", leadOf("u1"), activeCtx{"team", "podA", "lead"}); got != http.StatusForbidden {
		t.Errorf("revoked lead: status = %d, want %d", got, http.StatusForbidden)
	}
}
