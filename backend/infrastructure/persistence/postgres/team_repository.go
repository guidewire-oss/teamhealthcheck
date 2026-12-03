package postgres

import (
	"context"
	"database/sql"
	"errors"
	"fmt"
	"time"

	"github.com/agopalakrishnan/teams360/backend/domain/team"
	"github.com/lib/pq"
)

// TeamRepository implements the team.Repository interface
type TeamRepository struct {
	db *sql.DB
}

// NewTeamRepository creates a new repository instance
func NewTeamRepository(db *sql.DB) team.Repository {
	return &TeamRepository{db: db}
}

// FindByID retrieves a team by ID
func (r *TeamRepository) FindByID(ctx context.Context, id string) (*team.Team, error) {
	var t team.Team
	var teamLeadID sql.NullString
	var teamLeadName sql.NullString
	var cadence sql.NullString
	var distributionListEmail sql.NullString
	var healthCheckEnabled sql.NullBool
	var createdAt, updatedAt sql.NullTime
	var deactivatedAt sql.NullTime

	err := r.db.QueryRowContext(ctx, `
		SELECT t.id, t.name, t.team_lead_id, t.cadence, t.created_at, t.updated_at, t.distribution_list_email, t.health_check_enabled, u.full_name, t.is_active, t.deactivated_at
		FROM teams t
		LEFT JOIN users u ON t.team_lead_id = u.id
		WHERE t.id = $1
	`, id).Scan(
		&t.ID,
		&t.Name,
		&teamLeadID,
		&cadence,
		&createdAt,
		&updatedAt,
		&distributionListEmail,
		&healthCheckEnabled,
		&teamLeadName,
		&t.IsActive,
		&deactivatedAt,
	)

	if err == sql.ErrNoRows {
		return nil, fmt.Errorf("team not found: %s", id)
	}
	if err != nil {
		return nil, fmt.Errorf("failed to find team: %w", err)
	}

	// Handle NULL fields
	if teamLeadID.Valid {
		t.TeamLeadID = &teamLeadID.String
	}
	if teamLeadName.Valid {
		t.TeamLeadName = &teamLeadName.String
	}
	if cadence.Valid {
		t.Cadence = cadence.String
	} else {
		t.Cadence = "monthly" // default
	}
	if distributionListEmail.Valid {
		t.DistributionListEmail = &distributionListEmail.String
	}
	t.HealthCheckEnabled = !healthCheckEnabled.Valid || healthCheckEnabled.Bool
	if createdAt.Valid {
		t.CreatedAt = createdAt.Time
	}
	if updatedAt.Valid {
		t.UpdatedAt = updatedAt.Time
	}

	if deactivatedAt.Valid {
		d := deactivatedAt.Time
		t.DeactivatedAt = &d
	}

	// Fetch team members
	members, err := r.FindTeamMembers(ctx, id)
	if err != nil {
		return nil, err
	}
	t.Members = members
	t.MemberCount = len(members)

	// Fetch supervisor chain
	supervisorChain, err := r.FindSupervisorChain(ctx, id)
	if err != nil {
		return nil, err
	}
	// Convert []*SupervisorLink to []SupervisorLink
	t.SupervisorChain = make([]team.SupervisorLink, len(supervisorChain))
	for i, link := range supervisorChain {
		t.SupervisorChain[i] = *link
	}

	// Fetch tags
	tags, err := r.fetchTags(ctx, id)
	if err != nil {
		return nil, err
	}
	t.Tags = tags

	return &t, nil
}

// FindAll retrieves all teams
func (r *TeamRepository) FindAll(ctx context.Context) ([]*team.Team, error) {
	return r.findByStatus(ctx, team.StatusAll)
}

// findByStatus loads teams, restricted in the query to the given status so rows
// the caller does not want are never read or scanned.
func (r *TeamRepository) findByStatus(ctx context.Context, status string) ([]*team.Team, error) {
	var filter string
	switch status {
	case team.StatusAll:
	case team.StatusActive:
		filter = "WHERE t.is_active"
	case team.StatusInactive:
		filter = "WHERE NOT t.is_active"
	default:
		return nil, fmt.Errorf("unknown team status filter %q", status)
	}

	rows, err := r.db.QueryContext(ctx, `
		SELECT t.id, t.name, t.team_lead_id, t.cadence, t.created_at, t.updated_at, t.distribution_list_email, t.health_check_enabled, u.full_name, t.is_active, t.deactivated_at
		FROM teams t
		LEFT JOIN users u ON t.team_lead_id = u.id
		`+filter+`
		ORDER BY t.name
	`)
	if err != nil {
		return nil, fmt.Errorf("failed to query teams: %w", err)
	}
	defer rows.Close()

	return r.scanTeams(ctx, rows)
}

// FindAllWithDetails retrieves all teams with enriched details
func (r *TeamRepository) FindAllWithDetails(ctx context.Context) ([]team.Team, error) {
	return r.FindWithDetailsByStatus(ctx, team.StatusAll)
}

// FindWithDetailsByStatus retrieves teams with enriched details, filtering by
// active status in the query.
func (r *TeamRepository) FindWithDetailsByStatus(ctx context.Context, status string) ([]team.Team, error) {
	teams, err := r.findByStatus(ctx, status)
	if err != nil {
		return nil, err
	}

	// Convert []*Team to []Team
	result := make([]team.Team, len(teams))
	for i, t := range teams {
		result[i] = *t
	}

	return result, nil
}

// FindByLeadID retrieves all teams led by a specific user
func (r *TeamRepository) FindByLeadID(ctx context.Context, leadID string) ([]*team.Team, error) {
	rows, err := r.db.QueryContext(ctx, `
		SELECT t.id, t.name, t.team_lead_id, t.cadence, t.created_at, t.updated_at, t.distribution_list_email, t.health_check_enabled, u.full_name, t.is_active, t.deactivated_at
		FROM teams t
		LEFT JOIN users u ON t.team_lead_id = u.id
		WHERE t.team_lead_id = $1
		ORDER BY t.name
	`, leadID)

	if err != nil {
		return nil, fmt.Errorf("failed to query teams by lead: %w", err)
	}
	defer rows.Close()

	return r.scanTeams(ctx, rows)
}

// FindBySupervisorID retrieves all teams where a user is in the supervisor chain
func (r *TeamRepository) FindBySupervisorID(ctx context.Context, supervisorID string) ([]*team.Team, error) {
	rows, err := r.db.QueryContext(ctx, `
		SELECT DISTINCT t.id, t.name, t.team_lead_id, t.cadence, t.created_at, t.updated_at, t.distribution_list_email, t.health_check_enabled, u.full_name, t.is_active, t.deactivated_at
		FROM teams t
		INNER JOIN team_supervisors ts ON t.id = ts.team_id
		LEFT JOIN users u ON t.team_lead_id = u.id
		WHERE ts.user_id = $1
		ORDER BY t.name
	`, supervisorID)

	if err != nil {
		return nil, fmt.Errorf("failed to query teams by supervisor: %w", err)
	}
	defer rows.Close()

	return r.scanTeams(ctx, rows)
}

// FindSurveyCompletionTeams returns a lightweight per-team projection for the
// admin survey-completion dashboard: this team's own closest supervisor, the
// Level-4 team lead, and the health_check_enabled column.
//
// The closest supervisor is whichever team_supervisors row for this team has
// the lowest `position` (that column's own definition: "1 = closest
// supervisor") — no hierarchy_levels.position filtering here at all, so this
// works regardless of how many leadership tiers a given organization's
// hierarchy_levels table defines. The caller
// (GetSurveyCompletionOverviewHandler) resolves everything above that one
// supervisor purely via users.reports_to.
//
// health_check_enabled is added by migration 000021_add_health_check_enabled
// — the migration must be applied first. Other methods on this repository
// (FindByID, FindAll, FindByLeadID, ...) also select it, so none of them
// work against a database that lacks the column.
//
// Only ACTIVE teams (teams.is_active) are returned. A deactivated team is
// not a live pod, so it must not be counted as opted in, appear in the
// dashboard's lists, or be a reminder candidate — whatever its
// health_check_enabled flag says. The filter lives here, in the one query
// every dashboard count, list and reminder plan is derived from, so none of
// them can disagree. Inactive rows are left untouched in the database.
//
// Deliberately does NOT return a member count: eligibility for the
// individual survey (Level 4 + Level 5 only) can't be answered from this
// query — see FindEligibleMemberIDs, the caller's actual source for that.
func (r *TeamRepository) FindSurveyCompletionTeams(ctx context.Context) ([]team.SurveyCompletionRow, error) {
	rows, err := r.db.QueryContext(ctx, `
		SELECT
			t.id,
			t.name,
			t.health_check_enabled,
			COALESCE(sup.user_id, '') AS supervisor_id,
			COALESCE(t.team_lead_id, '') AS team_lead_id,
			COALESCE(tl.full_name, '') AS team_lead_name,
			COALESCE(tl.email, '') AS team_lead_email
		FROM teams t
		LEFT JOIN LATERAL (
			SELECT ts.user_id
			FROM team_supervisors ts
			WHERE ts.team_id = t.id
			ORDER BY ts.position ASC
			LIMIT 1
		) sup ON true
		LEFT JOIN users tl ON tl.id = t.team_lead_id
		WHERE t.is_active
		ORDER BY t.name
	`)
	if err != nil {
		return nil, fmt.Errorf("failed to query survey completion teams: %w", err)
	}
	defer rows.Close()

	var result []team.SurveyCompletionRow
	for rows.Next() {
		var row team.SurveyCompletionRow
		if err := rows.Scan(
			&row.ID,
			&row.Name,
			&row.HealthCheckEnabled,
			&row.SupervisorID,
			&row.TeamLeadID,
			&row.TeamLeadName,
			&row.TeamLeadEmail,
		); err != nil {
			return nil, fmt.Errorf("failed to scan survey completion team: %w", err)
		}
		result = append(result, row)
	}
	if err := rows.Err(); err != nil {
		return nil, fmt.Errorf("rows error: %w", err)
	}

	return result, nil
}

// FindEligibleMemberIDs returns, for every team, the distinct ids of its
// members eligible to take the individual survey.
//
// AUTHORITATIVE SOURCE: team_members is the single source of truth for pod
// membership at every eligible level — Team Leads (Level 4) and Team
// Members (Level 5) are both inserted into team_members directly (a team's
// team_lead_id column names its lead for escalation/display purposes only;
// membership itself, for every level, lives in team_members). Eligibility
// is never inferred from a name, title, or any hard-coded level id/name: it
// is determined dynamically by joining each member's users.hierarchy_level_id
// to hierarchy_levels.position and requiring that position be exactly 4 or
// exactly 5. Managers (3), Senior Managers/Directors (2), and VPs (1) are
// excluded by this join, regardless of how their titles read.
//
// DISTINCT on (team_id, user_id) makes a user count at most once per team
// even if the caller's schema ever allowed a duplicate membership row (the
// team_members primary key already prevents that, but this query does not
// rely on that constraint alone). An inactive/missing user is excluded by
// the INNER JOIN to users: a team_members row whose user no longer exists
// never survives the join (the users FK's ON DELETE CASCADE means such a
// row cannot outlive its user in practice, but this query does not rely on
// that alone either). A soft-deactivated team is excluded too, so an Inactive
// team never receives surveys even if a member row is attached to it.
func (r *TeamRepository) FindEligibleMemberIDs(ctx context.Context) (map[string][]string, error) {
	rows, err := r.db.QueryContext(ctx, `
		SELECT DISTINCT tm.team_id, tm.user_id
		FROM team_members tm
		JOIN teams t ON t.id = tm.team_id
		JOIN users u ON u.id = tm.user_id
		JOIN hierarchy_levels hl ON hl.id = u.hierarchy_level_id
		WHERE hl.position IN (4, 5) AND tm.is_active AND u.is_active AND t.is_active
	`)
	if err != nil {
		return nil, fmt.Errorf("failed to query eligible team members: %w", err)
	}
	defer rows.Close()

	result := make(map[string][]string)
	for rows.Next() {
		var teamID, userID string
		if err := rows.Scan(&teamID, &userID); err != nil {
			return nil, fmt.Errorf("failed to scan eligible team member: %w", err)
		}
		result[teamID] = append(result[teamID], userID)
	}
	if err := rows.Err(); err != nil {
		return nil, fmt.Errorf("rows error: %w", err)
	}

	return result, nil
}

// FindMembers retrieves team members as domain Members
func (r *TeamRepository) FindMembers(ctx context.Context, teamID string) ([]*team.Member, error) {
	rows, err := r.db.QueryContext(ctx, `
		SELECT user_id
		FROM team_members
		WHERE team_id = $1 AND is_active
		ORDER BY user_id
	`, teamID)

	if err != nil {
		return nil, fmt.Errorf("failed to query team members: %w", err)
	}
	defer rows.Close()

	var members []*team.Member
	for rows.Next() {
		var member team.Member
		if err := rows.Scan(&member.UserID); err != nil {
			return nil, fmt.Errorf("failed to scan member: %w", err)
		}
		member.Role = "member" // Default role
		members = append(members, &member)
	}

	if err = rows.Err(); err != nil {
		return nil, fmt.Errorf("rows error: %w", err)
	}

	// Return empty slice instead of nil
	if members == nil {
		members = []*team.Member{}
	}

	return members, nil
}

// FindTeamMembers retrieves team members with full user details
func (r *TeamRepository) FindTeamMembers(ctx context.Context, teamID string) ([]team.TeamMember, error) {
	rows, err := r.db.QueryContext(ctx, `
		SELECT u.id, u.username, u.full_name, u.email
		FROM users u
		INNER JOIN team_members tm ON u.id = tm.user_id
		WHERE tm.team_id = $1 AND tm.is_active
		ORDER BY u.username
	`, teamID)

	if err != nil {
		return nil, fmt.Errorf("failed to query team members: %w", err)
	}
	defer rows.Close()

	var members []team.TeamMember
	for rows.Next() {
		var member team.TeamMember
		if err := rows.Scan(&member.ID, &member.Username, &member.FullName, &member.Email); err != nil {
			return nil, fmt.Errorf("failed to scan team member: %w", err)
		}
		members = append(members, member)
	}

	if err = rows.Err(); err != nil {
		return nil, fmt.Errorf("rows error: %w", err)
	}

	// Return empty slice instead of nil
	if members == nil {
		members = []team.TeamMember{}
	}

	return members, nil
}

// CountTeamMembers returns the number of members in a team
func (r *TeamRepository) CountTeamMembers(ctx context.Context, teamID string) (int, error) {
	var count int
	err := r.db.QueryRowContext(ctx, `
		SELECT COUNT(*)
		FROM team_members
		WHERE team_id = $1 AND is_active
	`, teamID).Scan(&count)

	if err != nil {
		return 0, fmt.Errorf("failed to count team members: %w", err)
	}

	return count, nil
}

// FindSupervisorChain retrieves the ordered supervisor chain for a team
func (r *TeamRepository) FindSupervisorChain(ctx context.Context, teamID string) ([]*team.SupervisorLink, error) {
	rows, err := r.db.QueryContext(ctx, `
		SELECT user_id, hierarchy_level_id
		FROM team_supervisors
		WHERE team_id = $1
		ORDER BY position
	`, teamID)

	if err != nil {
		return nil, fmt.Errorf("failed to query supervisor chain: %w", err)
	}
	defer rows.Close()

	var supervisorChain []*team.SupervisorLink
	for rows.Next() {
		var supervisor team.SupervisorLink
		if err := rows.Scan(&supervisor.UserID, &supervisor.LevelID); err != nil {
			return nil, fmt.Errorf("failed to scan supervisor: %w", err)
		}
		supervisorChain = append(supervisorChain, &supervisor)
	}

	if err = rows.Err(); err != nil {
		return nil, fmt.Errorf("rows error: %w", err)
	}

	// Return empty slice instead of nil
	if supervisorChain == nil {
		supervisorChain = []*team.SupervisorLink{}
	}

	return supervisorChain, nil
}

// Save persists a new team
func (r *TeamRepository) Save(ctx context.Context, t *team.Team) error {
	// Begin transaction
	tx, err := r.db.BeginTx(ctx, nil)
	if err != nil {
		return fmt.Errorf("failed to begin transaction: %w", err)
	}
	defer tx.Rollback()

	// Convert optional fields to NULL
	var teamLeadID, cadence, distributionListEmail sql.NullString
	if t.TeamLeadID != nil && *t.TeamLeadID != "" {
		teamLeadID = sql.NullString{String: *t.TeamLeadID, Valid: true}
	}
	if t.Cadence != "" {
		cadence = sql.NullString{String: t.Cadence, Valid: true}
	} else {
		cadence = sql.NullString{String: "monthly", Valid: true}
	}
	if t.DistributionListEmail != nil && *t.DistributionListEmail != "" {
		distributionListEmail = sql.NullString{String: *t.DistributionListEmail, Valid: true}
	}

	// Set timestamps
	now := time.Now()
	if t.CreatedAt.IsZero() {
		t.CreatedAt = now
	}
	t.UpdatedAt = now

	// Insert team
	_, err = tx.ExecContext(ctx, `
		INSERT INTO teams (id, name, team_lead_id, cadence, distribution_list_email, created_at, updated_at)
		VALUES ($1, $2, $3, $4, $5, $6, $7)
	`, t.ID, t.Name, teamLeadID, cadence, distributionListEmail, t.CreatedAt, t.UpdatedAt)

	if err != nil {
		var pqErr *pq.Error
		if errors.As(err, &pqErr) && pqErr.Code == "23505" {
			return fmt.Errorf("%w: %s", team.ErrDuplicateTeam, t.ID)
		}
		return fmt.Errorf("failed to save team: %w", err)
	}

	// Insert team members
	for _, member := range t.Members {
		err = r.addMemberTx(ctx, tx, t.ID, member.ID)
		if err != nil {
			return err
		}
	}

	// Insert supervisor chain
	// Convert []SupervisorLink to []*SupervisorLink
	chainPtrs := make([]*team.SupervisorLink, len(t.SupervisorChain))
	for i := range t.SupervisorChain {
		chainPtrs[i] = &t.SupervisorChain[i]
	}
	err = r.updateSupervisorChainTx(ctx, tx, t.ID, chainPtrs)
	if err != nil {
		return err
	}

	// Commit transaction
	if err = tx.Commit(); err != nil {
		return fmt.Errorf("failed to commit transaction: %w", err)
	}

	return nil
}

// Update updates an existing team
func (r *TeamRepository) Update(ctx context.Context, t *team.Team) error {
	// Begin transaction
	tx, err := r.db.BeginTx(ctx, nil)
	if err != nil {
		return fmt.Errorf("failed to begin transaction: %w", err)
	}
	defer tx.Rollback()

	// Convert optional fields to NULL
	var teamLeadID, cadence, distributionListEmail sql.NullString
	if t.TeamLeadID != nil && *t.TeamLeadID != "" {
		teamLeadID = sql.NullString{String: *t.TeamLeadID, Valid: true}
	}
	if t.Cadence != "" {
		cadence = sql.NullString{String: t.Cadence, Valid: true}
	} else {
		cadence = sql.NullString{String: "monthly", Valid: true}
	}
	if t.DistributionListEmail != nil && *t.DistributionListEmail != "" {
		distributionListEmail = sql.NullString{String: *t.DistributionListEmail, Valid: true}
	}

	// Update timestamp
	t.UpdatedAt = time.Now()

	// Update team
	result, err := tx.ExecContext(ctx, `
		UPDATE teams SET
			name = $1,
			team_lead_id = $2,
			cadence = $3,
			distribution_list_email = $4,
			updated_at = $5
		WHERE id = $6
	`, t.Name, teamLeadID, cadence, distributionListEmail, t.UpdatedAt, t.ID)

	if err != nil {
		return fmt.Errorf("failed to update team: %w", err)
	}

	rowsAffected, err := result.RowsAffected()
	if err != nil {
		return fmt.Errorf("failed to get rows affected: %w", err)
	}
	if rowsAffected == 0 {
		return fmt.Errorf("team not found: %s", t.ID)
	}

	// Reconcile members without destroying history: someone taken out of the
	// team becomes an inactive membership (kept), and someone put back is
	// reactivated. Deleting every row and re-inserting would erase the inactive
	// history and reset joined dates for everyone.
	memberIDs := make([]string, len(t.Members))
	for i, member := range t.Members {
		memberIDs[i] = member.ID
	}
	if _, err = tx.ExecContext(ctx, `
		UPDATE team_members
		SET is_active = false, deactivated_at = COALESCE(deactivated_at, CURRENT_TIMESTAMP)
		WHERE team_id = $1 AND is_active AND user_id <> ALL($2)
	`, t.ID, pq.Array(memberIDs)); err != nil {
		return fmt.Errorf("failed to end team memberships: %w", err)
	}

	for _, id := range memberIDs {
		if err = r.addMemberTx(ctx, tx, t.ID, id); err != nil {
			return err
		}
	}

	// Update supervisor chain
	// Convert []SupervisorLink to []*SupervisorLink
	chainPtrs := make([]*team.SupervisorLink, len(t.SupervisorChain))
	for i := range t.SupervisorChain {
		chainPtrs[i] = &t.SupervisorChain[i]
	}
	err = r.updateSupervisorChainTx(ctx, tx, t.ID, chainPtrs)
	if err != nil {
		return err
	}

	// Commit transaction
	if err = tx.Commit(); err != nil {
		return fmt.Errorf("failed to commit transaction: %w", err)
	}

	return nil
}

// Deactivate soft-deactivates a team. The teams row is kept, so the team's
// surveys, responses and action items keep resolving to it; its memberships end
// (kept as inactive history) in the same transaction. deactivated_at keeps its
// original value if the team was already inactive, so repeating the call is
// harmless. Team membership or team-lead changes never call this.
func (r *TeamRepository) Deactivate(ctx context.Context, id string) error {
	tx, err := r.db.BeginTx(ctx, nil)
	if err != nil {
		return fmt.Errorf("failed to begin transaction: %w", err)
	}
	defer tx.Rollback()

	res, err := tx.ExecContext(ctx, `
		UPDATE teams
		SET is_active = false, deactivated_at = COALESCE(deactivated_at, CURRENT_TIMESTAMP), updated_at = CURRENT_TIMESTAMP
		WHERE id = $1
	`, id)
	if err != nil {
		return fmt.Errorf("failed to deactivate team: %w", err)
	}
	if n, err := res.RowsAffected(); err != nil {
		return fmt.Errorf("failed to confirm team deactivation: %w", err)
	} else if n == 0 {
		return fmt.Errorf("team not found: %s", id)
	}

	if _, err := tx.ExecContext(ctx, `
		UPDATE team_members
		SET is_active = false, deactivated_at = COALESCE(deactivated_at, CURRENT_TIMESTAMP)
		WHERE team_id = $1 AND is_active
	`, id); err != nil {
		return fmt.Errorf("failed to end memberships of deactivated team: %w", err)
	}

	if err := tx.Commit(); err != nil {
		return fmt.Errorf("failed to commit team deactivation: %w", err)
	}
	return nil
}

// AddMember adds a member to a team
func (r *TeamRepository) AddMember(ctx context.Context, teamID, userID string) error {
	_, err := r.db.ExecContext(ctx, `
		INSERT INTO team_members (team_id, user_id)
		VALUES ($1, $2)
		ON CONFLICT (team_id, user_id) DO UPDATE
			SET is_active = true, deactivated_at = NULL, team_role = 'member'
			WHERE team_members.is_active = false
	`, teamID, userID)

	if err != nil {
		return fmt.Errorf("failed to add team member: %w", err)
	}

	return nil
}

// RemoveMember ends a member's membership of a team (soft: the row is kept as history)
func (r *TeamRepository) RemoveMember(ctx context.Context, teamID, userID string) error {
	// Ends the membership but keeps the row as inactive history.
	result, err := r.db.ExecContext(ctx, `
		UPDATE team_members
		SET is_active = false, deactivated_at = COALESCE(deactivated_at, CURRENT_TIMESTAMP)
		WHERE team_id = $1 AND user_id = $2 AND is_active
	`, teamID, userID)

	if err != nil {
		return fmt.Errorf("failed to remove team member: %w", err)
	}

	rowsAffected, err := result.RowsAffected()
	if err != nil {
		return fmt.Errorf("failed to get rows affected: %w", err)
	}

	if rowsAffected == 0 {
		return fmt.Errorf("team member not found: %s in team %s", userID, teamID)
	}

	return nil
}

// UpdateSupervisorChain updates the supervisor chain for a team
func (r *TeamRepository) UpdateSupervisorChain(ctx context.Context, teamID string, chain []*team.SupervisorLink) error {
	// Begin transaction
	tx, err := r.db.BeginTx(ctx, nil)
	if err != nil {
		return fmt.Errorf("failed to begin transaction: %w", err)
	}
	defer tx.Rollback()

	err = r.updateSupervisorChainTx(ctx, tx, teamID, chain)
	if err != nil {
		return err
	}

	// Commit transaction
	if err = tx.Commit(); err != nil {
		return fmt.Errorf("failed to commit transaction: %w", err)
	}

	return nil
}

// Helper methods

// scanTeams is a helper function to scan query results into teams
func (r *TeamRepository) scanTeams(ctx context.Context, rows *sql.Rows) ([]*team.Team, error) {
	var teams []*team.Team

	for rows.Next() {
		var t team.Team
		var teamLeadID sql.NullString
		var teamLeadName sql.NullString
		var cadence sql.NullString
		var distributionListEmail sql.NullString
		var healthCheckEnabled sql.NullBool
		var createdAt, updatedAt sql.NullTime
		var deactivatedAt sql.NullTime

		err := rows.Scan(
			&t.ID,
			&t.Name,
			&teamLeadID,
			&cadence,
			&createdAt,
			&updatedAt,
			&distributionListEmail,
			&healthCheckEnabled,
			&teamLeadName,
			&t.IsActive,
			&deactivatedAt,
		)
		if err != nil {
			return nil, fmt.Errorf("failed to scan team: %w", err)
		}

		// Handle NULL fields
		if teamLeadID.Valid {
			t.TeamLeadID = &teamLeadID.String
		}
		if teamLeadName.Valid {
			t.TeamLeadName = &teamLeadName.String
		}
		if cadence.Valid {
			t.Cadence = cadence.String
		} else {
			t.Cadence = "monthly"
		}
		if distributionListEmail.Valid {
			t.DistributionListEmail = &distributionListEmail.String
		}
		// NOT NULL in the schema; treat an unexpected NULL as participating,
		// matching the column default.
		t.HealthCheckEnabled = !healthCheckEnabled.Valid || healthCheckEnabled.Bool
		if createdAt.Valid {
			t.CreatedAt = createdAt.Time
		}
		if updatedAt.Valid {
			t.UpdatedAt = updatedAt.Time
		}

		if deactivatedAt.Valid {
			d := deactivatedAt.Time
			t.DeactivatedAt = &d
		}

		// Fetch team members
		members, err := r.FindTeamMembers(ctx, t.ID)
		if err != nil {
			return nil, err
		}
		t.Members = members
		t.MemberCount = len(members)

		// Fetch supervisor chain
		supervisorChain, err := r.FindSupervisorChain(ctx, t.ID)
		if err != nil {
			return nil, err
		}
		// Convert []*SupervisorLink to []SupervisorLink
		t.SupervisorChain = make([]team.SupervisorLink, len(supervisorChain))
		for i, link := range supervisorChain {
			t.SupervisorChain[i] = *link
		}

		// Fetch tags
		tags, err := r.fetchTags(ctx, t.ID)
		if err != nil {
			return nil, err
		}
		t.Tags = tags

		teams = append(teams, &t)
	}

	if err := rows.Err(); err != nil {
		return nil, fmt.Errorf("rows error: %w", err)
	}

	return teams, nil
}

// fetchTags is a helper function to get team tags
func (r *TeamRepository) fetchTags(ctx context.Context, teamID string) ([]string, error) {
	// For now, return empty slice since there's no team_tags table in the schema
	// This can be implemented later if needed
	return []string{}, nil
}

// addMemberTx adds a member within a transaction
func (r *TeamRepository) addMemberTx(ctx context.Context, tx *sql.Tx, teamID, userID string) error {
	_, err := tx.ExecContext(ctx, `
		INSERT INTO team_members (team_id, user_id)
		VALUES ($1, $2)
		ON CONFLICT (team_id, user_id) DO UPDATE
			SET is_active = true, deactivated_at = NULL, team_role = 'member'
			WHERE team_members.is_active = false
	`, teamID, userID)

	if err != nil {
		return fmt.Errorf("failed to add team member: %w", err)
	}

	return nil
}

// updateSupervisorChainTx updates supervisor chain within a transaction
func (r *TeamRepository) updateSupervisorChainTx(ctx context.Context, tx *sql.Tx, teamID string, chain []*team.SupervisorLink) error {
	// Delete existing supervisors
	_, err := tx.ExecContext(ctx, "DELETE FROM team_supervisors WHERE team_id = $1", teamID)
	if err != nil {
		return fmt.Errorf("failed to delete team supervisors: %w", err)
	}

	// Insert new supervisors (positions are 1-based per DB constraint)
	for i, supervisor := range chain {
		_, err = tx.ExecContext(ctx, `
			INSERT INTO team_supervisors (team_id, user_id, hierarchy_level_id, position)
			VALUES ($1, $2, $3, $4)
		`, teamID, supervisor.UserID, supervisor.LevelID, i+1)
		if err != nil {
			return fmt.Errorf("failed to save team supervisor: %w", err)
		}
	}

	return nil
}
