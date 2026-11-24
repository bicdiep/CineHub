-- CineHub v1.3 | 008 | AI daily usage quota tracking (NFR7, UC22, UC23)
CREATE TABLE IF NOT EXISTS ai_usage_daily (
  usage_date DATE NOT NULL,
  user_id    BIGINT NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  call_count INTEGER NOT NULL DEFAULT 0 CHECK (call_count >= 0),
  updated_at TIMESTAMPTZ NOT NULL DEFAULT now(),
  PRIMARY KEY (usage_date, user_id)
);
CREATE INDEX IF NOT EXISTS ix_ai_usage_daily_date ON ai_usage_daily (usage_date);
