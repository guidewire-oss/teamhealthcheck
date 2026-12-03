-- A pod's L2 is stored as 'manager' so it can be told apart from a Developer.
-- The sync writes it for any L2 membership, and for an org-wide user's pod rows
-- unless the snapshot names them a Developer there. It is not derived from the
-- user's global level alone.
-- 'manager' grants no lead access. Org-wide users get the organization context
-- instead and cannot open that pod as a team. For anyone else,
-- TeamContextService.Resolve treats a stored 'manager' row as member.
ALTER TABLE team_members DROP CONSTRAINT IF EXISTS team_members_team_role_check;
ALTER TABLE team_members
    ADD CONSTRAINT team_members_team_role_check CHECK (team_role IN ('lead', 'member', 'manager'));
