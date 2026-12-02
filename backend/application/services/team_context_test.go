package services

import (
	"context"
	"errors"
	"reflect"
	"testing"
)

type fakeRoleStore struct {
	rows []TeamRoleRow
	err  error
}

func (f fakeRoleStore) ListTeamRoles(context.Context, string) ([]TeamRoleRow, error) {
	return f.rows, f.err
}

func (f fakeRoleStore) TeamRole(_ context.Context, teamID, _ string) (string, error) {
	if f.err != nil {
		return "", f.err
	}
	for _, r := range f.rows {
		if r.TeamID == teamID {
			return r.Role, nil
		}
	}
	return "", nil
}

// The reported case: L1 in Pod A, Developer in Pod B.
var leadAMemberB = fakeRoleStore{rows: []TeamRoleRow{
	{TeamID: "podA", TeamName: "Pod A", Role: TeamRoleLead},
	{TeamID: "podB", TeamName: "Pod B", Role: TeamRoleMember},
}}

func TestTeamContextService_List(t *testing.T) {
	ctxs, err := NewTeamContextService(leadAMemberB).List(context.Background(), "u1", "level-4")
	if err != nil {
		t.Fatal(err)
	}
	want := []Context{
		{Type: "team", TeamID: "podA", TeamName: "Pod A", Role: "lead", LevelID: "level-4"},
		{Type: "team", TeamID: "podB", TeamName: "Pod B", Role: "member", LevelID: "level-5"},
	}
	if !reflect.DeepEqual(ctxs, want) {
		t.Errorf("got %+v, want %+v", ctxs, want)
	}
}

// A pure manager: L2 in every pod. Only the organization context is offered.
var managerOnly = fakeRoleStore{rows: []TeamRoleRow{
	{TeamID: "podA", TeamName: "Pod A", Role: TeamRoleManager},
	{TeamID: "podB", TeamName: "Pod B", Role: TeamRoleManager},
}}

// The reported case: L2 in Pod X, L1 in Pod Y, Developer in Pod Z.
var managerLeadDev = fakeRoleStore{rows: []TeamRoleRow{
	{TeamID: "podX", TeamName: "Pod X", Role: TeamRoleManager},
	{TeamID: "podY", TeamName: "Pod Y", Role: TeamRoleLead},
	{TeamID: "podZ", TeamName: "Pod Z", Role: TeamRoleMember},
}}

func TestTeamContextService_ListPureManagerGetsOnlyTheOrgContext(t *testing.T) {
	for _, level := range []string{"level-1", "level-2", "level-3", "level-admin"} {
		ctxs, err := NewTeamContextService(managerOnly).List(context.Background(), "m1", level)
		if err != nil {
			t.Fatal(err)
		}
		if len(ctxs) != 1 || ctxs[0].Type != ContextTypeOrg || ctxs[0].LevelID != level {
			t.Errorf("%s: got %+v, want one org context", level, ctxs)
		}
	}
}

func TestTeamContextService_ListManagerWithLeadAndDeveloperPodsSeesThreeRoles(t *testing.T) {
	ctxs, err := NewTeamContextService(managerLeadDev).List(context.Background(), "aayush", "level-3")
	if err != nil {
		t.Fatal(err)
	}
	want := []Context{
		{Type: "org", Role: "org", LevelID: "level-3"},
		{Type: "team", TeamID: "podY", TeamName: "Pod Y", Role: "lead", LevelID: "level-4"},
		{Type: "team", TeamID: "podZ", TeamName: "Pod Z", Role: "member", LevelID: "level-5"},
	}
	if !reflect.DeepEqual(ctxs, want) {
		t.Errorf("got %+v, want %+v", ctxs, want)
	}
}

func TestTeamContextService_ListNoMemberships(t *testing.T) {
	ctxs, err := NewTeamContextService(fakeRoleStore{}).List(context.Background(), "u1", "level-5")
	if err != nil || len(ctxs) != 0 {
		t.Errorf("got %+v, %v; want no contexts", ctxs, err)
	}
}

func TestTeamContextService_ListStoreErrorFailsClosed(t *testing.T) {
	_, err := NewTeamContextService(fakeRoleStore{err: errors.New("db down")}).List(context.Background(), "u1", "level-4")
	if err == nil {
		t.Error("expected an error, got none")
	}
}

func TestTeamContextService_Resolve(t *testing.T) {
	svc := NewTeamContextService(leadAMemberB)
	cases := []struct {
		name    string
		level   string
		req     ActiveContext
		want    Context
		wantErr error
	}{
		{"lead of A", "level-4", ActiveContext{Type: "team", TeamID: "podA"},
			Context{Type: "team", TeamID: "podA", Role: "lead", LevelID: "level-4"}, nil},
		{"member of B stays a member", "level-4", ActiveContext{Type: "team", TeamID: "podB"},
			Context{Type: "team", TeamID: "podB", Role: "member", LevelID: "level-5"}, nil},
		{"not a member of C", "level-4", ActiveContext{Type: "team", TeamID: "podC"}, Context{}, ErrContextNotAllowed},
		{"missing team id", "level-4", ActiveContext{Type: "team"}, Context{}, ErrContextNotAllowed},
		{"client cannot claim lead in B", "level-4", ActiveContext{Type: "team", TeamID: "podB", Role: "lead"}, Context{}, ErrContextNotAllowed},
		{"refresh with unchanged role", "level-4", ActiveContext{Type: "team", TeamID: "podA", Role: "lead"},
			Context{Type: "team", TeamID: "podA", Role: "lead", LevelID: "level-4"}, nil},
		{"org context for a team lead", "level-4", ActiveContext{Type: "org"}, Context{}, ErrContextNotAllowed},
		{"org context for a manager", "level-3", ActiveContext{Type: "org"},
			Context{Type: "org", Role: "org", LevelID: "level-3"}, nil},
		{"unknown type", "level-4", ActiveContext{Type: "root"}, Context{}, ErrContextNotAllowed},
		{"empty request", "level-4", ActiveContext{}, Context{}, ErrContextNotAllowed},
	}
	for _, tc := range cases {
		t.Run(tc.name, func(t *testing.T) {
			got, err := svc.Resolve(context.Background(), "u1", tc.level, tc.req)
			if !errors.Is(err, tc.wantErr) {
				t.Fatalf("err = %v, want %v", err, tc.wantErr)
			}
			if got != tc.want {
				t.Errorf("got %+v, want %+v", got, tc.want)
			}
		})
	}
}

func TestSessionScope(t *testing.T) {
	level, teams := SessionScope(Context{Type: "team", TeamID: "podB", LevelID: "level-5"}, []string{"podA", "podB"})
	if level != "level-5" || !reflect.DeepEqual(teams, []string{"podB"}) {
		t.Errorf("team context: got %s %v, want level-5 [podB]", level, teams)
	}
	level, teams = SessionScope(Context{Type: "org", LevelID: "level-3"}, []string{"podA"})
	if level != "level-3" || !reflect.DeepEqual(teams, []string{"podA"}) {
		t.Errorf("org context: got %s %v, want level-3 [podA]", level, teams)
	}
}

func TestTeamContextService_ResolveManagerRules(t *testing.T) {
	svc := NewTeamContextService(managerLeadDev)
	ctx := context.Background()

	// An org-wide manager may open the pods where they are L1 or Developer...
	got, err := svc.Resolve(ctx, "aayush", "level-3", ActiveContext{Type: "team", TeamID: "podY"})
	if err != nil || got.Role != TeamRoleLead || got.LevelID != "level-4" {
		t.Errorf("lead pod: got %+v, %v", got, err)
	}
	got, err = svc.Resolve(ctx, "aayush", "level-3", ActiveContext{Type: "team", TeamID: "podZ"})
	if err != nil || got.Role != TeamRoleMember || got.LevelID != "level-5" {
		t.Errorf("developer pod: got %+v, %v", got, err)
	}
	// ...but not the pod where they are only the L2: the org context covers that.
	if _, err := svc.Resolve(ctx, "aayush", "level-3", ActiveContext{Type: "team", TeamID: "podX"}); !errors.Is(err, ErrContextNotAllowed) {
		t.Errorf("manager pod: err = %v, want ErrContextNotAllowed", err)
	}
	// A stored 'manager' row for someone who is not org-wide is just a member.
	got, err = svc.Resolve(ctx, "u9", "level-5", ActiveContext{Type: "team", TeamID: "podX"})
	if err != nil || got.Role != TeamRoleMember {
		t.Errorf("non-org-wide manager row: got %+v, %v", got, err)
	}
	// A refresh carrying the member role still resolves for that user.
	if _, err := svc.Resolve(ctx, "u9", "level-5", ActiveContext{Type: "team", TeamID: "podX", Role: TeamRoleMember}); err != nil {
		t.Errorf("refresh with member role: %v", err)
	}
}
