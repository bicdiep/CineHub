-- CineHub v1.3 | 008 | AI daily usage quota tracking & failure cooldown (NFR7, UC22, UC23)
CREATE TABLE IF NOT EXISTS ai_usage_daily (
  usage_date DATE NOT NULL,
  user_id    BIGINT NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  call_count INTEGER NOT NULL DEFAULT 0 CHECK (call_count >= 0),
  updated_at TIMESTAMPTZ NOT NULL DEFAULT now(),
  PRIMARY KEY (usage_date, user_id)
);
CREATE INDEX IF NOT EXISTS ix_ai_usage_daily_date ON ai_usage_daily (usage_date);

-- Split ADD COLUMN IF NOT EXISTS from constraint creation so re-running 008 is 100% idempotent
-- on PostgreSQL 18 (inline CONSTRAINT inside ADD COLUMN IF NOT EXISTS does not inherit IF NOT EXISTS).
ALTER TABLE ai_generations
  ADD COLUMN IF NOT EXISTS failure_reason TEXT;

ALTER TABLE ai_generations
  DROP CONSTRAINT IF EXISTS chk_ai_generations_failure_reason,
  ADD CONSTRAINT chk_ai_generations_failure_reason CHECK (
    failure_reason IS NULL OR failure_reason IN (
      'PROVIDER_ERROR',
      'TIMED_OUT',
      'INVALID_OUTPUT',
      'QUOTA_REJECTED',
      'STORAGE_ERROR',
      'MOVIE_UNPUBLISHED'
    )
  );

CREATE INDEX IF NOT EXISTS ix_ai_generations_cooldown
  ON ai_generations (kind, scope_id, context_hash, finished_at DESC)
  WHERE state IN ('FAILED', 'TIMED_OUT')
    AND failure_reason IN ('PROVIDER_ERROR', 'TIMED_OUT', 'INVALID_OUTPUT');
