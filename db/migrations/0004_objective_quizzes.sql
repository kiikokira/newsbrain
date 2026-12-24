-- 0004 objective問題対応。既存行の値は温存する（破壊的DROPなし）。

ALTER TABLE quizzes ADD COLUMN format TEXT;
ALTER TABLE quizzes ADD COLUMN mode TEXT;
ALTER TABLE quizzes ADD COLUMN skill TEXT;
ALTER TABLE quizzes ADD COLUMN parent_quiz_id TEXT;
ALTER TABLE quizzes ADD COLUMN origin TEXT;
ALTER TABLE quizzes ADD COLUMN payload_json TEXT;
CREATE INDEX IF NOT EXISTS idx_quizzes_parent ON quizzes(parent_quiz_id);
ALTER TABLE attempts ADD COLUMN root_quiz_id TEXT;
CREATE TABLE IF NOT EXISTS quiz_bank (
  content_key TEXT PRIMARY KEY,
  prompt_version TEXT NOT NULL,
  model TEXT NOT NULL,
  payload_json TEXT NOT NULL,
  created_at TEXT NOT NULL
);
