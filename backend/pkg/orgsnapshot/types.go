// Package orgsnapshot defines the provider-neutral organization snapshot contract.
package orgsnapshot

import "time"

// ContractVersion is the legacy snapshot contract version.
const ContractVersion = "1.0"

// ContractVersionV11 adds the optional user field podiqRole. Both versions are
// accepted during rollout; see SupportedContractVersion.
const ContractVersionV11 = "1.1"

// ContractVersionV12 adds the optional membership field role, the person's
// role in that one team. Versions 1.0, 1.1 and 1.2 are all accepted.
const ContractVersionV12 = "1.2"

// SupportedContractVersion reports whether v is a contract version THC accepts.
func SupportedContractVersion(v string) bool {
	return v == ContractVersion || v == ContractVersionV11 || v == ContractVersionV12
}

// SupportsPodIQRole reports whether v may carry users[].podiqRole (1.1 and later).
func SupportsPodIQRole(v string) bool {
	return v == ContractVersionV11 || v == ContractVersionV12
}

// SupportsMembershipRole reports whether v may carry memberships[].role (1.2 only).
func SupportsMembershipRole(v string) bool {
	return v == ContractVersionV12
}

// PodIQ roles a v1.1 user may carry in podiqRole. PodIQ has already resolved
// multi-role precedence, so THC only maps the value it receives.
const (
	PodIQRoleL2        = "L2"
	PodIQRoleL1        = "L1"
	PodIQRoleDeveloper = "Developer"
)

// ValidPodIQRole reports whether role is one of the accepted podiqRole values.
func ValidPodIQRole(role string) bool {
	switch role {
	case PodIQRoleL2, PodIQRoleL1, PodIQRoleDeveloper:
		return true
	}
	return false
}

// Team roles THC stores on team_members.team_role. Only an L1 membership role
// makes a person a team lead, and only an L2 role makes them a pod manager.
const (
	TeamRoleLead    = "lead"
	TeamRoleMember  = "member"
	TeamRoleManager = "manager"
)

// TeamRoleForMembershipRole maps a membership role (L2, L1, Developer) to the
// stored team role. L1 is lead, L2 is manager, and nil or Developer is a plain
// member: leadership is never inferred from a global rank.
func TeamRoleForMembershipRole(role *string) string {
	if role == nil {
		return TeamRoleMember
	}
	switch *role {
	case PodIQRoleL1:
		return TeamRoleLead
	case PodIQRoleL2:
		return TeamRoleManager
	}
	return TeamRoleMember
}

// Snapshot types.
const (
	TypeComplete = "COMPLETE"
	TypePartial  = "PARTIAL"
)

// User represents a person from an external organization data source.
type User struct {
	ID               string  `json:"id"`
	Username         string  `json:"username"`
	DisplayName      string  `json:"displayName"`
	Email            string  `json:"email"`
	HierarchyLevelID string  `json:"hierarchyLevelId"`
	ReportsToID      *string `json:"reportsToId,omitempty"` // Nil identifies a root user with no manager.
	// PodIQRole is the optional contract v1.1 role: "L2", "L1" or "Developer".
	// Nil (omitted or null) means the user keeps legacy level handling.
	PodIQRole *string `json:"podiqRole,omitempty"`
}

// Team represents a team from an external organization data source.
type Team struct {
	ID                 string  `json:"id"`
	Name               string  `json:"name"`
	TeamLeadID         *string `json:"teamLeadId,omitempty"`         // Omitted preserves the existing THC-managed value.
	HealthCheckEnabled *bool   `json:"healthCheckEnabled,omitempty"` // tri-state: true=enabled, false=disabled, nil=not supplied.
}

// Membership associates a user with a team.
type Membership struct {
	UserID string `json:"userId"`
	TeamID string `json:"teamId"`
	// Role is the optional contract v1.2 role in this team only: "L2", "L1" or
	// "Developer". Nil (omitted or null) means plain member.
	Role *string `json:"role,omitempty"`
}

// Snapshot is a complete provider organization snapshot.
type Snapshot struct {
	ContractVersion string    `json:"contractVersion"`
	GeneratedAt     time.Time `json:"generatedAt"`
	// SnapshotType is "COMPLETE" or "PARTIAL". Omitted means COMPLETE, which is
	// what contract v1.0 documents ("the snapshot is complete for its provider").
	// Only COMPLETE lets a sync deactivate records absent from the payload.
	SnapshotType string       `json:"snapshotType,omitempty"`
	Teams        []Team       `json:"teams"`
	Users        []User       `json:"users"`
	Memberships  []Membership `json:"memberships"`
}
