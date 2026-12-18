package dto

// TeamHealthSummary represents aggregated health data for a team
type TeamHealthSummary struct {
	TeamID             string             `json:"teamId"`
	TeamName           string             `json:"teamName"`
	OverallHealth      float64            `json:"overallHealth"`
	HasScore           bool               `json:"hasScore"`
	SubmittedAt        string             `json:"submittedAt,omitempty"`
	SubmissionCount    int                `json:"submissionCount"`
	Dimensions         []DimensionSummary `json:"dimensions"`
	PostWorkshopStatus string             `json:"postWorkshopStatus,omitempty"`
	// HealthCheckEnabled is the team's current health-check opt-in
	// (teams.health_check_enabled). Nil means this response did not supply it.
	// Callers must not treat that as opted out. It does not depend on submissions.
	HealthCheckEnabled *bool `json:"healthCheckEnabled"`
} //@name TeamHealthSummary

// DimensionSummary represents aggregated health for a single dimension
type DimensionSummary struct {
	DimensionID   string  `json:"dimensionId"`
	AvgScore      float64 `json:"avgScore"`
	ResponseCount int     `json:"responseCount"`
} //@name DimensionSummary

// ManagerTeamsHealthResponse represents the response for manager's teams health
type ManagerTeamsHealthResponse struct {
	ManagerID        string              `json:"managerId"`
	Teams            []TeamHealthSummary `json:"teams"`
	TotalTeams       int                 `json:"totalTeams"`
	AssessmentPeriod string              `json:"assessmentPeriod,omitempty"`
} //@name ManagerTeamsHealthResponse

// RadarCompletedPod is a pod with a completed post-workshop session in one period.
type RadarCompletedPod struct {
	TeamID   string `json:"teamId"`
	TeamName string `json:"teamName"`
	HasScore bool   `json:"hasScore"`
} //@name RadarCompletedPod

// RadarPeriodGroup is the completion list for one assessment period.
type RadarPeriodGroup struct {
	Period string              `json:"period"`
	Pods   []RadarCompletedPod `json:"pods"`
} //@name RadarPeriodGroup

// DuplicateWorkshop reports multiple completed post-workshop sessions for one pod and period.
type DuplicateWorkshop struct {
	TeamID       string `json:"teamId"`
	TeamName     string `json:"teamName"`
	Period       string `json:"period"`
	SessionCount int    `json:"sessionCount"`
} //@name DuplicateWorkshop

// ManagerRadarResponse represents aggregated radar chart data for manager.
// CompletedPeriods and DuplicateWorkshops are set only for the post-workshop scope.
// The array fields are always present. A period with no completed workshops is
// "dimensions": [], "completedPeriods": [], and "duplicateWorkshops": [], never null or omitted.
type ManagerRadarResponse struct {
	ManagerID          string              `json:"managerId"`
	Dimensions         []DimensionSummary  `json:"dimensions"`
	AssessmentPeriod   string              `json:"assessmentPeriod,omitempty"`
	CompletedPeriods   []RadarPeriodGroup  `json:"completedPeriods"`
	DuplicateWorkshops []DuplicateWorkshop `json:"duplicateWorkshops"`
} //@name ManagerRadarResponse

// EmptyRadarArrays replaces nil slices so encoding/json writes [] rather than null.
func (r ManagerRadarResponse) EmptyRadarArrays() ManagerRadarResponse {
	if r.Dimensions == nil {
		r.Dimensions = []DimensionSummary{}
	}
	if r.CompletedPeriods == nil {
		r.CompletedPeriods = []RadarPeriodGroup{}
	}
	for i := range r.CompletedPeriods {
		if r.CompletedPeriods[i].Pods == nil {
			r.CompletedPeriods[i].Pods = []RadarCompletedPod{}
		}
	}
	if r.DuplicateWorkshops == nil {
		r.DuplicateWorkshops = []DuplicateWorkshop{}
	}
	return r
}

// ManagerTrendsResponse represents trend data for manager's teams
type ManagerTrendsResponse struct {
	ManagerID  string                  `json:"managerId"`
	Periods    []string                `json:"periods"`
	Dimensions []ManagerDimensionTrend `json:"dimensions"`
} //@name ManagerTrendsResponse

// ManagerDimensionTrend represents trend scores for a dimension across periods
type ManagerDimensionTrend struct {
	DimensionID string    `json:"dimensionId"`
	Scores      []float64 `json:"scores"` // matches periods array order
} //@name ManagerDimensionTrend

// SubordinateDTO represents a user in the subordinate tree
type SubordinateDTO struct {
	ID               string   `json:"id"`
	Username         string   `json:"username"`
	Name             string   `json:"name"`
	HierarchyLevelID string   `json:"hierarchyLevelId"`
	ReportsTo        string   `json:"reportsTo,omitempty"`
	TeamIDs          []string `json:"teamIds"`
} //@name SubordinateDTO

// SubordinatesResponse represents the response for a manager's subordinate tree
type SubordinatesResponse struct {
	ManagerID    string           `json:"managerId"`
	Subordinates []SubordinateDTO `json:"subordinates"`
} //@name SubordinatesResponse
