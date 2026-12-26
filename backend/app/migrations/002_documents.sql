CREATE EXTENSION IF NOT EXISTS vector;

-- Lets a department read another department's documents, on top of its own.
CREATE TABLE department_access (
    reader_id integer NOT NULL REFERENCES departments (id),
    owner_id integer NOT NULL REFERENCES departments (id),
    PRIMARY KEY (reader_id, owner_id),
    CHECK (reader_id <> owner_id)
);

-- Folders below the read-only mount of the company file share.
CREATE TABLE document_sources (
    id serial PRIMARY KEY,
    path text NOT NULL UNIQUE,
    department_id integer NOT NULL REFERENCES departments (id),
    company_wide boolean NOT NULL DEFAULT false,
    confidentiality text NOT NULL DEFAULT 'internal'
        CHECK (confidentiality IN ('public', 'internal', 'confidential', 'secret')),
    sync_requested boolean NOT NULL DEFAULT true,
    last_sync_at timestamptz,
    last_error text,
    CHECK (NOT (company_wide AND confidentiality IN ('confidential', 'secret')))
);

CREATE TABLE documents (
    id serial PRIMARY KEY,
    name text NOT NULL,
    department_id integer NOT NULL REFERENCES departments (id),
    company_wide boolean NOT NULL DEFAULT false,
    confidentiality text NOT NULL DEFAULT 'internal'
        CHECK (confidentiality IN ('public', 'internal', 'confidential', 'secret')),
    source_id integer REFERENCES document_sources (id),
    -- Path inside the source folder; NULL for uploaded files.
    source_path text,
    uploaded_by integer REFERENCES users (id),
    sha256 text NOT NULL,
    size bigint NOT NULL,
    version integer NOT NULL DEFAULT 1,
    status text NOT NULL DEFAULT 'queued'
        CHECK (status IN ('queued', 'processing', 'indexed', 'failed')),
    attempts integer NOT NULL DEFAULT 0,
    error text,
    created_at timestamptz NOT NULL DEFAULT now(),
    updated_at timestamptz NOT NULL DEFAULT now(),
    CHECK ((source_id IS NULL) = (source_path IS NULL)),
    CHECK (NOT (company_wide AND confidentiality IN ('confidential', 'secret')))
);
CREATE UNIQUE INDEX ON documents (department_id, name) WHERE source_id IS NULL;
CREATE UNIQUE INDEX ON documents (source_id, source_path);
CREATE INDEX ON documents (status);

-- No approximate index on purpose: it filters after picking neighbours, so a
-- user with few readable documents could get no results. An exact scan is fast
-- enough for tens of thousands of chunks.
CREATE TABLE chunks (
    id bigserial PRIMARY KEY,
    document_id integer NOT NULL REFERENCES documents (id) ON DELETE CASCADE,
    ordinal integer NOT NULL,
    location text NOT NULL,
    content text NOT NULL,
    -- 1024 dimensions: bge-m3.
    embedding vector(1024) NOT NULL
);
CREATE INDEX ON chunks (document_id);

-- Indexing is done by the worker, not by a person.
ALTER TABLE llm_requests ALTER COLUMN user_id DROP NOT NULL;
