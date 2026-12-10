package middleware

import (
	"context"
	"net/http"

	"github.com/agopalakrishnan/teams360/backend/application/services"
	"github.com/agopalakrishnan/teams360/backend/interfaces/dto"
	"github.com/agopalakrishnan/teams360/backend/pkg/logger"
	"github.com/gin-gonic/gin"
)

// TeamLeadChecker reports whether userID currently leads teamID. It must read
// the database, not token claims, so a sync change takes effect immediately.
type TeamLeadChecker func(ctx context.Context, teamID, userID string) (bool, error)

// TeamLeadMiddleware allows the request only when the caller leads the team in
// the path parameter, or holds an organization-wide level. A global level-4
// claim alone never grants access: leading Pod A must not open Pod B.
// It fails closed when the lookup errors. Must run after JWTAuthMiddleware.
func TeamLeadMiddleware(paramName string, isLead TeamLeadChecker) gin.HandlerFunc {
	return func(c *gin.Context) {
		log := logger.Get()
		userID := c.GetString("userID")
		level := c.GetString("hierarchyLevel")
		teamID := c.Param(paramName)

		if userID == "" || level == "" || teamID == "" {
			dto.RespondError(c, http.StatusForbidden, "Access denied: unable to determine team role")
			c.Abort()
			return
		}

		// Org-wide levels may open any team without leading it (the same bypass as
		// TeamMembershipMiddleware). A team context runs as level-4/5, so a manager
		// who opened a team context does not take this branch.
		if services.IsOrgWideLevel(level) {
			c.Next()
			return
		}

		// A session opened in a team context may act as lead only in that team and
		// only if that context was a lead context. The DB check below still runs.
		if c.GetString("activeType") == services.ContextTypeTeam &&
			(c.GetString("activeRole") != services.TeamRoleLead || c.GetString("activeTeamID") != teamID) {
			log.Auth("authorization").
				UserID(userID).
				IP(c.ClientIP()).
				RequestID(c.GetString("request_id")).
				Endpoint(c.Request.URL.Path).
				Reason("team_context_mismatch").
				Details("Active team context does not grant lead access to the requested team").
				Failure()
			dto.RespondError(c, http.StatusForbidden, "Access denied: your active context does not grant lead access to this team")
			c.Abort()
			return
		}

		ok, err := isLead(c.Request.Context(), teamID, userID)
		if err != nil {
			log.Auth("authorization").
				UserID(userID).
				IP(c.ClientIP()).
				RequestID(c.GetString("request_id")).
				Endpoint(c.Request.URL.Path).
				Reason("team_lead_lookup_failed").
				Details(err.Error()).
				Failure()
			dto.RespondError(c, http.StatusInternalServerError, "Unable to verify team role")
			c.Abort()
			return
		}

		if !ok {
			log.Auth("authorization").
				UserID(userID).
				IP(c.ClientIP()).
				RequestID(c.GetString("request_id")).
				Endpoint(c.Request.URL.Path).
				Reason("team_lead_required").
				Details("User is not the lead of the requested team").
				Failure()
			dto.RespondError(c, http.StatusForbidden, "Access denied: team lead role required for this team")
			c.Abort()
			return
		}

		c.Next()
	}
}
