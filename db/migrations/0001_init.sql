-- NewsBrain D1 初期スキーマ（既存Dexie newsbrain v2 と同型＋ai_usage）。
-- 全文保存なし。articleは抜粋（excerpt_json 500字×最大3件）＋要約のみ。

CREATE TABLE IF NOT EXISTS articles (
  id TEXT PRIMARY KEY,
  title TEXT NOT NULL,
  site TEXT,
  url TEXT,
  published_at TEXT,
  analyzed_at TEXT,
  saved_at TEXT NOT NULL,
  updated_at TEXT NOT NULL,
  category TEXT NOT NULL,
  excerpt_json TEXT NOT NULL DEFAULT '[]',
  summary TEXT,
  points_json TEXT DEFAULT '[]',
  background TEXT,
  fav INTEGER NOT NULL DEFAULT 0,
  memo TEXT NOT NULL DEFAULT ''
);
CREATE INDEX IF NOT EXISTS idx_articles_saved ON articles(saved_at);
CREATE INDEX IF NOT EXISTS idx_articles_category ON articles(category);

CREATE TABLE IF NOT EXISTS terms (
  id TEXT PRIMARY KEY,
  article_id TEXT NOT NULL,
  term TEXT NOT NULL,
  level TEXT NOT NULL,
  explanation TEXT NOT NULL
);
CREATE INDEX IF NOT EXISTS idx_terms_article ON terms(article_id);

CREATE TABLE IF NOT EXISTS nodes (
  id TEXT PRIMARY KEY,
  kind TEXT NOT NULL,
  label TEXT NOT NULL,
  category TEXT
);

CREATE TABLE IF NOT EXISTS edges (
  id TEXT PRIMARY KEY,
  from_id TEXT NOT NULL,
  to_id TEXT NOT NULL,
  type TEXT NOT NULL,
  reason TEXT NOT NULL,
  score REAL NOT NULL
);
CREATE INDEX IF NOT EXISTS idx_edges_from ON edges(from_id);
CREATE INDEX IF NOT EXISTS idx_edges_to ON edges(to_id);

CREATE TABLE IF NOT EXISTS quizzes (
  id TEXT PRIMARY KEY,
  article_id TEXT NOT NULL,
  type TEXT NOT NULL,
  question TEXT NOT NULL,
  choices_json TEXT,
  answer TEXT NOT NULL
);
CREATE INDEX IF NOT EXISTS idx_quizzes_article ON quizzes(article_id);

CREATE TABLE IF NOT EXISTS attempts (
  id TEXT PRIMARY KEY,
  quiz_id TEXT NOT NULL,
  article_id TEXT NOT NULL,
  correct INTEGER NOT NULL,
  score INTEGER,
  reason TEXT,
  at TEXT NOT NULL
);
CREATE INDEX IF NOT EXISTS idx_attempts_quiz ON attempts(quiz_id);

CREATE TABLE IF NOT EXISTS learn_events (
  id TEXT PRIMARY KEY,
  article_id TEXT NOT NULL,
  kind TEXT NOT NULL,
  due_at TEXT NOT NULL,
  level INTEGER NOT NULL
);
CREATE INDEX IF NOT EXISTS idx_learn_due ON learn_events(due_at);

CREATE TABLE IF NOT EXISTS categories (
  name TEXT PRIMARY KEY
);

CREATE TABLE IF NOT EXISTS ai_usage (
  day TEXT NOT NULL,
  model TEXT NOT NULL,
  kind TEXT NOT NULL,
  input_tokens INTEGER NOT NULL DEFAULT 0,
  output_tokens INTEGER NOT NULL DEFAULT 0,
  neurons INTEGER NOT NULL,
  measured INTEGER NOT NULL DEFAULT 0,
  article_id TEXT,
  at TEXT NOT NULL,
  PRIMARY KEY (day, model, kind, at)
);
CREATE INDEX IF NOT EXISTS idx_ai_usage_day ON ai_usage(day);
