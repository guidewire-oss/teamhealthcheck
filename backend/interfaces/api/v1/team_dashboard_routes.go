package v1

import (
	"context"
	"database/sql"

	"github.com/agopalakrishnan/teams360/backend/application/services"
	"github.com/agopalakrishnan/teams360/backend/infrastructure/persistence/postgres"
	"github.com/agopalakrishnan/teams360/backend/interfaces/middleware"
	"github.com/gin-gonic/gin"
)

// SetupTeamDashboardRoutes registers team lead dashboard routes
// All routes require JWT authentication and team membership
func SetupTeamDashboardRoutes(router *gin.Engine, db *sql.DB, jwtService *services.JWTService) {
	roles := postgres.NewTeamContextRepository(db)
	isLead := middleware.TeamLeadChecker(func(ctx context.Context, teamID, userID string) (bool, error) {
		role, err := roles.TeamRole(ctx, teamID, userID)
		return role == services.TeamRoleLead, err
	})
	handler := NewTeamDashboardHandler(db)

	// Team Lead Dashboard routes - require authentication + team membership
	dashboard := router.Group("/api/v1/teams/:teamId/dashboard")
	dashboard.Use(middleware.JWTAuthMiddleware(jwtService))
	dashboard.Use(middleware.TeamMembershipMiddleware("teamId"))
	{
		dashboard.GET("/health-summary", handler.GetHealthSummary)
		dashboard.GET("/response-distribution", handler.GetResponseDistribution)
		// Named per-member responses are lead-only: membership alone is not enough.
		dashboard.GET("/individual-responses", middleware.TeamLeadMiddleware("teamId", isLead), handler.GetIndividualResponses)
		dashboard.GET("/trends", handler.GetTrends)
	}
}
