-- CineHub v1.3 | 005 | AI Assistant (UC22, UC23)
CREATE TABLE ai_summaries (                     -- shared spoiler-free summary
  movie_id     BIGINT PRIMARY KEY REFERENCES movies(id),
  context_hash TEXT NOT NULL,                   -- synopsis, language, generation and validation version
  summary      TEXT NOT NULL,
  generated_at TIMESTAMPTZ NOT NULL DEFAULT now()
);

CREATE TABLE ai_suggestions (                   -- one current list per customer
  id           BIGINT GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
  user_id      BIGINT NOT NULL UNIQUE REFERENCES users(id) ON DELETE CASCADE,
  input_hash   TEXT NOT NULL,
  generated_at TIMESTAMPTZ NOT NULL DEFAULT now(),
  expires_at   TIMESTAMPTZ NOT NULL,            -- generated_at + ai_suggestion_ttl_hours; reads never extend it
  CHECK (expires_at > generated_at)
);

CREATE TABLE ai_suggestion_items (
  suggestion_id BIGINT NOT NULL REFERENCES ai_suggestions(id) ON DELETE CASCADE,
  rank          INTEGER NOT NULL CHECK (rank BETWEEN 1 AND 5),
  movie_id      BIGINT NOT NULL REFERENCES movies(id),
  reason        TEXT NOT NULL,
  PRIMARY KEY (suggestion_id, rank),
  UNIQUE (suggestion_id, movie_id)
);

CREATE TABLE ai_generations (                   -- coordination only; never holds accepted output
  id               BIGINT GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
  kind             TEXT NOT NULL CHECK (kind IN ('SUMMARY','SUGGESTIONS')),
  scope_id         BIGINT NOT NULL,             -- movie id (SUMMARY) or user id (SUGGESTIONS)
  context_hash     TEXT NOT NULL,
  generation_token UUID NOT NULL DEFAULT gen_random_uuid(),
  state            TEXT NOT NULL DEFAULT 'RUNNING'
                   CHECK (state IN ('RUNNING','ACCEPTED','FAILED','TIMED_OUT','SUPERSEDED')),
  started_at       TIMESTAMPTZ NOT NULL DEFAULT clock_timestamp(),
  deadline_at      TIMESTAMPTZ NOT NULL,        -- started_at + ai_timeout_seconds; joining never renews
  lease_expires_at TIMESTAMPTZ NOT NULL,        -- started_at + ai_generation_lease_seconds
  finished_at      TIMESTAMPTZ,
  CHECK (lease_expires_at >= started_at)
);
CREATE UNIQUE INDEX ux_ai_generation_running
  ON ai_generations (kind, scope_id, context_hash) WHERE state = 'RUNNING';
