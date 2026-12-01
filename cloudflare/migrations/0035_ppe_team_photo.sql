-- 0035 (2026-11-30): PPE team photo — one photo of the whole team per vehicle per day, as proof the PPE check was done.
-- Required when PPE is saved (worker/routes.ts savePpeInspections). The file is uploaded like the vehicle-check photos
-- (POST /api/photos, slot "ppe": 2026-11/2026-11-30/<plate>/20261130-0812_<plate>_ppe_a1b2c3.jpg), so the nightly
-- clean-up keeps it once this row points at it (USED_PHOTO_KEYS_SQL).

CREATE TABLE ppe_team_photos (
  inspect_date  TEXT NOT NULL CHECK (date(inspect_date) IS inspect_date),
  vehicle_id    TEXT NOT NULL REFERENCES vehicles(id) ON DELETE RESTRICT,
  r2_key        TEXT NOT NULL UNIQUE CHECK (length(r2_key) BETWEEN 10 AND 200),
  taken_at      TEXT NOT NULL,                                    -- when it was saved (server clock, UTC ISO)
  created_by    TEXT REFERENCES users(id) ON UPDATE CASCADE ON DELETE SET NULL,
  PRIMARY KEY (inspect_date, vehicle_id)
) STRICT, WITHOUT ROWID;
