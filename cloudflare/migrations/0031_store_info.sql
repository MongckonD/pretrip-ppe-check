-- บันทึกเวลาร้านค้า, step 4 (staging first): inside each store the team picks the store type and the number of
-- cases to deliver (shown above "รูปอุปกรณ์ ก่อน / หลัง"). Both may stay empty until filled in.
--   store_type: the same codes as STORE_TYPES (src/lib/storeVisit.ts) — ร้านขายส่ง / ร้านเบ็ดเตล็ด / ร้านอาหาร / โรงแรม
--   cases:      whole number of cases (ลัง) to deliver at this store

ALTER TABLE store_photos ADD COLUMN store_type TEXT
  CHECK (store_type IS NULL OR store_type IN ('wholesale', 'general', 'restaurant', 'hotel'));
ALTER TABLE store_photos ADD COLUMN cases INTEGER
  CHECK (cases IS NULL OR cases BETWEEN 0 AND 100000);
ALTER TABLE store_photos ADD COLUMN info_updated_at TEXT;
