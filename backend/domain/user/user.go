package user

import (
	"context"
	"errors"
	"time"
)

// AuthType represents how a user authenticates
type AuthType string

const (
	AuthTypeLocal AuthType = "local"
	AuthTypeSSO   AuthType = "sso"
)

// User represents a user in the system
// This is an aggregate root in DDD terms
type User struct {
	ID               string    `json:"id"`
	Username         string    `json:"username"`
	Name             string    `json:"name"`
	Email            string    `json:"email,omitempty"`
	HierarchyLevelID string    `json:"hierarchyLevelId,omitempty"`
	ReportsTo        *string   `json:"reportsTo,omitempty"`
	TeamIDs          []string  `json:"teamIds"`
	IsAdmin          bool      `json:"isAdmin,omitempty"`
	PasswordHash     string    `json:"-"` // Never serialize to JSON
	AuthType         AuthType  `json:"authType,omitempty"`
	CreatedAt        time.Time `json:"createdAt,omitempty"`
	UpdatedAt        time.Time `json:"updatedAt,omitempty"`

	// IsActive is false for a soft-deactivated person. They are never deleted:
	// surveys, responses and action items keep pointing at them.
	IsActive      bool       `json:"isActive"`
	DeactivatedAt *time.Time `json:"deactivatedAt,omitempty"`
}

// ListFilter holds search/role filter criteria for paginated user listing.
type ListFilter struct {
	Search         string // matches username, full name, or email (case-insensitive substring)
	HierarchyLevel string // exact match on hierarchy_level_id, empty = no filter
	// Status limits the list to StatusActive or StatusInactive people. Empty
	// means everyone: inactive people stay listed and searchable by default.
	Status string
}

// Listing status filters.
const (
	StatusActive   = "active"
	StatusInactive = "inactive"
)

// ErrNotFound means no user has the requested ID. FindByID returns it (possibly
// wrapped) only for a confirmed miss; any other error is a lookup failure, so
// callers can tell "no such user" from "could not check".
var ErrNotFound = errors.New("user not found with provided ID")

// Repository defines the interface for user data access
type Repository interface {
	FindByID(ctx context.Context, id string) (*User, error)
	FindByUsername(ctx context.Context, username string) (*User, error)
	FindByEmail(ctx context.Context, email string) (*User, error)
	FindAll(ctx context.Context) ([]*User, error)
	FindByHierarchyLevel(ctx context.Context, levelID string) ([]*User, error)
	FindSubordinates(ctx context.Context, supervisorID string) ([]*User, error)
	FindSupervisorChainUp(ctx context.Context, userID string) ([]*User, error)
	// FindPage returns one page of users (deterministic order: username ASC)
	// matching filter, along with the total count matching that filter.
	FindPage(ctx context.Context, filter ListFilter, page, pageSize int) ([]*User, int, error)
	// FindAllLite returns minimal user data (no team IDs) for every user, for
	// dropdowns that need the full set without the cost of the full listing.
	FindAllLite(ctx context.Context) ([]*User, error)
	Save(ctx context.Context, user *User) error
	Update(ctx context.Context, user *User) error
	Delete(ctx context.Context, id string) error
	// Deactivate soft-deactivates a person: they are marked inactive and their
	// memberships end, but the row and everything that references it stay.
	// Deactivating someone already inactive is a no-op.
	Deactivate(ctx context.Context, id string) error
	// Additional methods for team membership
	FindTeamIDsForUser(ctx context.Context, userID string) ([]string, error)
	// FindTeamIDsForUsers is the batched form of FindTeamIDsForUser, for
	// callers that need every user's team memberships at once (e.g. the
	// admin users list) — one query instead of one round trip per user.
	// Users with no memberships are simply absent from the returned map.
	FindTeamIDsForUsers(ctx context.Context, userIDs []string) (map[string][]string, error)
	FindTeamsWhereUserIsLead(ctx context.Context, userID string) ([]string, error)
	// Password management
	UpdatePassword(ctx context.Context, userID string, hashedPassword string) error
}
