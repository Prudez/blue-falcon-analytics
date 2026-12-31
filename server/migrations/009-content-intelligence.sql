-- Additive schema: existing property posts, analytics and leads stay untouched.
BEGIN;
CREATE TABLE IF NOT EXISTS propiq.content_items (
  platform text NOT NULL CHECK (platform IN ('facebook','instagram')),
  external_id text NOT NULL,
  account_id text NOT NULL,
  caption text,
  permalink text,
  media_type text NOT NULL DEFAULT 'UNKNOWN',
  published_at timestamptz,
  PRIMARY KEY(platform, external_id)
);
CREATE TABLE IF NOT EXISTS propiq.content_snapshots (
  platform text NOT NULL,
  external_id text NOT NULL,
  captured_day date NOT NULL,
  captured_at timestamptz NOT NULL DEFAULT now(),
  metrics jsonb NOT NULL DEFAULT '{}',
  PRIMARY KEY(platform, external_id, captured_day),
  FOREIGN KEY(platform, external_id) REFERENCES propiq.content_items(platform, external_id)
);
CREATE TABLE IF NOT EXISTS propiq.content_audience (
  platform text NOT NULL,
  account_id text NOT NULL,
  metric text NOT NULL,
  breakdown text NOT NULL,
  timeframe text NOT NULL,
  captured_day date NOT NULL,
  captured_at timestamptz NOT NULL DEFAULT now(),
  status text NOT NULL,
  results jsonb NOT NULL DEFAULT '[]',
  PRIMARY KEY(platform, account_id, metric, breakdown, timeframe, captured_day)
);
CREATE INDEX IF NOT EXISTS content_items_published_idx ON propiq.content_items (published_at DESC);
ALTER TABLE propiq.content_items ENABLE ROW LEVEL SECURITY;
ALTER TABLE propiq.content_snapshots ENABLE ROW LEVEL SECURITY;
ALTER TABLE propiq.content_audience ENABLE ROW LEVEL SECURITY;
-- Only the existing server-side database owner should access these tables.
REVOKE ALL ON propiq.content_items, propiq.content_snapshots, propiq.content_audience FROM anon, authenticated;
COMMIT;
