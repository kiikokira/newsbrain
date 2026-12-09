-- 0003 essay対応。既存行の値は温存する（破壊的DROPなし）。
-- 0002と同様、既存行のuser_idはNULLのまま（単独利用の移行時に付与）。

ALTER TABLE quizzes ADD COLUMN kind TEXT;
ALTER TABLE quizzes ADD COLUMN axes_json TEXT;
ALTER TABLE quizzes ADD COLUMN rubric_json TEXT;

ALTER TABLE attempts ADD COLUMN hold INTEGER DEFAULT 0;
ALTER TABLE attempts ADD COLUMN total INTEGER;
ALTER TABLE attempts ADD COLUMN max INTEGER;
ALTER TABLE attempts ADD COLUMN confidence TEXT;

CREATE TABLE IF NOT EXISTS essay_knowledge (
  id TEXT PRIMARY KEY,
  article_id TEXT NOT NULL,
  themes_json TEXT,
  problems_json TEXT,
  causes_json TEXT,
  fields_json TEXT,
  examples_json TEXT,
  solutions_json TEXT,
  transferable_json TEXT,
  fact_vs_inference TEXT,
  updated_at TEXT,
  user_id TEXT
);
CREATE INDEX IF NOT EXISTS idx_essay_knowledge_article ON essay_knowledge(article_id);
CREATE INDEX IF NOT EXISTS idx_essay_knowledge_user ON essay_knowledge(user_id);
