ALTER TABLE department_apps DROP CONSTRAINT department_apps_app_check;
ALTER TABLE department_apps ADD CONSTRAINT department_apps_app_check
    CHECK (app IN ('hr', 'helpdesk', 'invoices', 'sheets', 'onboarding'));
INSERT INTO department_apps SELECT id, 'onboarding' FROM departments WHERE name = 'Nhân sự';

CREATE TABLE workflows (
    id serial PRIMARY KEY,
    kind text NOT NULL CHECK (kind IN ('onboarding', 'access')),
    -- The department whose manager decides.
    department_id integer NOT NULL REFERENCES departments (id),
    created_by integer NOT NULL REFERENCES users (id),
    ticket_id integer REFERENCES tickets (id),
    data jsonb NOT NULL,
    status text NOT NULL DEFAULT 'draft' CHECK (status IN
        ('draft', 'waiting', 'rejected', 'running', 'failed', 'done', 'stopped')),
    -- Goes up with every submission: a decision names the version it was made on.
    version integer NOT NULL DEFAULT 0,
    submitted_by integer REFERENCES users (id),
    submitted_at timestamptz,
    decided_by integer REFERENCES users (id),
    decided_at timestamptz,
    note text,
    created_at timestamptz NOT NULL DEFAULT now(),
    finished_at timestamptz,
    job_status text NOT NULL DEFAULT 'queued'
        CHECK (job_status IN ('queued', 'processing', 'done', 'failed')),
    job_attempts integer NOT NULL DEFAULT 0,
    job_error text,
    -- Nothing runs without a decision, and nobody decides on their own request.
    CHECK (status NOT IN ('running', 'failed', 'done') OR decided_by IS NOT NULL),
    CHECK (decided_by <> submitted_by)
);
CREATE INDEX ON workflows (status, department_id);
CREATE INDEX ON workflows (ticket_id);

-- What was approved. Written on submission.
CREATE TABLE workflow_steps (
    id serial PRIMARY KEY,
    workflow_id integer NOT NULL REFERENCES workflows (id) ON DELETE CASCADE,
    position integer NOT NULL,
    action text NOT NULL,
    args jsonb NOT NULL DEFAULT '{}',
    status text NOT NULL DEFAULT 'pending'
        CHECK (status IN ('pending', 'done', 'failed', 'skipped')),
    attempts integer NOT NULL DEFAULT 0,
    error text,
    result jsonb NOT NULL DEFAULT '{}',
    skip_reason text,
    finished_at timestamptz,
    UNIQUE (workflow_id, position),
    CHECK (status <> 'skipped' OR skip_reason IS NOT NULL)
);

-- Lets one person read another department's documents for a limited time.
CREATE TABLE document_grants (
    id serial PRIMARY KEY,
    user_id integer NOT NULL REFERENCES users (id) ON DELETE CASCADE,
    owner_id integer NOT NULL REFERENCES departments (id),
    workflow_id integer NOT NULL REFERENCES workflows (id),
    granted_by integer NOT NULL REFERENCES users (id),
    created_at timestamptz NOT NULL DEFAULT now(),
    expires_at timestamptz NOT NULL,
    UNIQUE (user_id, owner_id)
);
