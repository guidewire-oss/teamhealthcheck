-- A pod's L2 is stored as 'manager' so it can be told apart from a Developer.
-- 'manager' is the organization-level role already granted by the user's global
-- level; it never grants lead or member access to the pod itself.
ALTER TABLE team_members DROP CONSTRAINT IF EXISTS team_members_team_role_check;
ALTER TABLE team_members
    ADD CONSTRAINT team_members_team_role_check CHECK (team_role IN ('lead', 'member', 'manager'));
