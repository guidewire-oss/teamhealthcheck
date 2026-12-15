package v1

import (
	"errors"
	"net/http"

	"github.com/agopalakrishnan/teams360/backend/application/services"
	"github.com/agopalakrishnan/teams360/backend/domain/organization"
	"github.com/agopalakrishnan/teams360/backend/domain/user"
	"github.com/agopalakrishnan/teams360/backend/interfaces/dto"
	"github.com/agopalakrishnan/teams360/backend/pkg/logger"
	"github.com/gin-gonic/gin"
)

// ContextHandler serves the post-sign-in team/role context selection.
// The selection is not the security boundary: the server decides the role from
// the database and re-checks it on every request.
type ContextHandler struct {
	userRepo   user.Repository
	orgRepo    organization.Repository
	jwtService *services.JWTService
	contexts   *services.TeamContextService
}

// NewContextHandler creates a ContextHandler.
func NewContextHandler(userRepo user.Repository, orgRepo organization.Repository, jwtService *services.JWTService, contexts *services.TeamContextService) *ContextHandler {
	return &ContextHandler{userRepo: userRepo, orgRepo: orgRepo, jwtService: jwtService, contexts: contexts}
}

func toContextDTO(c services.Context) dto.ContextDTO {
	return dto.ContextDTO{Type: c.Type, TeamID: c.TeamID, TeamName: c.TeamName, Role: c.Role, LevelID: c.LevelID}
}

// ListContexts handles GET /api/v1/auth/contexts
//
// @Summary List the team/role contexts the user may open
// @Description Returns one choice per active team membership (Team Lead or User) plus one organization-wide choice for VP, Director, Manager and Admin. Roles are computed on the server from the database.
// @Tags Auth
// @Produce json
// @Success 200 {object} dto.ContextsResponse
// @Failure 401 {object} dto.ErrorResponse
// @Security BearerAuth
// @Router /auth/contexts [get]
func (h *ContextHandler) ListContexts(c *gin.Context) {
	ctx := c.Request.Context()
	usr, err := h.userRepo.FindByID(ctx, c.GetString("userID"))
	if err != nil && !errors.Is(err, user.ErrNotFound) {
		// A failed lookup is not a missing user: 401 would look like a dead session.
		dto.RespondError(c, http.StatusInternalServerError, "Unable to verify your account")
		return
	}
	if err != nil || !usr.IsActive {
		dto.RespondError(c, http.StatusUnauthorized, "User not found")
		return
	}

	list, err := h.contexts.List(ctx, usr.ID, usr.HierarchyLevelID)
	if err != nil {
		logger.Get().WithContext(ctx).Error("failed to list contexts: " + err.Error())
		dto.RespondError(c, http.StatusInternalServerError, "Unable to load your team roles")
		return
	}

	resp := dto.ContextsResponse{Contexts: make([]dto.ContextDTO, 0, len(list))}
	for _, item := range list {
		resp.Contexts = append(resp.Contexts, toContextDTO(item))
	}
	if t := c.GetString("activeType"); t != "" {
		resp.Active = &dto.ContextDTO{Type: t, TeamID: c.GetString("activeTeamID"), Role: c.GetString("activeRole"), LevelID: c.GetString("hierarchyLevel")}
	}
	dto.RespondSuccess(c, http.StatusOK, resp)
}

// SelectContext handles POST /api/v1/auth/context
//
// @Summary Open one team/role context
// @Description Validates the requested team against the user's current memberships and issues tokens scoped to that single context. Leadership in one team never grants leadership in another. Returns 403 when the user may not open the context.
// @Tags Auth
// @Accept json
// @Produce json
// @Param request body dto.SelectContextRequest true "Context to open"
// @Success 200 {object} dto.SelectContextResponse
// @Failure 400 {object} dto.ErrorResponse
// @Failure 403 {object} dto.ErrorResponse
// @Security BearerAuth
// @Router /auth/context [post]
func (h *ContextHandler) SelectContext(c *gin.Context) {
	ctx := c.Request.Context()
	var req dto.SelectContextRequest
	if err := c.ShouldBindJSON(&req); err != nil {
		dto.RespondError(c, http.StatusBadRequest, "type is required")
		return
	}

	// The user and global level come from the database, not the current token:
	// a session already narrowed to one team must still be able to switch.
	usr, err := h.userRepo.FindByID(ctx, c.GetString("userID"))
	if err != nil && !errors.Is(err, user.ErrNotFound) {
		// A failed lookup is not a missing user: 401 would look like a dead session.
		dto.RespondError(c, http.StatusInternalServerError, "Unable to verify your account")
		return
	}
	if err != nil || !usr.IsActive {
		dto.RespondError(c, http.StatusUnauthorized, "User not found")
		return
	}

	resolved, err := h.contexts.Resolve(ctx, usr.ID, usr.HierarchyLevelID, services.ActiveContext{Type: req.Type, TeamID: req.TeamID, Role: req.Role})
	if err != nil {
		if err == services.ErrContextNotAllowed {
			logger.Get().WithContext(ctx).Auth("context_select").
				UserID(usr.ID).IP(c.ClientIP()).RequestID(c.GetString("request_id")).
				Endpoint(c.Request.URL.Path).Reason("context_not_allowed").
				Details("User requested a team/role context they do not hold").Failure()
			dto.RespondError(c, http.StatusForbidden, "You do not have access to this team")
			return
		}
		dto.RespondError(c, http.StatusInternalServerError, "Unable to verify your team role")
		return
	}

	level, teamIDs := services.SessionScope(resolved, collectTeamIDs(ctx, h.userRepo, usr.ID))
	pair, err := h.jwtService.GenerateContextTokenPair(ctx, usr.ID, usr.Username, usr.Email, level, teamIDs, resolved.Active())
	if err != nil {
		dto.RespondError(c, http.StatusInternalServerError, "Failed to generate authentication tokens")
		return
	}

	dto.RespondSuccess(c, http.StatusOK, dto.SelectContextResponse{
		User: dto.UserDTO{
			ID:             usr.ID,
			Username:       usr.Username,
			Email:          usr.Email,
			FullName:       usr.Name,
			HierarchyLevel: level,
			TeamIds:        teamIDs,
			CanTakeSurvey:  canTakeSurveyAt(ctx, h.orgRepo, level),
		},
		Context:      toContextDTO(resolved),
		AccessToken:  pair.AccessToken,
		RefreshToken: pair.RefreshToken,
		ExpiresIn:    pair.ExpiresIn,
	})
}
