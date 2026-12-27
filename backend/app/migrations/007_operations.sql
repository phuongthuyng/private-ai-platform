-- One row per alert, from the moment it fires until someone writes down what it was.
CREATE TABLE incidents (
    id serial PRIMARY KEY,
    alert text NOT NULL,
    fingerprint text NOT NULL,
    severity text NOT NULL CHECK (severity IN ('critical', 'warning')),
    title text NOT NULL,
    target text NOT NULL DEFAULT '',
    status text NOT NULL DEFAULT 'open' CHECK (status IN ('open', 'resolved', 'closed')),
    started_at timestamptz NOT NULL,
    resolved_at timestamptz,
    -- What the model was shown, so that a person can check its summary.
    evidence jsonb NOT NULL DEFAULT '{}',
    summary text,
    conclusion text,
    closed_by integer REFERENCES users (id),
    closed_at timestamptz,
    job_status text NOT NULL DEFAULT 'queued'
        CHECK (job_status IN ('queued', 'processing', 'done', 'failed')),
    job_attempts integer NOT NULL DEFAULT 0,
    job_error text,
    CHECK (status = 'open' OR resolved_at IS NOT NULL),
    CHECK (status <> 'closed' OR (closed_by IS NOT NULL AND conclusion IS NOT NULL))
);
-- The same alert is reported again and again while it lasts.
CREATE UNIQUE INDEX incidents_open ON incidents (fingerprint) WHERE status = 'open';

-- Written in the same transaction as the change they report, sent by the worker.
CREATE TABLE events (
    id bigserial PRIMARY KEY,
    -- Says what happened, so the same thing is never announced twice.
    key text NOT NULL UNIQUE,
    type text NOT NULL,
    data jsonb NOT NULL,
    created_at timestamptz NOT NULL DEFAULT now(),
    delivered_at timestamptz,
    attempts integer NOT NULL DEFAULT 0,
    next_attempt_at timestamptz NOT NULL DEFAULT now(),
    last_error text
);
CREATE INDEX ON events (next_attempt_at) WHERE delivered_at IS NULL;
