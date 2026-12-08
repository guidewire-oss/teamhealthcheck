package v1

import (
	"github.com/agopalakrishnan/teams360/backend/application/services"
	"github.com/agopalakrishnan/teams360/backend/domain/organization"
	"github.com/agopalakrishnan/teams360/backend/domain/user"
	"github.com/agopalakrishnan/teams360/backend/interfaces/middleware"
	"github.com/gin-gonic/gin"
)

// SetupAuthRoutes configures authentication routes with repository dependency injection
func SetupAuthRoutes(router *gin.Engine, userRepo user.Repository, orgRepo organization.Repository, jwtService *services.JWTService, opts ...AuthOption) {
	var cfg authRoutesConfig
	for _, opt := range opts {
		opt(&cfg)
	}
	authHandler := NewAuthHandler(userRepo, orgRepo, jwtService)
	authHandler.contexts = cfg.contexts

	// Authentication routes (public - no JWT required)
	auth := router.Group("/api/v1/auth")
	{
		auth.POST("/login", authHandler.Login)
		auth.POST("/refresh", authHandler.Refresh)
		auth.POST("/logout", authHandler.Logout)
	}

	// Context selection requires a signed-in user. It is registered only when a
	// context service is supplied.
	if cfg.contexts != nil {
		contextHandler := NewContextHandler(userRepo, orgRepo, jwtService, cfg.contexts)
		protected := router.Group("/api/v1/auth")
		protected.Use(middleware.JWTAuthMiddleware(jwtService))
		{
			protected.GET("/contexts", contextHandler.ListContexts)
			protected.POST("/context", contextHandler.SelectContext)
		}
	}
}

type authRoutesConfig struct {
	contexts *services.TeamContextService
}

// AuthOption configures optional behaviour of SetupAuthRoutes.
type AuthOption func(*authRoutesConfig)

// WithTeamContexts enables the post-sign-in team/role context endpoints and
// makes token refresh keep the chosen context.
func WithTeamContexts(contexts *services.TeamContextService) AuthOption {
	return func(cfg *authRoutesConfig) { cfg.contexts = contexts }
}
