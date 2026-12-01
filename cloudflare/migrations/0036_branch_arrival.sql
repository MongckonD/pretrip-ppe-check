-- บันทึกเวลาการทำงาน (staging first): "ถึงสาขา" — a time stamp, not a timer, shown above "ส่งมอบเงินที่สาขา".
-- One press = the server time when the team arrived back at the branch, for that vehicle's work day.
-- Same shape and rules as trip_money_handovers (0032): one row per work day; "กดผิด" removes it so it can be pressed again.

CREATE TABLE trip_branch_arrivals (
  trip_activity_id  TEXT    PRIMARY KEY REFERENCES trip_activities(id) ON DELETE CASCADE,
  arrived_at        TEXT    NOT NULL,                                                   -- server clock (UTC ISO)
  arrived_by        TEXT    REFERENCES users(id) ON UPDATE CASCADE ON DELETE SET NULL,
  created_at        TEXT    NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ', 'now'))
) STRICT, WITHOUT ROWID;
