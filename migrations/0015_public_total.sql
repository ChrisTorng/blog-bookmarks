-- One bounded initialization, then O(1) public total reads and updates.
CREATE TABLE bookmark_public_total (
  singleton INTEGER PRIMARY KEY CHECK(singleton = 1),
  n INTEGER NOT NULL CHECK(n >= 0)
);
INSERT INTO bookmark_public_total SELECT 1, COUNT(*) FROM bookmarks WHERE stage >= 3;
CREATE TRIGGER bookmark_public_total_insert AFTER INSERT ON bookmarks
WHEN NEW.stage >= 3
BEGIN
  UPDATE bookmark_public_total SET n = n + 1 WHERE singleton = 1;
END;
CREATE TRIGGER bookmark_public_total_delete AFTER DELETE ON bookmarks
WHEN OLD.stage >= 3
BEGIN
  UPDATE bookmark_public_total SET n = n - 1 WHERE singleton = 1;
END;
CREATE TRIGGER bookmark_public_total_stage AFTER UPDATE OF stage ON bookmarks
WHEN (OLD.stage >= 3) <> (NEW.stage >= 3)
BEGIN
  UPDATE bookmark_public_total SET n = n + CASE WHEN NEW.stage >= 3 THEN 1 ELSE -1 END WHERE singleton = 1;
END;
