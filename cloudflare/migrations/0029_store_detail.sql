-- บันทึกเวลาร้านค้า, step 2 (staging first): inside each store of store_photos
--   • change the store-front photo (photo_replaced_at; the arrival time taken_at stays)
--   • a timer for the time spent inside the store: started_at / ended_at (server clock)
--   • before / after photos of the equipment: fridge (ตู้เย็น) and rack — table store_equipment_photos
-- Same rule as 0028: the record belongs to the vehicle and the day; the team shares it.

ALTER TABLE store_photos ADD COLUMN photo_replaced_at TEXT;
ALTER TABLE store_photos ADD COLUMN started_at TEXT;
ALTER TABLE store_photos ADD COLUMN ended_at TEXT;

-- the timer can only stop after it started (stopping again / "กดจบผิด" clears ended_at)
CREATE TRIGGER trg_store_photo_timer BEFORE UPDATE OF started_at, ended_at ON store_photos FOR EACH ROW
WHEN NEW.ended_at IS NOT NULL AND (NEW.started_at IS NULL OR NEW.ended_at < NEW.started_at)
BEGIN
  SELECT RAISE(ABORT, 'STORE_TIMER: ended_at needs started_at and must not be earlier');
END;

CREATE TABLE store_equipment_photos (
  store_photo_id  TEXT    NOT NULL REFERENCES store_photos(id) ON DELETE CASCADE,
  -- ตู้เย็น ก่อน / หลัง · Rack ก่อน / หลัง
  slot            TEXT    NOT NULL CHECK (slot IN ('fridge_before', 'fridge_after', 'rack_before', 'rack_after')),
  r2_key          TEXT    NOT NULL UNIQUE CHECK (r2_key GLOB 'stores/*' AND length(r2_key) <= 200),
  content_type    TEXT    NOT NULL CHECK (content_type IN ('image/jpeg', 'image/png', 'image/webp')),
  size_bytes      INTEGER NOT NULL CHECK (size_bytes BETWEEN 1 AND 5242880),
  taken_at        TEXT    NOT NULL,                                                   -- server clock (UTC ISO)
  created_by      TEXT    REFERENCES users(id) ON UPDATE CASCADE ON DELETE SET NULL,
  PRIMARY KEY (store_photo_id, slot)
) STRICT, WITHOUT ROWID;
