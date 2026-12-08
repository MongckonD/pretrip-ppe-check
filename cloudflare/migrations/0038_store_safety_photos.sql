-- บันทึกเวลาร้านค้า: safety before the timer inside a store — the team puts out traffic cones and wheel chocks,
-- then takes 2 photos of the truck: front (หน้ารถ) and rear (ท้ายรถ). With the switch FEATURE_STORE_SAFETY on,
-- "เริ่มจับเวลาในร้าน" needs both photos.
-- Same shape as store_equipment_photos (0029/0030): one row per store and slot, removed with its store.

CREATE TABLE store_safety_photos (
  store_photo_id  TEXT    NOT NULL REFERENCES store_photos(id) ON DELETE CASCADE,
  slot            TEXT    NOT NULL CHECK (slot IN ('safety_front', 'safety_rear')),
  r2_key          TEXT    NOT NULL UNIQUE CHECK (r2_key GLOB 'stores/*' AND length(r2_key) <= 200),
  content_type    TEXT    NOT NULL CHECK (content_type IN ('image/jpeg', 'image/png', 'image/webp')),
  size_bytes      INTEGER NOT NULL CHECK (size_bytes BETWEEN 1 AND 5242880),
  taken_at        TEXT    NOT NULL,                                                   -- server clock (UTC ISO)
  created_by      TEXT    REFERENCES users(id) ON UPDATE CASCADE ON DELETE SET NULL,
  PRIMARY KEY (store_photo_id, slot)
) STRICT, WITHOUT ROWID;
