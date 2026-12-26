-- Which department runs which app. 'hr' marks the department whose documents
-- the HR assistant answers from; anyone may ask it.
CREATE TABLE department_apps (
    department_id integer NOT NULL REFERENCES departments (id) ON DELETE CASCADE,
    app text NOT NULL CHECK (app IN ('hr', 'helpdesk', 'invoices', 'sheets')),
    PRIMARY KEY (department_id, app)
);
INSERT INTO department_apps SELECT id, 'helpdesk' FROM departments WHERE name = 'IT';
INSERT INTO department_apps SELECT id, 'hr' FROM departments WHERE name = 'Nhân sự';
INSERT INTO department_apps
    SELECT id, app FROM departments, unnest(ARRAY['invoices', 'sheets']) app
    WHERE name = 'Kế toán';

ALTER TABLE conversations ADD COLUMN assistant text CHECK (assistant IN ('hr', 'it'));

-- The job_* columns are the worker's queue, the same in every table that has one.
CREATE TABLE tickets (
    id serial PRIMARY KEY,
    requester_id integer NOT NULL REFERENCES users (id),
    title text NOT NULL,
    description text NOT NULL,
    device text,
    -- Set by a person. The model's suggestion stays in "ai" until then.
    category text CHECK (category IN
        ('access', 'account', 'network', 'hardware', 'software', 'printer', 'other')),
    priority text CHECK (priority IN ('high', 'medium', 'low')),
    status text NOT NULL DEFAULT 'new' CHECK (status IN ('new', 'in_progress', 'done')),
    assignee_id integer REFERENCES users (id),
    ai jsonb NOT NULL DEFAULT '{}',
    created_at timestamptz NOT NULL DEFAULT now(),
    due_at timestamptz NOT NULL,
    closed_at timestamptz,
    job_status text NOT NULL DEFAULT 'queued'
        CHECK (job_status IN ('queued', 'processing', 'done', 'failed')),
    job_attempts integer NOT NULL DEFAULT 0,
    job_error text
);
CREATE INDEX ON tickets (requester_id);
CREATE INDEX ON tickets (status, due_at);

CREATE TABLE ticket_messages (
    id serial PRIMARY KEY,
    ticket_id integer NOT NULL REFERENCES tickets (id) ON DELETE CASCADE,
    author_id integer NOT NULL REFERENCES users (id),
    content text NOT NULL,
    -- Notes only the helpdesk sees.
    internal boolean NOT NULL DEFAULT false,
    created_at timestamptz NOT NULL DEFAULT now()
);
CREATE INDEX ON ticket_messages (ticket_id, id);

CREATE TABLE invoices (
    id serial PRIMARY KEY,
    department_id integer NOT NULL REFERENCES departments (id),
    uploaded_by integer NOT NULL REFERENCES users (id),
    name text NOT NULL,
    sha256 text NOT NULL,
    size bigint NOT NULL,
    pages integer NOT NULL DEFAULT 0,
    text text NOT NULL DEFAULT '',
    supplier text,
    tax_code text,
    number text,
    invoice_date date,
    subtotal numeric(18, 2),
    vat numeric(18, 2),
    total numeric(18, 2),
    purchase_order text,
    -- Fields whose current value was found on the invoice itself.
    found text[] NOT NULL DEFAULT '{}',
    status text NOT NULL DEFAULT 'review' CHECK (status IN ('review', 'approved', 'returned')),
    return_reason text,
    reviewed_by integer REFERENCES users (id),
    reviewed_at timestamptz,
    created_at timestamptz NOT NULL DEFAULT now(),
    job_status text NOT NULL DEFAULT 'queued'
        CHECK (job_status IN ('queued', 'processing', 'done', 'failed')),
    job_attempts integer NOT NULL DEFAULT 0,
    job_error text,
    UNIQUE (department_id, sha256)
);
CREATE INDEX ON invoices (department_id, tax_code, number);

CREATE TABLE sheets (
    id serial PRIMARY KEY,
    user_id integer NOT NULL REFERENCES users (id) ON DELETE CASCADE,
    name text NOT NULL,
    sha256 text NOT NULL,
    size bigint NOT NULL,
    -- Name of the sheet that was read, and how many the file has.
    sheet text NOT NULL DEFAULT '',
    sheet_count integer NOT NULL DEFAULT 1,
    columns jsonb NOT NULL DEFAULT '[]',
    -- [row number in the file, cell, cell, ...]
    rows jsonb NOT NULL DEFAULT '[]',
    report jsonb,
    summary jsonb,
    saved boolean NOT NULL DEFAULT false,
    created_at timestamptz NOT NULL DEFAULT now(),
    job_status text NOT NULL DEFAULT 'queued'
        CHECK (job_status IN ('queued', 'processing', 'done', 'failed')),
    job_attempts integer NOT NULL DEFAULT 0,
    job_error text
);
CREATE INDEX ON sheets (user_id);
