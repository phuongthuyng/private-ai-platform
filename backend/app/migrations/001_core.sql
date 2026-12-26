CREATE TABLE departments (
    id serial PRIMARY KEY,
    name text NOT NULL UNIQUE,
    -- NULL means unlimited.
    monthly_token_quota bigint CHECK (monthly_token_quota >= 0),
    daily_requests_per_user integer CHECK (daily_requests_per_user >= 0)
);

CREATE TABLE users (
    id serial PRIMARY KEY,
    email text NOT NULL UNIQUE CHECK (email = lower(email)),
    full_name text NOT NULL,
    password_hash text NOT NULL,
    role text NOT NULL CHECK (role IN ('admin', 'dept_manager', 'user')),
    department_id integer NOT NULL REFERENCES departments (id),
    is_active boolean NOT NULL DEFAULT true,
    must_change_password boolean NOT NULL DEFAULT true,
    created_at timestamptz NOT NULL DEFAULT now(),
    last_login_at timestamptz
);

CREATE TABLE sessions (
    id serial PRIMARY KEY,
    -- Only the hash is stored, so a leaked database cannot be used to log in.
    token_hash bytea NOT NULL UNIQUE,
    user_id integer NOT NULL REFERENCES users (id) ON DELETE CASCADE,
    created_at timestamptz NOT NULL DEFAULT now(),
    last_seen_at timestamptz NOT NULL DEFAULT now(),
    expires_at timestamptz NOT NULL,
    ip text,
    user_agent text
);
CREATE INDEX ON sessions (user_id);

CREATE TABLE model_routes (
    purpose text PRIMARY KEY,
    model text NOT NULL,
    updated_at timestamptz NOT NULL DEFAULT now()
);

CREATE TABLE llm_requests (
    id bigserial PRIMARY KEY,
    at timestamptz NOT NULL DEFAULT now(),
    user_id integer NOT NULL REFERENCES users (id),
    -- Copied from the user: usage stays with the department that made it.
    department_id integer NOT NULL REFERENCES departments (id),
    purpose text NOT NULL,
    model text NOT NULL,
    status text NOT NULL DEFAULT 'running'
        CHECK (status IN ('running', 'ok', 'cancelled', 'rejected', 'error')),
    prompt_tokens integer NOT NULL DEFAULT 0,
    completion_tokens integer NOT NULL DEFAULT 0,
    duration_ms integer
);
CREATE INDEX ON llm_requests (department_id, at);
CREATE INDEX ON llm_requests (user_id, at);

CREATE TABLE audit_log (
    id bigserial PRIMARY KEY,
    at timestamptz NOT NULL DEFAULT now(),
    actor_id integer REFERENCES users (id),
    actor_email text,
    action text NOT NULL,
    target text,
    outcome text NOT NULL CHECK (outcome IN ('ok', 'denied')),
    ip text,
    detail jsonb NOT NULL DEFAULT '{}'
);
CREATE INDEX ON audit_log (target, action, at);

CREATE FUNCTION audit_log_is_append_only() RETURNS trigger LANGUAGE plpgsql AS $$
BEGIN
    RAISE EXCEPTION 'audit_log is append-only';
END $$;

CREATE TRIGGER audit_log_append_only
    BEFORE UPDATE OR DELETE OR TRUNCATE ON audit_log
    FOR EACH STATEMENT EXECUTE FUNCTION audit_log_is_append_only();
