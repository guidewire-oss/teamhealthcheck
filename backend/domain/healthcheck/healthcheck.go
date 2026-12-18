package healthcheck

import (
	"context"
	"fmt"
)

// Survey type constants
const (
	SurveyTypeIndividual   = "individual"
	SurveyTypePostWorkshop = "post_workshop"
)

// HealthCheckResponse represents a single dimension response
type HealthCheckResponse struct {
	DimensionID string `json:"dimensionId"`
	Score       int    `json:"score"` // 1 = red, 2 = yellow, 3 = green
	Trend       string `json:"trend"` // improving, stable, declining
	Comment     string `json:"comment,omitempty"`
}

// HealthCheckSession represents a completed health check
// This is an aggregate root in DDD terms
type HealthCheckSession struct {
	ID               string                `json:"id"`
	TeamID           string                `json:"teamId"`
	UserID           string                `json:"userId"`
	Date             string                `json:"date"`
	AssessmentPeriod string                `json:"assessmentPeriod,omitempty"`
	SurveyType       string                `json:"surveyType,omitempty"`
	Responses        []HealthCheckResponse `json:"responses"`
	Completed        bool                  `json:"completed"`
}

// TeamHealthSummary represents aggregated health data for a team
type TeamHealthSummary struct {
	TeamID             string             `json:"teamId"`
	TeamName           string             `json:"teamName"`
	SubmissionCount    int                `json:"submissionCount"`
	OverallHealth      float64            `json:"overallHealth"`
	HasScore           bool               `json:"hasScore"`
	SubmittedAt        string             `json:"submittedAt,omitempty"`
	Dimensions         []DimensionSummary `json:"dimensions"`
	PostWorkshopStatus string             `json:"postWorkshopStatus,omitempty"`
	// HealthCheckEnabled is the team's current health-check opt-in
	// (teams.health_check_enabled). Nil means this response did not supply it.
	// Callers must not treat that as opted out. It does not depend on submissions.
	HealthCheckEnabled *bool `json:"healthCheckEnabled"`
}

// TeamSubmissionStatus represents the submission status of a team for an assessment period
type TeamSubmissionStatus struct {
	TeamID             string `json:"teamId"`
	AssessmentPeriod   string `json:"assessmentPeriod"`
	TotalMembers       int    `json:"totalMembers"`
	SubmittedMembers   int    `json:"submittedMembers"`
	AllSubmitted       bool   `json:"allSubmitted"`
	PostWorkshopExists bool   `json:"postWorkshopExists"`
}

// LatestSubmissionQuery scopes a lookup of a caller's submitted assessment periods for a
// given survey type:
//   - individual:    scoped to UserID only (a different user's submission never blocks).
//   - post_workshop: scoped to TeamID only (one workshop consensus per team).
type LatestSubmissionQuery struct {
	SurveyType string
	TeamID     string // required when SurveyType == SurveyTypePostWorkshop
	UserID     string // required when SurveyType == SurveyTypeIndividual
}

// DuplicateSubmissionError indicates a survey submission was rejected because the caller's
// scope (the user, for Individual Survey; the team, for Post-Workshop Survey) already has a
// completed submission for this exact survey type and assessment period -- one submission
// per (scope, survey type, period) is allowed. See CheckPeriodEligibility.
type DuplicateSubmissionError struct {
	SurveyType          string
	LastSubmittedPeriod string // user-facing label of the duplicated period, e.g. "H1 2026"
	// NextEligiblePeriod is the user-facing label (e.g. "H2 2026") the caller next becomes
	// eligible for, computed from every period already on record for this scope (see
	// NextEligiblePeriodAfter). It is empty when there is no later period to point to. The
	// survey experience never exposes day-level dates, so this label is what error messages
	// and API responses surface.
	NextEligiblePeriod string
}

func (e *DuplicateSubmissionError) Error() string {
	// A post-workshop survey belongs to the team, so another Team Lead can hit this error
	// without having submitted anything themselves: say "Your team", not "You".
	subject, possessive := "You have", "Your"
	if e.SurveyType == SurveyTypePostWorkshop {
		subject, possessive = "Your team has", "Your team's"
	}

	msg := fmt.Sprintf("%s already submitted the %s for %s.", subject, SurveyTypeLabel(e.SurveyType), e.LastSubmittedPeriod)
	if e.NextEligiblePeriod != "" {
		msg += fmt.Sprintf(" %s next eligible survey period is %s.", possessive, e.NextEligiblePeriod)
	}
	return msg
}

// SurveyTypeLabel renders a survey type constant as a user-facing label.
func SurveyTypeLabel(surveyType string) string {
	if surveyType == SurveyTypePostWorkshop {
		return "Post-Workshop Survey"
	}
	return "Individual Survey"
}

// NewDuplicateSubmissionError builds a DuplicateSubmissionError for a duplicate submission of
// duplicatedPeriod, given every period already submitted for this scope and survey type
// (submittedPeriods -- the persisted source of truth, not submitted dates).
func NewDuplicateSubmissionError(surveyType string, duplicatedPeriod string, submittedPeriods []string) *DuplicateSubmissionError {
	return &DuplicateSubmissionError{
		SurveyType:          surveyType,
		LastSubmittedPeriod: FormatPeriodForDisplay(duplicatedPeriod),
		NextEligiblePeriod:  NextEligiblePeriodAfter(duplicatedPeriod, submittedPeriods),
	}
}

// PeriodNotOpenError indicates a survey submission was rejected because the requested
// assessment period is not currently open for a brand-new submission -- it is either a
// future period that has not started yet, or one that has already ended. Unlike
// DuplicateSubmissionError, this is never about a duplicate: see CheckPeriodEligibility.
type PeriodNotOpenError struct {
	SurveyType string
	Period     string // user-facing H1/H2 label of the rejected period
	// Reason is either PeriodReasonFuture or PeriodReasonPast.
	Reason PeriodEligibilityReason
}

func (e *PeriodNotOpenError) Error() string {
	if e.Reason == PeriodReasonPast {
		return fmt.Sprintf("%s for %s is no longer open for new submissions.", SurveyTypeLabel(e.SurveyType), e.Period)
	}
	return fmt.Sprintf("%s for %s is not yet available.", SurveyTypeLabel(e.SurveyType), e.Period)
}

// NewPeriodNotOpenError builds a PeriodNotOpenError for period (rendered as a safe H1/H2
// label, never a quarter number).
func NewPeriodNotOpenError(surveyType string, period string, reason PeriodEligibilityReason) *PeriodNotOpenError {
	return &PeriodNotOpenError{
		SurveyType: surveyType,
		Period:     FormatPeriodForDisplay(period),
		Reason:     reason,
	}
}

// CodeParticipationDisabled is the machine-readable ErrorResponse.Code returned when a
// submission targets a team whose health_check_enabled flag is false.
const CodeParticipationDisabled = "participation_disabled"

// ParticipationDisabledError indicates a submission was rejected because the team has
// opted out of health checks. Enrollment is owned by PodIQ and arrives through the
// organization sync; THC only enforces it.
type ParticipationDisabledError struct {
	TeamID string
}

func (e *ParticipationDisabledError) Error() string {
	return "Health checks are not enabled for this team. Enrollment is managed in PodIQ."
}

// ParticipationLookupError means a team's enrollment could not be read, so a submission can
// neither be accepted nor rejected as opted out. It is an infrastructure failure, not a problem
// with the request, and is reported to the client as a server error.
type ParticipationLookupError struct {
	TeamID string
	Err    error
}

func (e *ParticipationLookupError) Error() string {
	return fmt.Sprintf("could not verify health check enrollment for team %q: %v", e.TeamID, e.Err)
}

func (e *ParticipationLookupError) Unwrap() error { return e.Err }

// ParticipationChecker reports whether a team currently participates in health checks.
// found is false when the team does not exist; callers keep their existing behavior then.
type ParticipationChecker interface {
	IsTeamHealthCheckEnabled(ctx context.Context, teamID string) (enabled bool, found bool, err error)
}

// DimensionSummary represents aggregated dimension health
type DimensionSummary struct {
	DimensionID   string  `json:"dimensionId"`
	AvgScore      float64 `json:"avgScore"`
	ResponseCount int     `json:"responseCount"`
}

// Repository defines the interface for health check data access
type Repository interface {
	FindByID(ctx context.Context, id string) (*HealthCheckSession, error)
	FindByTeamID(ctx context.Context, teamID string) ([]*HealthCheckSession, error)
	FindByUserID(ctx context.Context, userID string) ([]*HealthCheckSession, error)
	FindByAssessmentPeriod(ctx context.Context, period string) ([]*HealthCheckSession, error)
	Save(ctx context.Context, session *HealthCheckSession) error
	Delete(ctx context.Context, id string) error

	// Advanced queries for manager dashboard
	FindTeamHealthByManager(ctx context.Context, managerID string, assessmentPeriod string) ([]TeamHealthSummary, error)
	// FindPostWorkshopTeamHealthByManager counts only completed post-workshop
	// sessions. OverallHealth is set and HasScore is true only when that session
	// has at least one stored score. Missing dimension rows are omitted from the
	// average; they are not treated as zero.
	FindPostWorkshopTeamHealthByManager(ctx context.Context, managerID string, assessmentPeriod string) ([]TeamHealthSummary, error)
	FindAggregatedDimensionsByManager(ctx context.Context, managerID string, assessmentPeriod string) ([]DimensionSummary, error)
	// FindPostWorkshopRadarByManager returns equal-pod post-workshop radar
	// scores and the completed-workshop list. It does not fall back to
	// individual surveys. assessmentPeriod empty means every period, averaged
	// equally after the per-period pod average.
	FindPostWorkshopRadarByManager(ctx context.Context, managerID string, assessmentPeriod string) (PostWorkshopRadar, error)

	// Team submission status for post-workshop survey
	GetTeamSubmissionStatus(ctx context.Context, teamID string, assessmentPeriod string) (*TeamSubmissionStatus, error)

	// FindDistinctAssessmentPeriods returns the unique selectable (half-year) assessment periods from submitted sessions
	FindDistinctAssessmentPeriods(ctx context.Context) ([]string, error)

	// FindSubmittedPeriods returns the assessment-period labels of every completed submission
	// matching the given survey type and scope (TeamID for post_workshop, UserID for
	// individual). This is the persisted source of truth for period-level eligibility and
	// duplicate checks -- see CheckPeriodEligibility.
	FindSubmittedPeriods(ctx context.Context, query LatestSubmissionQuery) ([]string, error)
}
