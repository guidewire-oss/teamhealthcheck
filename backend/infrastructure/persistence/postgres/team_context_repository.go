package postgres

import (
	"context"
	"database/sql"
	"errors"
	"fmt"

	"github.com/agopalakrishnan/teams360/backend/application/services"
)

// teamRoleExpr is the effective team role. A user leads a team when the sync set
// team_members.team_role to 'lead', or when they are the team's recorded lead
// (teams.team_lead_id, which admins can also edit). 'manager' (the pod's L2) is
// kept as its own role. Anyone else is a member.
const teamRoleExpr = `CASE
	WHEN tm.team_role = 'lead' OR t.team_lead_id = tm.user_id THEN 'lead'
	WHEN tm.team_role = 'manager' THEN 'manager'
	ELSE 'member' END`

// TeamContextRepository reads team-scoped roles. It always reads the database,
// never token claims, so a sync change or revocation applies on the next request.
type TeamContextRepository struct {
	db *sql.DB
}

// NewTeamContextRepository creates a TeamContextRepository.
func NewTeamContextRepository(db *sql.DB) *TeamContextRepository {
	return &TeamContextRepository{db: db}
}

// ListTeamRoles returns the user's active memberships in active teams.
func (r *TeamContextRepository) ListTeamRoles(ctx context.Context, userID string) ([]services.TeamRoleRow, error) {
	rows, err := r.db.QueryContext(ctx, `
		SELECT t.id, t.name, `+teamRoleExpr+`
		FROM team_members tm
		JOIN teams t ON t.id = tm.team_id
		WHERE tm.user_id = $1 AND tm.is_active AND t.is_active
		ORDER BY t.name, t.id`, userID)
	if err != nil {
		return nil, fmt.Errorf("failed to query team roles: %w", err)
	}
	defer rows.Close()

	var out []services.TeamRoleRow
	for rows.Next() {
		var row services.TeamRoleRow
		if err := rows.Scan(&row.TeamID, &row.TeamName, &row.Role); err != nil {
			return nil, fmt.Errorf("failed to scan team role: %w", err)
		}
		out = append(out, row)
	}
	return out, rows.Err()
}

// TeamRole returns the user's role in one team, or "" when not an active member
// of an active team.
func (r *TeamContextRepository) TeamRole(ctx context.Context, teamID, userID string) (string, error) {
	var role string
	err := r.db.QueryRowContext(ctx, `
		SELECT `+teamRoleExpr+`
		FROM team_members tm
		JOIN teams t ON t.id = tm.team_id
		WHERE tm.team_id = $1 AND tm.user_id = $2 AND tm.is_active AND t.is_active`,
		teamID, userID).Scan(&role)
	if errors.Is(err, sql.ErrNoRows) {
		return "", nil
	}
	if err != nil {
		return "", fmt.Errorf("failed to query team role: %w", err)
	}
	return role, nil
}
