UPDATE team_members SET team_role = 'member' WHERE team_role = 'manager';
ALTER TABLE team_members DROP CONSTRAINT IF EXISTS team_members_team_role_check;
ALTER TABLE team_members
    ADD CONSTRAINT team_members_team_role_check CHECK (team_role IN ('lead', 'member'));
