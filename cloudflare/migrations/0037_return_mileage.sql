-- เลขไมล์กลับถึงสาขา (staging first, switch FEATURE_RETURN_MILEAGE): the odometer reading when the vehicle is back
-- at the branch, with a photo of the dashboard as proof. One row per work day (trip_activities); the team may correct
-- it the same day. Distance of the day = this mileage − the morning vehicle check's mileage (computed, not stored).
-- With the switch on, "จบงาน" needs this row (an admin may still end the work day for the team).

CREATE TABLE trip_return_mileages (
  trip_activity_id  TEXT    PRIMARY KEY REFERENCES trip_activities(id) ON DELETE CASCADE,
  mileage           INTEGER NOT NULL CHECK (mileage BETWEEN 0 AND 9999999),
  r2_key            TEXT    NOT NULL UNIQUE CHECK (length(r2_key) BETWEEN 10 AND 200),   -- dashboard photo in R2
  recorded_at       TEXT    NOT NULL,                                                  -- server clock (UTC ISO), last save
  recorded_by       TEXT    REFERENCES users(id) ON UPDATE CASCADE ON DELETE SET NULL,
  created_at        TEXT    NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ', 'now'))
) STRICT, WITHOUT ROWID;
