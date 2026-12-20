-- Public edition uses actual publishing time, not recommendation time or reading time.
CREATE INDEX IF NOT EXISTS idx_bookmarks_public_published_at
ON bookmarks(published_at DESC,id DESC)
WHERE stage>=3 AND published_at IS NOT NULL;
