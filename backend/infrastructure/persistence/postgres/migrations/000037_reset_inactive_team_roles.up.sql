-- An ended membership must not carry a lead or manager role. Migration 000035
-- backfilled 'lead' without checking is_active, and the manual re-add paths used
-- to reactivate a row without resetting team_role, so a stale role could come
-- back with the person. Reactivation now resets it; this clears rows already stale.
UPDATE team_members SET team_role = 'member' WHERE NOT is_active AND team_role <> 'member';
