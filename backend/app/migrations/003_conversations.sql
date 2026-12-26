CREATE TABLE conversations (
    id serial PRIMARY KEY,
    user_id integer NOT NULL REFERENCES users (id) ON DELETE CASCADE,
    title text NOT NULL,
    created_at timestamptz NOT NULL DEFAULT now(),
    updated_at timestamptz NOT NULL DEFAULT now()
);
CREATE INDEX ON conversations (user_id, updated_at);

CREATE TABLE messages (
    id bigserial PRIMARY KEY,
    conversation_id integer NOT NULL REFERENCES conversations (id) ON DELETE CASCADE,
    role text NOT NULL CHECK (role IN ('user', 'assistant')),
    content text NOT NULL,
    -- Sources are kept as chunk ids without their text, which is looked up again
    -- under the reader's current rights each time.
    detail jsonb NOT NULL DEFAULT '{}',
    created_at timestamptz NOT NULL DEFAULT now()
);
CREATE INDEX ON messages (conversation_id, id);

-- Whether a question about documents got an answer; NULL for general chat.
ALTER TABLE llm_requests ADD COLUMN found boolean;
