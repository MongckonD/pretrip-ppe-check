-- วางกรวย + หนุนล้อ (0038), changed: not a fixed front / rear pair any more — the team takes as many photos as needed
-- (1 to 10 per store). "เริ่มจับเวลาในร้าน" needs at least 1 (switch FEATURE_STORE_SAFETY, checked by the Worker).
--
-- SQLite cannot change a primary key in place: the table is rebuilt and every existing row is kept (slot dropped).

CREATE TABLE store_safety_photos_new (
  id              TEXT    PRIMARY KEY DEFAULT (lower(hex(randomblob(16)))),
  store_photo_id  TEXT    NOT NULL REFERENCES store_photos(id) ON DELETE CASCADE,
  r2_key          TEXT    NOT NULL UNIQUE CHECK (r2_key GLOB 'stores/*' AND length(r2_key) <= 200),
  content_type    TEXT    NOT NULL CHECK (content_type IN ('image/jpeg', 'image/png', 'image/webp')),
  size_bytes      INTEGER NOT NULL CHECK (size_bytes BETWEEN 1 AND 5242880),
  taken_at        TEXT    NOT NULL,                                                   -- server clock (UTC ISO)
  created_by      TEXT    REFERENCES users(id) ON UPDATE CASCADE ON DELETE SET NULL
) STRICT;
INSERT INTO store_safety_photos_new (store_photo_id, r2_key, content_type, size_bytes, taken_at, created_by)
  SELECT store_photo_id, r2_key, content_type, size_bytes, taken_at, created_by FROM store_safety_photos;
DROP TABLE store_safety_photos;
ALTER TABLE store_safety_photos_new RENAME TO store_safety_photos;

CREATE INDEX store_safety_photos_store_idx ON store_safety_photos (store_photo_id, taken_at);

-- at most 10 photos per store
CREATE TRIGGER trg_store_safety_max BEFORE INSERT ON store_safety_photos FOR EACH ROW
WHEN (SELECT count(*) FROM store_safety_photos WHERE store_photo_id = NEW.store_photo_id) >= 10
BEGIN
  SELECT RAISE(ABORT, 'STORE_SAFETY_MAX: at most 10 photos per store');
END;
