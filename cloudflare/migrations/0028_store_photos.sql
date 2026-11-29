-- บันทึกเวลาร้านค้า (new staff page, built from scratch): a photo of the store front, taken on arrival,
-- as proof the team really worked at that store. No form: the photo and the server time are the record.
--
-- The record belongs to the VEHICLE and the day (like store_visits): everyone on that day's vehicle check
-- (D-Man / Helper 1 / Helper 2, or whoever saved the check) sees the same list. Each row keeps who took it.
-- The photo file is in R2 (bucket PHOTOS) under its own prefix "stores/…", so the nightly orphan-photo
-- cleanup (which only looks at vehicle-check photo names) never touches it.

CREATE TABLE store_photos (
  id                     TEXT    PRIMARY KEY DEFAULT (lower(hex(randomblob(16)))),
  photo_date             TEXT    NOT NULL CHECK (date(photo_date) IS photo_date),          -- Thai day it was taken
  vehicle_id             TEXT    NOT NULL REFERENCES vehicles(id) ON DELETE RESTRICT,
  vehicle_inspection_id  TEXT    REFERENCES vehicle_inspections(id) ON DELETE SET NULL,     -- the team's check that day
  r2_key                 TEXT    NOT NULL UNIQUE CHECK (r2_key GLOB 'stores/*' AND length(r2_key) <= 200),
  content_type           TEXT    NOT NULL CHECK (content_type IN ('image/jpeg', 'image/png', 'image/webp')),
  size_bytes             INTEGER NOT NULL CHECK (size_bytes BETWEEN 1 AND 5242880),
  taken_at               TEXT    NOT NULL,                                                  -- server clock (UTC ISO)
  created_by             TEXT    REFERENCES users(id) ON UPDATE CASCADE ON DELETE SET NULL,
  created_at             TEXT    NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ', 'now'))
) STRICT;

-- the team list of one vehicle on one day, in the order the photos were taken
CREATE INDEX store_photos_day_vehicle_idx ON store_photos (photo_date, vehicle_id, taken_at);

-- the check it hangs on must be the same day and vehicle
CREATE TRIGGER trg_store_photo_check_match BEFORE INSERT ON store_photos FOR EACH ROW
WHEN NEW.vehicle_inspection_id IS NOT NULL AND NOT EXISTS (
  SELECT 1 FROM vehicle_inspections v
   WHERE v.id = NEW.vehicle_inspection_id AND v.inspect_date = NEW.photo_date AND v.vehicle_id = NEW.vehicle_id)
BEGIN
  SELECT RAISE(ABORT, 'STORE_PHOTO_MISMATCH: vehicle_inspection_id must have the same day and vehicle');
END;
