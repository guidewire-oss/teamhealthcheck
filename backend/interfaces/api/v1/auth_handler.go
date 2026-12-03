package v1

import (
	"context"
	"errors"
	"net/http"
	"time"

	"github.com/agopalakrishnan/teams360/backend/application/services"
	"github.com/agopalakrishnan/teams360/backend/domain/organization"
	"github.com/agopalakrishnan/teams360/backend/domain/user"
	"github.com/agopalakrishnan/teams360/backend/interfaces/dto"
	"github.com/agopalakrishnan/teams360/backend/pkg/logger"
	"github.com/agopalakrishnan/teams360/backend/pkg/telemetry"
	"github.com/gin-gonic/gin"
	"go.opentelemetry.io/otel/attribute"
	"golang.org/x/crypto/bcrypt"
)

// AuthHandler handles authentication-related HTTP requests
type AuthHandler struct {
	userRepo   user.Repository
	orgRepo    organization.Repository
	jwtService *services.JWTService
	// contexts is nil unless team contexts are enabled; a refresh token that
	// carries a context then fails closed instead of dropping it.
	contexts *services.TeamContextService
}

// canTakeSurveyAt reports whether the given hierarchy level may take surveys.
func canTakeSurveyAt(ctx context.Context, orgRepo organization.Repository, levelID string) bool {
	if levelID == "" {
		return false
	}
	level, err := orgRepo.FindHierarchyLevelByID(ctx, levelID)
	return err == nil && level.Permissions.CanTakeSurvey
}

// NewAuthHandler creates a new AuthHandler
func NewAuthHandler(userRepo user.Repository, orgRepo organization.Repository, jwtService *services.JWTService) *AuthHandler {
	return &AuthHandler{
		userRepo:   userRepo,
		orgRepo:    orgRepo,
		jwtService: jwtService,
	}
}

// Login handles user authentication
//
// @Summary Log in with username and password
// @Description Authenticates a local user by username and password and, on success, issues a JWT access/refresh token pair. The response includes the user's profile (ID, username, email, full name, hierarchy level, team IDs, and whether they can take the survey) alongside the access token, refresh token, and access-token expiry in seconds. This is a public endpoint that does not require a prior session; SSO users are rejected and must sign in through their identity provider instead.
// @Tags Auth
// @Accept json
// @Produce json
// @Param body body dto.LoginRequest true "Login credentials"
// @Success 200 {object} dto.LoginResponse
// @Failure 400 {object} dto.ErrorResponse "Missing username or password"
// @Failure 401 {object} dto.ErrorResponse "Invalid credentials or SSO-only user"
// @Failure 500 {object} dto.ErrorResponse "Token generation failed"
// @Router /auth/login [post]
func (h *AuthHandler) Login(c *gin.Context) {
	ctx := c.Request.Context()
	startTime := time.Now()

	// Start business trace span
	ctx, span := telemetry.StartAuthSpan(ctx, "login")
	defer span.End()

	log := logger.Get().WithContext(ctx)
	clientIP := c.ClientIP()
	requestID := c.GetString("request_id")
	endpoint := "/api/v1/auth/login"

	var req dto.LoginRequest
	if err := c.ShouldBindJSON(&req); err != nil {
		telemetry.RecordLogin(ctx, false, time.Since(startTime), "missing_credentials")
		telemetry.SetSpanError(span, err)
		log.Auth("login").
			IP(clientIP).
			RequestID(requestID).
			Endpoint(endpoint).
			Reason("missing_credentials").
			Details("Request body must contain username and password fields").
			Failure()
		dto.RespondError(c, http.StatusBadRequest, "Username and password are required")
		return
	}

	span.SetAttributes(attribute.String("auth.username_masked", maskUsername(req.Username)))

	// Find user by username using repository
	usr, err := h.userRepo.FindByUsername(ctx, req.Username)
	if err != nil {
		telemetry.RecordLogin(ctx, false, time.Since(startTime), "user_not_found")
		telemetry.SetSpanError(span, err)
		log.Auth("login").
			Username(req.Username).
			IP(clientIP).
			RequestID(requestID).
			Endpoint(endpoint).
			Reason("user_not_found").
			Details("No user exists with the provided username").
			Failure()
		dto.RespondError(c, http.StatusUnauthorized, "Invalid username or password")
		return
	}

	span.SetAttributes(attribute.String("user.id", usr.ID))

	// SSO users cannot log in with username/password
	if usr.AuthType == user.AuthTypeSSO {
		telemetry.RecordLogin(ctx, false, time.Since(startTime), "sso_user_local_login")
		log.Auth("login").
			Username(req.Username).
			UserID(usr.ID).
			IP(clientIP).
			RequestID(requestID).
			Endpoint(endpoint).
			Reason("sso_user_local_login").
			Details("SSO user attempted local password login").
			Failure()
		dto.RespondError(c, http.StatusUnauthorized, "Invalid username or password")
		return
	}

	// Validate password using bcrypt
	if err := bcrypt.CompareHashAndPassword([]byte(usr.PasswordHash), []byte(req.Password)); err != nil {
		telemetry.RecordLogin(ctx, false, time.Since(startTime), "incorrect_password")
		telemetry.SetSpanError(span, err)
		log.Auth("login").
			Username(req.Username).
			UserID(usr.ID).
			IP(clientIP).
			RequestID(requestID).
			Endpoint(endpoint).
			Reason("incorrect_password").
			Details("Password does not match stored hash for user").
			Failure()
		dto.RespondError(c, http.StatusUnauthorized, "Invalid username or password")
		return
	}

	teamIds := collectTeamIDs(ctx, h.userRepo, usr.ID)

	// Generate JWT tokens
	tokenPair, err := h.jwtService.GenerateTokenPair(
		c.Request.Context(),
		usr.ID,
		usr.Username,
		usr.Email,
		usr.HierarchyLevelID,
		teamIds,
	)
	if err != nil {
		log.Auth("login").
			UserID(usr.ID).
			IP(clientIP).
			RequestID(requestID).
			Endpoint(endpoint).
			Reason("jwt_generation_failed").
			Details("Failed to generate JWT access and refresh tokens: " + err.Error()).
			Failure()
		dto.RespondError(c, http.StatusInternalServerError, "Failed to generate authentication tokens")
		return
	}

	// Record successful login metrics
	telemetry.RecordLogin(ctx, true, time.Since(startTime), "")
	telemetry.IncrementActiveSessions(ctx)
	telemetry.SetSpanOK(span)

	// Log successful login
	log.Auth("login").
		UserID(usr.ID).
		IP(clientIP).
		RequestID(requestID).
		Endpoint(endpoint).
		Details("User authenticated successfully, JWT tokens issued").
		Success()

	// Fetch hierarchy level permissions to include canTakeSurvey in response
	canTakeSurvey := false
	if usr.HierarchyLevelID != "" {
		if level, err := h.orgRepo.FindHierarchyLevelByID(c.Request.Context(), usr.HierarchyLevelID); err == nil {
			canTakeSurvey = level.Permissions.CanTakeSurvey
		}
	}

	// Return user info with JWT tokens
	response := dto.LoginResponse{
		User: dto.UserDTO{
			ID:             usr.ID,
			Username:       usr.Username,
			Email:          usr.Email,
			FullName:       usr.Name,
			HierarchyLevel: usr.HierarchyLevelID,
			TeamIds:        teamIds,
			CanTakeSurvey:  canTakeSurvey,
		},
		AccessToken:  tokenPair.AccessToken,
		RefreshToken: tokenPair.RefreshToken,
		ExpiresIn:    tokenPair.ExpiresIn,
	}

	dto.RespondSuccess(c, http.StatusOK, response)
}

// Refresh handles token refresh requests
//
// @Summary Refresh an access token
// @Description Validates the supplied refresh token, reloads the current user record, and issues a new access token without rotating the refresh token. Returns the new access token and its expiry in seconds. Fails with a 401 when the refresh token is invalid or expired, or when the associated user no longer exists. This is a public endpoint that relies on the refresh token itself for authorization rather than a bearer session.
// @Tags Auth
// @Accept json
// @Produce json
// @Param body body dto.RefreshTokenRequest true "Refresh token"
// @Success 200 {object} dto.RefreshTokenResponse
// @Failure 400 {object} dto.ErrorResponse "Missing refresh token"
// @Failure 401 {object} dto.ErrorResponse "Invalid or expired refresh token, or user no longer exists"
// @Router /auth/refresh [post]
func (h *AuthHandler) Refresh(c *gin.Context) {
	ctx := c.Request.Context()

	// Start business trace span
	ctx, span := telemetry.StartAuthSpan(ctx, "token_refresh")
	defer span.End()

	log := logger.Get().WithContext(ctx)
	clientIP := c.ClientIP()
	requestID := c.GetString("request_id")
	endpoint := "/api/v1/auth/refresh"

	var req dto.RefreshTokenRequest
	if err := c.ShouldBindJSON(&req); err != nil {
		telemetry.RecordTokenRefresh(ctx, false, "missing_refresh_token")
		telemetry.SetSpanError(span, err)
		log.Auth("token_refresh").
			IP(clientIP).
			RequestID(requestID).
			Endpoint(endpoint).
			Reason("missing_refresh_token").
			Details("Request body must contain refreshToken field").
			Failure()
		dto.RespondError(c, http.StatusBadRequest, "Refresh token is required")
		return
	}

	// Validate refresh token
	userID, active, err := h.jwtService.ValidateRefreshTokenContext(req.RefreshToken)
	if err != nil {
		reason := "invalid_refresh_token"
		details := "Refresh token failed validation"
		if err.Error() == "token has expired" {
			reason = "refresh_token_expired"
			details = "Refresh token has expired, user must re-authenticate"
		}
		telemetry.RecordTokenRefresh(ctx, false, reason)
		telemetry.SetSpanError(span, err)
		log.Auth("token_refresh").
			IP(clientIP).
			RequestID(requestID).
			Endpoint(endpoint).
			Reason(reason).
			Details(details).
			Failure()
		dto.RespondError(c, http.StatusUnauthorized, "Invalid or expired refresh token")
		return
	}

	span.SetAttributes(attribute.String("user.id", userID))

	// Get user from repository to get current data
	usr, err := h.userRepo.FindByID(ctx, userID)
	if err != nil {
		telemetry.RecordTokenRefresh(ctx, false, "user_not_found")
		telemetry.SetSpanError(span, err)
		log.Auth("token_refresh").
			UserID(userID).
			IP(clientIP).
			RequestID(requestID).
			Endpoint(endpoint).
			Reason("user_deleted_or_not_found").
			Details("User ID from refresh token no longer exists in database").
			Failure()
		dto.RespondError(c, http.StatusUnauthorized, "User not found")
		return
	}

	teamIds := collectTeamIDs(ctx, h.userRepo, usr.ID)
	level := usr.HierarchyLevelID

	// A session opened in a team context keeps it across refresh, but only while
	// the database still grants it. A downgrade or removal ends the session so
	// the user must pick again, instead of silently keeping the old access.
	if active.Type != "" {
		resolved, rerr := services.Context{}, services.ErrContextNotAllowed
		if h.contexts != nil {
			resolved, rerr = h.contexts.Resolve(ctx, usr.ID, usr.HierarchyLevelID, active)
		}
		if rerr != nil && !errors.Is(rerr, services.ErrContextNotAllowed) {
			// A failed lookup says nothing about access: do not end the session.
			// 500 lets the client retry; a 401 would clear it as if revoked.
			telemetry.RecordTokenRefresh(ctx, false, "context_check_failed")
			telemetry.SetSpanError(span, rerr)
			log.Auth("token_refresh").
				UserID(usr.ID).
				IP(clientIP).
				RequestID(requestID).
				Endpoint(endpoint).
				Reason("context_check_failed").
				Details("Could not verify the team context in the refresh token").
				Failure()
			dto.RespondError(c, http.StatusInternalServerError, "Unable to verify your team role")
			return
		}
		if rerr != nil {
			telemetry.RecordTokenRefresh(ctx, false, "context_no_longer_valid")
			log.Auth("token_refresh").
				UserID(usr.ID).
				IP(clientIP).
				RequestID(requestID).
				Endpoint(endpoint).
				Reason("context_no_longer_valid").
				Details("Team context in refresh token is no longer granted").
				Failure()
			dto.RespondError(c, http.StatusUnauthorized, "Your access to this team changed. Please sign in again.")
			return
		}
		level, teamIds = services.SessionScope(resolved, teamIds)
		active = resolved.Active()
	}

	// Generate new access token
	newAccessToken, err := h.jwtService.IssueAccessToken(
		usr.ID,
		usr.Username,
		usr.Email,
		level,
		teamIds,
		active,
	)
	if err != nil {
		telemetry.RecordTokenRefresh(ctx, false, "token_generation_failed")
		telemetry.SetSpanError(span, err)
		log.Auth("token_refresh").
			UserID(usr.ID).
			IP(clientIP).
			RequestID(requestID).
			Endpoint(endpoint).
			Reason("access_token_generation_failed").
			Details("Failed to generate new access token from valid refresh token: " + err.Error()).
			Failure()
		dto.RespondError(c, http.StatusUnauthorized, "Failed to refresh token")
		return
	}

	// Record successful token refresh
	telemetry.RecordTokenRefresh(ctx, true, "")
	telemetry.SetSpanOK(span)

	log.Auth("token_refresh").
		UserID(usr.ID).
		IP(clientIP).
		RequestID(requestID).
		Endpoint(endpoint).
		Details("New access token issued successfully").
		Success()

	response := dto.RefreshTokenResponse{
		AccessToken: newAccessToken,
		ExpiresIn:   900, // 15 minutes in seconds (default)
	}

	dto.RespondSuccess(c, http.StatusOK, response)
}

// Logout handles user logout (token invalidation)
//
// @Summary Log out
// @Description Ends the caller's session. Because authentication is stateless JWT, no token is invalidated server-side; the client is expected to discard its access and refresh tokens on receiving a successful response. The endpoint still records the logout event for auditing and telemetry, and it accepts the request whether or not a valid bearer token is present.
// @Tags Auth
// @Produce json
// @Success 200 {object} dto.MessageResponse
// @Router /auth/logout [post]
func (h *AuthHandler) Logout(c *gin.Context) {
	ctx := c.Request.Context()

	// Start business trace span
	ctx, span := telemetry.StartAuthSpan(ctx, "logout")
	defer span.End()

	log := logger.Get().WithContext(ctx)
	clientIP := c.ClientIP()
	requestID := c.GetString("request_id")
	endpoint := "/api/v1/auth/logout"

	// Try to get user ID from context if authenticated
	userID, exists := c.Get("user_id")
	if exists {
		span.SetAttributes(attribute.String("user.id", userID.(string)))
		log.Auth("logout").
			UserID(userID.(string)).
			IP(clientIP).
			RequestID(requestID).
			Endpoint(endpoint).
			Details("User session ended, client should discard tokens").
			Success()
	} else {
		// Log logout attempt without user context (unauthenticated logout request)
		log.Auth("logout").
			IP(clientIP).
			RequestID(requestID).
			Endpoint(endpoint).
			Details("Logout requested without authenticated session").
			Success()
	}

	// Record logout metric and decrement active sessions
	telemetry.RecordLogout(ctx)
	telemetry.DecrementActiveSessions(ctx)
	telemetry.SetSpanOK(span)

	// For stateless JWT, logout is handled client-side by removing tokens
	// In a production system, you would add the token to a blacklist
	dto.RespondSuccess(c, http.StatusOK, gin.H{"message": "Logged out successfully"})
}

// collectTeamIDs returns a deduplicated list of all team IDs for a user —
// combining direct memberships and teams where the user is the lead.
// It never returns nil; an error fetching either list is treated as empty.
func collectTeamIDs(ctx context.Context, repo user.Repository, userID string) []string {
	teamIds, err := repo.FindTeamIDsForUser(ctx, userID)
	if err != nil || teamIds == nil {
		teamIds = []string{}
	}
	leadTeamIds, err := repo.FindTeamsWhereUserIsLead(ctx, userID)
	if err != nil {
		return teamIds
	}
	seen := make(map[string]bool, len(teamIds))
	for _, id := range teamIds {
		seen[id] = true
	}
	for _, id := range leadTeamIds {
		if !seen[id] {
			seen[id] = true
			teamIds = append(teamIds, id)
		}
	}
	return teamIds
}

// maskUsername masks username for privacy (shows first 2 and last char)
// Example: "johndoe" -> "jo***e"
func maskUsername(username string) string {
	if len(username) <= 3 {
		return "***"
	}
	return username[:2] + "***" + string(username[len(username)-1])
}
