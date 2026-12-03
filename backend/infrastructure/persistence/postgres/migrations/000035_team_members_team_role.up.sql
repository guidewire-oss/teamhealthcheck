-- Team-scoped role: leadership in one team must never grant leadership in another.
-- 'member' is the safe default; only 'lead' elevates, and only inside that team.
ALTER TABLE team_members
    ADD COLUMN IF NOT EXISTS team_role VARCHAR(20) NOT NULL DEFAULT 'member'
        CHECK (team_role IN ('lead', 'member'));

-- Backfill from the one signal that exists today: the team's recorded lead.
-- Historical per-team roles cannot be reconstructed from the global level.
UPDATE team_members tm
SET team_role = 'lead'
FROM teams t
WHERE t.id = tm.team_id AND t.team_lead_id = tm.user_id;
