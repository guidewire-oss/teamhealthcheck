package services

import (
	"context"
	"errors"
	"fmt"
)

// Context types a session can be opened in.
const (
	ContextTypeTeam = "team"
	ContextTypeOrg  = "org"
)

// Team-scoped roles. Leading one team never implies leading another.
const (
	TeamRoleLead    = "lead"
	TeamRoleMember  = "member"
	TeamRoleManager = "manager" // a pod's L2: covered by the user's organization context
	// OrgRole is the role label of an organization-wide context.
	OrgRole = "org"
)

// Effective hierarchy levels a team context runs as. A session opened in a team
// context carries one of these, never the user's global level, so every
// level-based check downstream sees only what that team context allows.
const (
	TeamLeadLevelID   = "level-4"
	TeamMemberLevelID = "level-5"
)

// ErrContextNotAllowed means the user may not open the requested context.
var ErrContextNotAllowed = errors.New("context not allowed")

// orgWideLevelIDs lists the global levels that legitimately span teams.
var orgWideLevelIDs = []string{
	"level-1",     // VP
	"level-2",     // Director
	"level-3",     // Manager
	"level-admin", // System Admin
}

// OrgWideLevelIDs returns the global levels that span teams (VP, Director,
// Manager, Admin). The caller gets a copy it may modify.
func OrgWideLevelIDs() []string { return append([]string(nil), orgWideLevelIDs...) }

// IsOrgWideLevel reports whether a global level legitimately spans teams
// (VP, Director, Manager, Admin). Team leads and members are not org-wide.
func IsOrgWideLevel(level string) bool {
	for _, l := range orgWideLevelIDs {
		if l == level {
			return true
		}
	}
	return false
}

// TeamRoleRow is one active team membership with its effective team role.
type TeamRoleRow struct {
	TeamID   string
	TeamName string
	Role     string
}

// TeamRoleStore reads team-scoped roles from the database.
type TeamRoleStore interface {
	ListTeamRoles(ctx context.Context, userID string) ([]TeamRoleRow, error)
	// TeamRole returns the user's role in the team, or "" when the user is not an
	// active member of an active team.
	TeamRole(ctx context.Context, teamID, userID string) (string, error)
}

// Context is one team/role choice offered after sign-in.
type Context struct {
	Type     string `json:"type"`
	TeamID   string `json:"teamId,omitempty"`
	TeamName string `json:"teamName,omitempty"`
	Role     string `json:"role"`
	// LevelID is the effective hierarchy level the session runs as.
	LevelID string `json:"levelId"`
}

// TeamContextService computes and validates a user's contexts server-side.
// The client never supplies a role: it names a team, the server decides the role.
type TeamContextService struct {
	store TeamRoleStore
}

// NewTeamContextService creates a TeamContextService.
func NewTeamContextService(store TeamRoleStore) *TeamContextService {
	return &TeamContextService{store: store}
}

// List returns the contexts the user may open.
//   - VP, Director, Manager and Admin always get the organization context (the
//     manager dashboard). Pods where they are only the L2 add nothing to it. If they
//     are also L1 or a Developer in some pods, each of those pods is offered too.
//   - Everyone else gets one context per active team membership.
func (s *TeamContextService) List(ctx context.Context, userID, globalLevel string) ([]Context, error) {
	rows, err := s.store.ListTeamRoles(ctx, userID)
	if err != nil {
		return nil, fmt.Errorf("failed to list team roles: %w", err)
	}

	orgWide := IsOrgWideLevel(globalLevel)
	contexts := make([]Context, 0, len(rows)+1)
	if orgWide {
		contexts = append(contexts, Context{Type: ContextTypeOrg, Role: OrgRole, LevelID: globalLevel})
	}
	for _, r := range rows {
		if r.Role == TeamRoleManager && orgWide {
			continue // the organization context already covers the manager role
		}
		contexts = append(contexts, teamContext(r.TeamID, r.TeamName, effectiveTeamRole(r.Role)))
	}
	return contexts, nil
}

// Resolve validates a requested context against the database and returns the
// authoritative context. If req.Role is set (a refresh carrying a prior choice)
// it must still match the stored role; a downgrade or removal fails closed.
func (s *TeamContextService) Resolve(ctx context.Context, userID, globalLevel string, req ActiveContext) (Context, error) {
	switch req.Type {
	case ContextTypeOrg:
		if !IsOrgWideLevel(globalLevel) {
			return Context{}, ErrContextNotAllowed
		}
		if req.Role != "" && req.Role != OrgRole {
			return Context{}, ErrContextNotAllowed
		}
		return Context{Type: ContextTypeOrg, Role: OrgRole, LevelID: globalLevel}, nil

	case ContextTypeTeam:
		if req.TeamID == "" {
			return Context{}, ErrContextNotAllowed
		}
		role, err := s.store.TeamRole(ctx, req.TeamID, userID)
		if err != nil {
			return Context{}, fmt.Errorf("failed to read team role: %w", err)
		}
		if role == "" {
			return Context{}, ErrContextNotAllowed
		}
		// A pod manager (L2) is served by the organization context, so an org-wide
		// user cannot open that pod as a team. Anyone else treats the role as member.
		if role == TeamRoleManager {
			if IsOrgWideLevel(globalLevel) {
				return Context{}, ErrContextNotAllowed
			}
		}
		role = effectiveTeamRole(role)
		if req.Role != "" && req.Role != role {
			return Context{}, ErrContextNotAllowed
		}
		return teamContext(req.TeamID, "", role), nil
	}
	return Context{}, ErrContextNotAllowed
}

// SessionScope returns the level and team IDs a session in this context runs
// with. A team context is scoped to that one team; an org context keeps the
// user's own team IDs.
func SessionScope(c Context, userTeamIDs []string) (string, []string) {
	if c.Type == ContextTypeTeam {
		return c.LevelID, []string{c.TeamID}
	}
	return c.LevelID, userTeamIDs
}

// Active converts a validated context into the form carried in tokens.
func (c Context) Active() ActiveContext {
	return ActiveContext{Type: c.Type, TeamID: c.TeamID, Role: c.Role}
}

// effectiveTeamRole maps a stored pod role to the role a team context carries.
// A pod manager (L2) outside an org-wide level acts as a member, so List and
// Resolve must agree on it or a listed context fails to resolve.
func effectiveTeamRole(role string) string {
	if role == TeamRoleManager {
		return TeamRoleMember
	}
	return role
}

func teamContext(teamID, teamName, role string) Context {
	level := TeamMemberLevelID
	if role == TeamRoleLead {
		level = TeamLeadLevelID
	}
	return Context{Type: ContextTypeTeam, TeamID: teamID, TeamName: teamName, Role: role, LevelID: level}
}
