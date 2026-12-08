-- 0002 認証＋ユーザー分離。既存行のuser_idはNULLのまま（単独利用の移行時に付与）。

CREATE TABLE IF NOT EXISTS users (
  id TEXT PRIMARY KEY,
  created_at TEXT NOT NULL,
  pass_salt TEXT NOT NULL,
  pass_hash TEXT NOT NULL
);

CREATE TABLE IF NOT EXISTS sessions (
  id TEXT PRIMARY KEY,
  user_id TEXT NOT NULL,
  created_at TEXT NOT NULL,
  expires_at TEXT NOT NULL
);
CREATE INDEX IF NOT EXISTS idx_sessions_user ON sessions(user_id);
CREATE INDEX IF NOT EXISTS idx_sessions_exp ON sessions(expires_at);

ALTER TABLE articles ADD COLUMN user_id TEXT;
CREATE INDEX IF NOT EXISTS idx_articles_user ON articles(user_id);
ALTER TABLE terms ADD COLUMN user_id TEXT;
ALTER TABLE nodes ADD COLUMN user_id TEXT;
ALTER TABLE edges ADD COLUMN user_id TEXT;
ALTER TABLE quizzes ADD COLUMN user_id TEXT;
ALTER TABLE attempts ADD COLUMN user_id TEXT;
ALTER TABLE learn_events ADD COLUMN user_id TEXT;
ALTER TABLE ai_usage ADD COLUMN user_id TEXT;
