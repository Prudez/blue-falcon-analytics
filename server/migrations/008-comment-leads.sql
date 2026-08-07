-- Dedup guard so re-syncing the same post doesn't re-insert the same
-- comment as a new lead every time.
ALTER TABLE propiq.leads
  ADD COLUMN IF NOT EXISTS external_comment_id text UNIQUE;
