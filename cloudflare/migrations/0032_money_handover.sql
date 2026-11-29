-- บันทึกเวลาการทำงาน (staging first): "ส่งมอบเงินที่สาขา" — a time stamp, not a timer.
-- One press = the server time when the team handed the money over at the branch, for that vehicle's work day.
-- Kept in its own table (not a new column on trip_activities), so the live site keeps working unchanged until
-- this is released there. One row per work day; "กดผิด" removes it so it can be pressed again.

CREATE TABLE trip_money_handovers (
  trip_activity_id  TEXT    PRIMARY KEY REFERENCES trip_activities(id) ON DELETE CASCADE,
  handed_at         TEXT    NOT NULL,                                                   -- server clock (UTC ISO)
  handed_by         TEXT    REFERENCES users(id) ON UPDATE CASCADE ON DELETE SET NULL,
  created_at        TEXT    NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ', 'now'))
) STRICT, WITHOUT ROWID;
