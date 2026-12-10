package services_test

import (
	"context"
	"strings"
	"testing"
	"time"

	"github.com/agopalakrishnan/teams360/backend/application/services"
	"github.com/agopalakrishnan/teams360/backend/domain/orgprovider"
	"github.com/agopalakrishnan/teams360/backend/pkg/orgsnapshot"
)

func strPtr(s string) *string { return &s }
func boolPtr(b bool) *bool    { return &b }

// knownLevels mirrors the levels seeded by migration 000009.
func knownLevels() map[string]bool {
	return map[string]bool{
		"level-1": true, "level-2": true, "level-3": true,
		"level-4": true, "level-5": true, "level-admin": true,
	}
}

func user(id, username, level string, reportsTo *string) orgsnapshot.User {
	return orgsnapshot.User{
		ID:               id,
		Username:         username,
		DisplayName:      username,
		Email:            username + "@example.com",
		HierarchyLevelID: level,
		ReportsToID:      reportsTo,
	}
}

func baseSnapshot(users []orgsnapshot.User, teams []orgsnapshot.Team, m []orgsnapshot.Membership) *orgsnapshot.Snapshot {
	return &orgsnapshot.Snapshot{
		ContractVersion: orgsnapshot.ContractVersion,
		GeneratedAt:     time.Date(2026, 8, 31, 5, 4, 48, 0, time.UTC),
		Users:           users,
		Teams:           teams,
		Memberships:     m,
	}
}

func TestFilterSnapshotKeepsACleanSnapshotIntact(t *testing.T) {
	in := baseSnapshot(
		[]orgsnapshot.User{
			user("u1", "alice", "level-3", nil),
			user("u2", "bob", "level-5", strPtr("u1")),
		},
		[]orgsnapshot.Team{{ID: "t1", Name: "Alcatraz", TeamLeadID: strPtr("u1"), HealthCheckEnabled: boolPtr(false)}},
		[]orgsnapshot.Membership{{UserID: "u1", TeamID: "t1"}, {UserID: "u2", TeamID: "t1"}},
	)

	got, err := services.FilterSnapshot(in, knownLevels())
	if err != nil {
		t.Fatalf("unexpected error: %v", err)
	}

	if len(got.SkippedUsers) != 0 {
		t.Errorf("SkippedUsers = %d, want 0", len(got.SkippedUsers))
	}
	if len(got.Snapshot.Users) != 2 || len(got.Snapshot.Teams) != 1 || len(got.Snapshot.Memberships) != 2 {
		t.Errorf("got %d users, %d teams, %d memberships; want 2/1/2",
			len(got.Snapshot.Users), len(got.Snapshot.Teams), len(got.Snapshot.Memberships))
	}
	if got.Snapshot.Teams[0].TeamLeadID == nil || *got.Snapshot.Teams[0].TeamLeadID != "u1" {
		t.Error("a valid team lead was cleared")
	}
	if err := got.Snapshot.ValidationError(); err != nil {
		t.Errorf("filtered snapshot failed validation: %v", err)
	}
}

func TestFilterSnapshotSkipsUsersWithUnusableLevels(t *testing.T) {
	in := baseSnapshot(
		[]orgsnapshot.User{
			user("u1", "alice", "level-3", nil),
			user("blank", "e2euser", "", nil),   // e2e-* accounts arrive with no level
			user("exec", "ceo", "level-0", nil), // level not configured in THC
		},
		[]orgsnapshot.Team{{ID: "t1", Name: "Alcatraz"}},
		[]orgsnapshot.Membership{{UserID: "u1", TeamID: "t1"}},
	)

	got, err := services.FilterSnapshot(in, knownLevels())
	if err != nil {
		t.Fatalf("unexpected error: %v", err)
	}

	if len(got.Snapshot.Users) != 1 || got.Snapshot.Users[0].ID != "u1" {
		t.Fatalf("importable users = %+v, want only u1", got.Snapshot.Users)
	}
	if len(got.SkippedUsers) != 2 {
		t.Fatalf("SkippedUsers = %d, want 2", len(got.SkippedUsers))
	}

	reasons := map[string]string{}
	for _, s := range got.SkippedUsers {
		reasons[s.UserID] = s.Reason
	}
	if reasons["blank"] != orgprovider.SkipReasonMissingLevel {
		t.Errorf("blank-level reason = %q, want %q", reasons["blank"], orgprovider.SkipReasonMissingLevel)
	}
	if reasons["exec"] != orgprovider.SkipReasonUnknownLevel {
		t.Errorf("unknown-level reason = %q, want %q", reasons["exec"], orgprovider.SkipReasonUnknownLevel)
	}

	// Skipped users must be protected from the membership replace, otherwise
	// skipping them would strip their existing team rows.
	preserved := map[string]bool{}
	for _, id := range got.PreservedMemberUserIDs {
		preserved[id] = true
	}
	if !preserved["blank"] || !preserved["exec"] {
		t.Errorf("PreservedMemberUserIDs = %v, want both skipped users", got.PreservedMemberUserIDs)
	}

	if err := got.Snapshot.ValidationError(); err != nil {
		t.Errorf("filtered snapshot failed validation: %v", err)
	}
}

func TestFilterSnapshotClearsUnresolvableManagerLinks(t *testing.T) {
	in := baseSnapshot(
		[]orgsnapshot.User{
			user("u1", "alice", "level-5", strPtr("exec")), // manager is skipped
			user("u2", "bob", "level-5", strPtr("ghost")),  // manager absent from the payload
			user("exec", "ceo", "level-0", nil),
		},
		[]orgsnapshot.Team{{ID: "t1", Name: "Alcatraz"}},
		[]orgsnapshot.Membership{},
	)

	got, err := services.FilterSnapshot(in, knownLevels())
	if err != nil {
		t.Fatalf("unexpected error: %v", err)
	}

	if got.ClearedManagers != 2 {
		t.Errorf("ClearedManagers = %d, want 2", got.ClearedManagers)
	}
	for _, u := range got.Snapshot.Users {
		if u.ReportsToID != nil {
			t.Errorf("user %s kept an unresolvable manager %q", u.ID, *u.ReportsToID)
		}
		if !got.PreserveReportsToUserIDs[u.ID] {
			t.Errorf("user %s should be marked so its existing manager is preserved", u.ID)
		}
	}
	if err := got.Snapshot.ValidationError(); err != nil {
		t.Errorf("filtered snapshot failed validation: %v", err)
	}
}

// A membership the filter drops never reaches Validate, so its role must be
// checked here: otherwise an invalid role is accepted along with the rest.
func TestFilterSnapshotChecksTheRoleOfMembershipsItDrops(t *testing.T) {
	skipped := user("exec", "ceo", "level-0", nil) // unknown level: skipped, so its memberships are dropped
	good := user("u1", "alice", "level-5", nil)
	teams := []orgsnapshot.Team{{ID: "t1", Name: "Alcatraz"}}

	cases := []struct {
		name        string
		version     string
		memberships []orgsnapshot.Membership
		wantErr     bool
	}{
		{"role on a skipped user, version too old", orgsnapshot.ContractVersionV11,
			[]orgsnapshot.Membership{{UserID: "u1", TeamID: "t1"}, {UserID: "exec", TeamID: "t1", Role: strPtr("L1")}}, true},
		{"invalid role on a skipped user", orgsnapshot.ContractVersionV12,
			[]orgsnapshot.Membership{{UserID: "u1", TeamID: "t1"}, {UserID: "exec", TeamID: "t1", Role: strPtr("Boss")}}, true},
		{"invalid role on an unknown team", orgsnapshot.ContractVersionV12,
			[]orgsnapshot.Membership{{UserID: "u1", TeamID: "t1"}, {UserID: "u1", TeamID: "ghost", Role: strPtr("Boss")}}, true},
		{"invalid role on a duplicate membership", orgsnapshot.ContractVersionV12,
			[]orgsnapshot.Membership{{UserID: "u1", TeamID: "t1"}, {UserID: "u1", TeamID: "t1", Role: strPtr("Boss")}}, true},
		{"valid role on a skipped user is still just dropped", orgsnapshot.ContractVersionV12,
			[]orgsnapshot.Membership{{UserID: "u1", TeamID: "t1"}, {UserID: "exec", TeamID: "t1", Role: strPtr("L1")}}, false},
		{"no role on a skipped user is still just dropped", orgsnapshot.ContractVersionV11,
			[]orgsnapshot.Membership{{UserID: "u1", TeamID: "t1"}, {UserID: "exec", TeamID: "t1"}}, false},
	}
	for _, tc := range cases {
		t.Run(tc.name, func(t *testing.T) {
			in := baseSnapshot([]orgsnapshot.User{good, skipped}, teams, tc.memberships)
			in.ContractVersion = tc.version
			got, err := services.FilterSnapshot(in, knownLevels())
			if tc.wantErr {
				if err == nil || !strings.Contains(err.Error(), "membership role") {
					t.Fatalf("err = %v, want a membership role error", err)
				}
				return
			}
			if err != nil {
				t.Fatalf("unexpected error: %v", err)
			}
			if got.DroppedMemberships != 1 {
				t.Errorf("DroppedMemberships = %d, want 1", got.DroppedMemberships)
			}
		})
	}
}

func TestFilterSnapshotDropsUnusableMemberships(t *testing.T) {
	in := baseSnapshot(
		[]orgsnapshot.User{
			user("u1", "alice", "level-5", nil),
			user("exec", "ceo", "level-0", nil),
		},
		[]orgsnapshot.Team{{ID: "t1", Name: "Alcatraz"}},
		[]orgsnapshot.Membership{
			{UserID: "u1", TeamID: "t1"},
			{UserID: "exec", TeamID: "t1"},  // user skipped
			{UserID: "u1", TeamID: "ghost"}, // team not in the snapshot
			{UserID: "u1", TeamID: "t1"},    // duplicate
		},
	)

	got, err := services.FilterSnapshot(in, knownLevels())
	if err != nil {
		t.Fatalf("unexpected error: %v", err)
	}

	if len(got.Snapshot.Memberships) != 1 {
		t.Fatalf("memberships = %+v, want exactly one", got.Snapshot.Memberships)
	}
	if got.DroppedMemberships != 2 {
		t.Errorf("DroppedMemberships = %d, want 2", got.DroppedMemberships)
	}
	if got.DuplicateMemberships != 1 {
		t.Errorf("DuplicateMemberships = %d, want 1", got.DuplicateMemberships)
	}
	if err := got.Snapshot.ValidationError(); err != nil {
		t.Errorf("filtered snapshot failed validation: %v", err)
	}
}

func TestFilterSnapshotClearsUnusableTeamLeads(t *testing.T) {
	in := baseSnapshot(
		[]orgsnapshot.User{
			user("u1", "alice", "level-5", nil),
			user("exec", "ceo", "level-0", nil),
		},
		[]orgsnapshot.Team{
			{ID: "t1", Name: "Skipped lead", TeamLeadID: strPtr("exec")},
			{ID: "t2", Name: "Lead is not a member", TeamLeadID: strPtr("u1")},
			{ID: "t3", Name: "Lead is a member", TeamLeadID: strPtr("u1")},
		},
		[]orgsnapshot.Membership{{UserID: "u1", TeamID: "t3"}},
	)

	got, err := services.FilterSnapshot(in, knownLevels())
	if err != nil {
		t.Fatalf("unexpected error: %v", err)
	}

	leads := map[string]*string{}
	for _, tm := range got.Snapshot.Teams {
		leads[tm.ID] = tm.TeamLeadID
	}
	if leads["t1"] != nil {
		t.Error("t1 kept a lead that could not be imported")
	}
	if leads["t2"] != nil {
		t.Error("t2 kept a lead who is not a member of the team")
	}
	if leads["t3"] == nil || *leads["t3"] != "u1" {
		t.Error("t3 lost a valid lead")
	}
	if got.ClearedTeamLeads != 2 {
		t.Errorf("ClearedTeamLeads = %d, want 2", got.ClearedTeamLeads)
	}
	if err := got.Snapshot.ValidationError(); err != nil {
		t.Errorf("filtered snapshot failed validation: %v", err)
	}
}

func TestFilterSnapshotPreservesTriStateHealthCheckFlag(t *testing.T) {
	in := baseSnapshot(
		[]orgsnapshot.User{user("u1", "alice", "level-5", nil)},
		[]orgsnapshot.Team{
			{ID: "t1", Name: "Off", HealthCheckEnabled: boolPtr(false)},
			{ID: "t2", Name: "On", HealthCheckEnabled: boolPtr(true)},
			{ID: "t3", Name: "Unspecified"},
		},
		nil,
	)

	got, err := services.FilterSnapshot(in, knownLevels())
	if err != nil {
		t.Fatalf("unexpected error: %v", err)
	}

	flags := map[string]*bool{}
	for _, tm := range got.Snapshot.Teams {
		flags[tm.ID] = tm.HealthCheckEnabled
	}
	if flags["t1"] == nil || *flags["t1"] {
		t.Error("explicit false was not preserved")
	}
	if flags["t2"] == nil || !*flags["t2"] {
		t.Error("explicit true was not preserved")
	}
	if flags["t3"] != nil {
		t.Error("omitted flag must stay nil so persistence preserves the existing value")
	}
}

func TestFilterSnapshotDoesNotMutateItsInput(t *testing.T) {
	in := baseSnapshot(
		[]orgsnapshot.User{user("u1", "alice", "level-5", strPtr("ghost"))},
		[]orgsnapshot.Team{{ID: "t1", Name: "Alcatraz", TeamLeadID: strPtr("ghost")}},
		nil,
	)

	if _, err := services.FilterSnapshot(in, knownLevels()); err != nil {
		t.Fatalf("unexpected error: %v", err)
	}

	if in.Users[0].ReportsToID == nil {
		t.Error("the caller's user slice was mutated")
	}
	if in.Teams[0].TeamLeadID == nil {
		t.Error("the caller's team slice was mutated")
	}
}

func TestFilterSnapshotHandlesNil(t *testing.T) {
	got, err := services.FilterSnapshot(nil, knownLevels())
	if err != nil {
		t.Fatalf("unexpected error: %v", err)
	}

	if got.Snapshot != nil {
		t.Error("nil input should not produce a snapshot")
	}
	if got.PreserveReportsToUserIDs == nil {
		t.Error("PreserveReportsToUserIDs should always be usable")
	}
}

func TestFilterSnapshotRejectsDuplicateUserIDWhenOneCopyIsSkipped(t *testing.T) {
	// Two entries share id "u1": one has an unusable level and would be
	// skipped, the other is importable. Without a raw-identity check, the
	// filtered snapshot would keep only the importable copy, so
	// orgsnapshot.Validate would never see the clash.
	in := baseSnapshot(
		[]orgsnapshot.User{
			user("u1", "alice", "", nil),
			user("u1", "alice2", "level-3", nil),
		},
		[]orgsnapshot.Team{{ID: "t1", Name: "Alcatraz"}},
		nil,
	)

	_, err := services.FilterSnapshot(in, knownLevels())
	if err == nil {
		t.Fatal("expected an error for a duplicate user id, got nil")
	}
}

func TestFilterSnapshotRejectsDuplicateUserIDWhenBothAreImportable(t *testing.T) {
	in := baseSnapshot(
		[]orgsnapshot.User{
			user("u1", "alice", "level-3", nil),
			user("u1", "alice2", "level-5", nil),
		},
		[]orgsnapshot.Team{{ID: "t1", Name: "Alcatraz"}},
		nil,
	)

	_, err := services.FilterSnapshot(in, knownLevels())
	if err == nil {
		t.Fatal("expected an error for a duplicate user id, got nil")
	}
}

// The filter must never turn a contract-invalid payload into a valid one:
// whatever it repairs, orgsnapshot.Validate has to see the original breach.

func validateFiltered(t *testing.T, in *orgsnapshot.Snapshot) error {
	t.Helper()
	got, err := services.FilterSnapshot(in, knownLevels())
	if err != nil {
		t.Fatalf("FilterSnapshot: %v", err)
	}
	return got.Snapshot.ValidationError()
}

func TestFilterSnapshotRejectsEmptyUserIDAlongsideAValidUser(t *testing.T) {
	cases := map[string]orgsnapshot.User{
		"importable level":   user("", "ghost", "level-3", nil),
		"missing level":      user("", "ghost", "", nil),
		"level THC lacks":    user("", "ghost", "level-unknown", nil),
		"valid level, no id": user("", "ghost", "level-5", nil),
	}
	for name, bad := range cases {
		t.Run(name, func(t *testing.T) {
			snap := baseSnapshot(
				[]orgsnapshot.User{user("u1", "alice", "level-3", nil), bad},
				[]orgsnapshot.Team{{ID: "t1", Name: "Alcatraz"}},
				[]orgsnapshot.Membership{{UserID: "u1", TeamID: "t1"}},
			)
			if err := validateFiltered(t, snap); err == nil {
				t.Fatal("a record with an empty user id must reject the snapshot even though u1 is valid")
			}
		})
	}
}

func TestFilterSnapshotDoesNotRepairAnEmptyReportsToID(t *testing.T) {
	snap := baseSnapshot(
		[]orgsnapshot.User{user("u1", "alice", "level-3", nil), user("u2", "bob", "level-3", strPtr(""))},
		[]orgsnapshot.Team{{ID: "t1", Name: "Alcatraz"}},
		[]orgsnapshot.Membership{{UserID: "u1", TeamID: "t1"}, {UserID: "u2", TeamID: "t1"}},
	)

	got, err := services.FilterSnapshot(snap, knownLevels())
	if err != nil {
		t.Fatal(err)
	}
	if got.ClearedManagers != 0 || got.PreserveReportsToUserIDs["u2"] {
		t.Fatalf("an empty reportsToId must not be treated as a repairable dangling manager: %+v", got)
	}
	if rt := got.Snapshot.Users[1].ReportsToID; rt == nil || *rt != "" {
		t.Fatalf("the explicit empty value must be preserved for validation, got %v", rt)
	}
	if err := got.Snapshot.ValidationError(); err == nil {
		t.Fatal("an empty reportsToId must fail validation")
	}
}

func TestFilterSnapshotStillRepairsADanglingNonEmptyReportsToID(t *testing.T) {
	snap := baseSnapshot(
		[]orgsnapshot.User{user("u1", "alice", "level-3", strPtr("ghost"))},
		[]orgsnapshot.Team{{ID: "t1", Name: "Alcatraz"}},
		[]orgsnapshot.Membership{{UserID: "u1", TeamID: "t1"}},
	)
	got, _ := services.FilterSnapshot(snap, knownLevels())
	if got.ClearedManagers != 1 || !got.PreserveReportsToUserIDs["u1"] {
		t.Fatalf("a genuinely unresolvable manager is still cleared and preserved: %+v", got)
	}
}

func TestFilterSnapshotDoesNotRepairAnEmptyTeamLeadID(t *testing.T) {
	snap := baseSnapshot(
		[]orgsnapshot.User{user("u1", "alice", "level-3", nil)},
		[]orgsnapshot.Team{{ID: "t1", Name: "Alcatraz", TeamLeadID: strPtr("")}},
		[]orgsnapshot.Membership{{UserID: "u1", TeamID: "t1"}},
	)

	got, err := services.FilterSnapshot(snap, knownLevels())
	if err != nil {
		t.Fatal(err)
	}
	if got.ClearedTeamLeads != 0 {
		t.Fatalf("an empty teamLeadId must not be counted as a cleared lead: %+v", got)
	}
	if lead := got.Snapshot.Teams[0].TeamLeadID; lead == nil || *lead != "" {
		t.Fatalf("the explicit empty value must be preserved for validation, got %v", lead)
	}
	if err := got.Snapshot.ValidationError(); err == nil {
		t.Fatal("an empty teamLeadId must fail validation")
	}
}

func TestFilterSnapshotKeepsOmittedTeamLeadAsPreserve(t *testing.T) {
	snap := baseSnapshot(
		[]orgsnapshot.User{user("u1", "alice", "level-3", nil)},
		[]orgsnapshot.Team{{ID: "t1", Name: "Alcatraz"}}, // omitted => preserve existing
		[]orgsnapshot.Membership{{UserID: "u1", TeamID: "t1"}},
	)
	got, _ := services.FilterSnapshot(snap, knownLevels())
	if got.Snapshot.Teams[0].TeamLeadID != nil {
		t.Fatal("an omitted teamLeadId must stay nil (preserve)")
	}
	if err := got.Snapshot.ValidationError(); err != nil {
		t.Fatalf("omitted lead is valid: %v", err)
	}
}

// End to end: an invalid snapshot is rejected by Sync and nothing reaches
// persistence, so no fallback value (previous manager or lead) is written.
type invalidSnapshotFetcher struct{ snap *orgsnapshot.Snapshot }

func (f invalidSnapshotFetcher) FetchSnapshot(context.Context) (*orgsnapshot.Snapshot, error) {
	return f.snap, nil
}

func TestSyncRejectsContractInvalidSnapshotsWithoutPersisting(t *testing.T) {
	invalid := map[string]*orgsnapshot.Snapshot{
		"empty user id next to a valid user": baseSnapshot(
			[]orgsnapshot.User{user("u1", "alice", "level-3", nil), user("", "ghost", "level-unknown", nil)},
			[]orgsnapshot.Team{{ID: "t1", Name: "Alcatraz"}},
			[]orgsnapshot.Membership{{UserID: "u1", TeamID: "t1"}}),
		"empty reportsToId": baseSnapshot(
			[]orgsnapshot.User{user("u1", "alice", "level-3", strPtr(""))},
			[]orgsnapshot.Team{{ID: "t1", Name: "Alcatraz"}},
			[]orgsnapshot.Membership{{UserID: "u1", TeamID: "t1"}}),
		"empty teamLeadId": baseSnapshot(
			[]orgsnapshot.User{user("u1", "alice", "level-3", nil)},
			[]orgsnapshot.Team{{ID: "t1", Name: "Alcatraz", TeamLeadID: strPtr("")}},
			[]orgsnapshot.Membership{{UserID: "u1", TeamID: "t1"}}),
	}
	for name, snap := range invalid {
		t.Run(name, func(t *testing.T) {
			repo := &holdingRepo{}
			service := services.NewOrganizationSyncService(repo, invalidSnapshotFetcher{snap}, nil, nil)

			if _, err := service.Sync(context.Background()); err == nil {
				t.Fatal("expected the contract-invalid snapshot to be rejected")
			}
			if repo.calls != 0 {
				t.Fatalf("nothing may be persisted for a rejected snapshot, ApplySnapshot ran %d time(s)", repo.calls)
			}
		})
	}
}

func TestFilterSnapshotKeepsRoleMappedUserWithUnknownProviderLevel(t *testing.T) {
	roleUser := user("u1", "alice", "level-6", nil)
	roleUser.PodIQRole = strPtr("L1")
	legacyUser := user("u2", "bob", "level-6", nil)
	invalidRole := user("u3", "carol", "level-6", nil)
	invalidRole.PodIQRole = strPtr("Manager")

	in := baseSnapshot(
		[]orgsnapshot.User{roleUser, legacyUser, invalidRole},
		[]orgsnapshot.Team{{ID: "t1", Name: "Alcatraz"}},
		[]orgsnapshot.Membership{},
	)
	in.ContractVersion = orgsnapshot.ContractVersionV11

	got, err := services.FilterSnapshot(in, knownLevels())
	if err != nil {
		t.Fatalf("unexpected error: %v", err)
	}
	if len(got.Snapshot.Users) != 2 || got.Snapshot.Users[0].ID != "u1" || got.Snapshot.Users[1].ID != "u3" {
		t.Fatalf("role users must survive the filter, got %+v", got.Snapshot.Users)
	}
	if len(got.SkippedUsers) != 1 || got.SkippedUsers[0].UserID != "u2" {
		t.Fatalf("only the legacy user keeps the unknown-level skip, got %+v", got.SkippedUsers)
	}
	// The invalid role is kept so validation rejects it, not silently dropped.
	if errs := got.Snapshot.Validate(); len(errs) != 1 || errs[0].Field != "podiqRole" || errs[0].Identifier != "u3" {
		t.Fatalf("expected one podiqRole error for u3, got %+v", errs)
	}
}

func TestFilterSnapshotKeepsBlankLevelUserWithRoleForValidation(t *testing.T) {
	cases := []struct {
		name          string
		version       string
		role          string
		wantRoleError bool
	}{
		{"unknown role in v1.1", orgsnapshot.ContractVersionV11, "Manager", true},
		{"valid role in v1.0", orgsnapshot.ContractVersion, "L1", true},
		{"valid role in v1.1", orgsnapshot.ContractVersionV11, "L1", false},
	}
	for _, tc := range cases {
		t.Run(tc.name, func(t *testing.T) {
			blank := user("u2", "bob", "", nil)
			blank.PodIQRole = strPtr(tc.role)
			in := baseSnapshot(
				[]orgsnapshot.User{user("u1", "alice", "level-5", nil), blank},
				[]orgsnapshot.Team{{ID: "t1", Name: "Alcatraz"}},
				[]orgsnapshot.Membership{{UserID: "u1", TeamID: "t1"}})
			in.ContractVersion = tc.version

			got, err := services.FilterSnapshot(in, knownLevels())
			if err != nil {
				t.Fatalf("unexpected error: %v", err)
			}
			if len(got.Snapshot.Users) != 2 || len(got.SkippedUsers) != 0 {
				t.Fatalf("users=%d skipped=%d, want the blank-level user kept for validation", len(got.Snapshot.Users), len(got.SkippedUsers))
			}

			// u1, the team and the membership are valid, so every error here
			// must come from the kept record u2.
			fields := map[string]bool{}
			for _, e := range got.Snapshot.Validate() {
				if e.Identifier != "u2" {
					t.Fatalf("unexpected validation error for %q: %+v", e.Identifier, e)
				}
				fields[e.Field] = true
			}
			if !fields["hierarchyLevelId"] {
				t.Errorf("want a hierarchyLevelId error for u2, got fields %v", fields)
			}
			if fields["podiqRole"] != tc.wantRoleError {
				t.Errorf("podiqRole error = %v, want %v (fields %v)", fields["podiqRole"], tc.wantRoleError, fields)
			}
		})
	}
}

func TestFilterSnapshotStillSkipsBlankLevelUserWithoutRole(t *testing.T) {
	in := baseSnapshot([]orgsnapshot.User{user("u1", "alice", "level-5", nil), user("u2", "bob", "", nil)}, nil, nil)
	got, err := services.FilterSnapshot(in, knownLevels())
	if err != nil {
		t.Fatalf("unexpected error: %v", err)
	}
	if len(got.Snapshot.Users) != 1 || len(got.SkippedUsers) != 1 ||
		got.SkippedUsers[0].Reason != orgprovider.SkipReasonMissingLevel {
		t.Fatalf("users=%d skipped=%+v, want the blank-level user skipped as missing level", len(got.Snapshot.Users), got.SkippedUsers)
	}
}
