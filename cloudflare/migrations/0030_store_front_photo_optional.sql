-- บันทึกเวลาร้านค้า, step 3 (staging first): "ลบ" the store-front photo removes only the photo — the store stays
-- (arrival time, timer, equipment photos) and a new front photo can be taken. So the photo columns may be empty.
--
-- SQLite cannot drop NOT NULL in place: both tables are rebuilt with every row kept.
-- The child table (store_equipment_photos) is set aside FIRST, so dropping store_photos never cascades into it.

CREATE TABLE store_equipment_photos_keep AS SELECT * FROM store_equipment_photos;
DROP TABLE store_equipment_photos;

CREATE TABLE store_photos_new (
  id                     TEXT    PRIMARY KEY DEFAULT (lower(hex(randomblob(16)))),
  photo_date             TEXT    NOT NULL CHECK (date(photo_date) IS photo_date),
  vehicle_id             TEXT    NOT NULL REFERENCES vehicles(id) ON DELETE RESTRICT,
  vehicle_inspection_id  TEXT    REFERENCES vehicle_inspections(id) ON DELETE SET NULL,
  -- the store-front photo: empty after "ลบ" until a new one is taken (all three together)
  r2_key                 TEXT    UNIQUE CHECK (r2_key IS NULL OR (r2_key GLOB 'stores/*' AND length(r2_key) <= 200)),
  content_type           TEXT    CHECK (content_type IS NULL OR content_type IN ('image/jpeg', 'image/png', 'image/webp')),
  size_bytes             INTEGER CHECK (size_bytes IS NULL OR size_bytes BETWEEN 1 AND 5242880),
  taken_at               TEXT    NOT NULL,                                                   -- arrival (server clock, UTC ISO)
  created_by             TEXT    REFERENCES users(id) ON UPDATE CASCADE ON DELETE SET NULL,
  created_at             TEXT    NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ', 'now')),
  photo_replaced_at      TEXT,
  started_at             TEXT,
  ended_at               TEXT,
  CHECK ((r2_key IS NULL) = (content_type IS NULL) AND (r2_key IS NULL) = (size_bytes IS NULL))
) STRICT;
INSERT INTO store_photos_new (id, photo_date, vehicle_id, vehicle_inspection_id, r2_key, content_type, size_bytes,
                              taken_at, created_by, created_at, photo_replaced_at, started_at, ended_at)
  SELECT id, photo_date, vehicle_id, vehicle_inspection_id, r2_key, content_type, size_bytes,
         taken_at, created_by, created_at, photo_replaced_at, started_at, ended_at
    FROM store_photos;
DROP TABLE store_photos;
ALTER TABLE store_photos_new RENAME TO store_photos;

CREATE INDEX store_photos_day_vehicle_idx ON store_photos (photo_date, vehicle_id, taken_at);

CREATE TRIGGER trg_store_photo_check_match BEFORE INSERT ON store_photos FOR EACH ROW
WHEN NEW.vehicle_inspection_id IS NOT NULL AND NOT EXISTS (
  SELECT 1 FROM vehicle_inspections v
   WHERE v.id = NEW.vehicle_inspection_id AND v.inspect_date = NEW.photo_date AND v.vehicle_id = NEW.vehicle_id)
BEGIN
  SELECT RAISE(ABORT, 'STORE_PHOTO_MISMATCH: vehicle_inspection_id must have the same day and vehicle');
END;

CREATE TRIGGER trg_store_photo_timer BEFORE UPDATE OF started_at, ended_at ON store_photos FOR EACH ROW
WHEN NEW.ended_at IS NOT NULL AND (NEW.started_at IS NULL OR NEW.ended_at < NEW.started_at)
BEGIN
  SELECT RAISE(ABORT, 'STORE_TIMER: ended_at needs started_at and must not be earlier');
END;

CREATE TABLE store_equipment_photos (
  store_photo_id  TEXT    NOT NULL REFERENCES store_photos(id) ON DELETE CASCADE,
  slot            TEXT    NOT NULL CHECK (slot IN ('fridge_before', 'fridge_after', 'rack_before', 'rack_after')),
  r2_key          TEXT    NOT NULL UNIQUE CHECK (r2_key GLOB 'stores/*' AND length(r2_key) <= 200),
  content_type    TEXT    NOT NULL CHECK (content_type IN ('image/jpeg', 'image/png', 'image/webp')),
  size_bytes      INTEGER NOT NULL CHECK (size_bytes BETWEEN 1 AND 5242880),
  taken_at        TEXT    NOT NULL,
  created_by      TEXT    REFERENCES users(id) ON UPDATE CASCADE ON DELETE SET NULL,
  PRIMARY KEY (store_photo_id, slot)
) STRICT, WITHOUT ROWID;
INSERT INTO store_equipment_photos SELECT * FROM store_equipment_photos_keep;
DROP TABLE store_equipment_photos_keep;
