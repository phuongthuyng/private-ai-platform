ALTER TABLE workflows DROP CONSTRAINT workflows_kind_check;
ALTER TABLE workflows ADD CONSTRAINT workflows_kind_check
    CHECK (kind IN ('onboarding', 'access', 'offboarding'));

-- 'scheduled' is approved, but its day has not come yet.
ALTER TABLE workflows DROP CONSTRAINT workflows_status_check;
ALTER TABLE workflows ADD CONSTRAINT workflows_status_check CHECK (status IN
    ('draft', 'waiting', 'rejected', 'scheduled', 'running', 'failed', 'done', 'stopped'));
ALTER TABLE workflows ADD CONSTRAINT workflows_scheduled_check
    CHECK (status <> 'scheduled' OR (decided_by IS NOT NULL AND data ? 'leave_date'));

-- A person has one open offboarding at a time.
CREATE UNIQUE INDEX workflows_leaver ON workflows (((data->>'user_id')::int))
    WHERE kind = 'offboarding' AND status NOT IN ('done', 'stopped');
