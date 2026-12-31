-- Persist a public clock for each first-publication event, independent of feed
-- membership. Include previously unpublished rows so a later re-publication
-- cannot take a different time. Retain the allocated slot even on deletion.
CREATE TABLE IF NOT EXISTS bookmark_rss_publications (
  bookmark_id TEXT PRIMARY KEY,
  day TEXT NOT NULL,
  ordinal INTEGER NOT NULL CHECK (ordinal BETWEEN 0 AND 4979),
  UNIQUE(day,ordinal)
);

-- Existing bookmarks get one global ordering by original public timestamp.
WITH ranked AS (
  SELECT id, date(published_at,'+8 hours') AS day,
    row_number() OVER (
      PARTITION BY date(published_at,'+8 hours')
      ORDER BY published_at,id
    )-1 AS ordinal
  FROM bookmarks WHERE published_at IS NOT NULL
)
INSERT INTO bookmark_rss_publications(bookmark_id,day,ordinal)
SELECT id,day,ordinal FROM ranked
WHERE NOT EXISTS (
  SELECT 1 FROM bookmark_rss_publications p WHERE p.bookmark_id=ranked.id
);

-- SQLite serializes these writes. The unique day/ordinal key is also the
-- allocation index; a minute is reserved globally, not per RSS subscription.
CREATE TRIGGER IF NOT EXISTS bookmark_rss_insert
AFTER INSERT ON bookmarks
WHEN NEW.published_at IS NOT NULL AND NOT EXISTS (
  SELECT 1 FROM bookmark_rss_publications p WHERE p.bookmark_id=NEW.id
)
BEGIN
  INSERT INTO bookmark_rss_publications(bookmark_id,day,ordinal)
  SELECT NEW.id,date(NEW.published_at,'+8 hours'),COALESCE(MAX(ordinal)+1,0)
  FROM bookmark_rss_publications WHERE day=date(NEW.published_at,'+8 hours');
END;

CREATE TRIGGER IF NOT EXISTS bookmark_rss_first_publication
AFTER UPDATE OF published_at ON bookmarks
WHEN NEW.published_at IS NOT NULL AND NOT EXISTS (
  SELECT 1 FROM bookmark_rss_publications p WHERE p.bookmark_id=NEW.id
)
BEGIN
  INSERT INTO bookmark_rss_publications(bookmark_id,day,ordinal)
  SELECT NEW.id,date(NEW.published_at,'+8 hours'),COALESCE(MAX(ordinal)+1,0)
  FROM bookmark_rss_publications WHERE day=date(NEW.published_at,'+8 hours');
END;
