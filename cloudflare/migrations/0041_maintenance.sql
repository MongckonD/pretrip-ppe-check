-- ซ่อมบำรุงรถ (admin tab, switch FEATURE_MAINTENANCE, staging first): service intervals by distance.
-- The current odometer is not stored here: it is the latest reading the teams already send
-- (morning vehicle check vehicle_inspections.mileage, evening trip_return_mileages.mileage).
-- An admin records each service done (date + odometer); next due = last service km + interval_km.

-- what to service and how often (admin may change the numbers; turn an item off with active = 0, never delete)
CREATE TABLE maintenance_items (
  code         TEXT    PRIMARY KEY CHECK (length(code) BETWEEN 1 AND 20 AND code = lower(trim(code))),
  name         TEXT    NOT NULL CHECK (length(trim(name)) BETWEEN 1 AND 60),
  interval_km  INTEGER NOT NULL CHECK (interval_km BETWEEN 500 AND 500000),
  warn_km      INTEGER NOT NULL CHECK (warn_km BETWEEN 0 AND 100000),     -- "ใกล้ถึง" this many km before due
  sort_order   INTEGER NOT NULL DEFAULT 0,
  active       INTEGER NOT NULL DEFAULT 1 CHECK (active IN (0, 1)),
  updated_at   TEXT    NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ', 'now')),
  CHECK (warn_km < interval_km)
) STRICT, WITHOUT ROWID;

-- starting values (6-wheel diesel delivery trucks, stop-and-go city use):
--   oil  every 10,000 km (maker range 10,000–15,000 km for normal use; short trips with many stops = the low end), warn 1,000 km before
--   tire every 60,000 km (truck tyres usually 50,000–80,000 km; still replace earlier when tread < 3 mm), warn 5,000 km before
INSERT INTO maintenance_items (code, name, interval_km, warn_km, sort_order) VALUES
  ('oil',  'ถ่ายน้ำมันเครื่อง + เปลี่ยนไส้กรอง', 10000, 1000, 1),
  ('tire', 'เปลี่ยนยาง',                     60000, 5000, 2);

-- each service done
CREATE TABLE maintenance_records (
  id          TEXT    PRIMARY KEY DEFAULT (lower(hex(randomblob(16)))),
  vehicle_id  TEXT    NOT NULL REFERENCES vehicles(id) ON DELETE RESTRICT,
  item_code   TEXT    NOT NULL REFERENCES maintenance_items(code) ON DELETE RESTRICT,
  done_date   TEXT    NOT NULL CHECK (date(done_date) IS done_date),
  mileage     INTEGER NOT NULL CHECK (mileage BETWEEN 0 AND 9999999),
  note        TEXT    CHECK (note IS NULL OR length(note) BETWEEN 1 AND 200),
  created_by  TEXT    REFERENCES users(id) ON UPDATE CASCADE ON DELETE SET NULL,
  created_at  TEXT    NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ', 'now'))
) STRICT;
CREATE INDEX maintenance_records_vehicle_idx ON maintenance_records (vehicle_id, item_code, mileage);

CREATE TRIGGER trg_maintenance_items_touch AFTER UPDATE ON maintenance_items FOR EACH ROW
WHEN NEW.updated_at IS OLD.updated_at
BEGIN
  UPDATE maintenance_items SET updated_at = strftime('%Y-%m-%dT%H:%M:%fZ', 'now') WHERE code = NEW.code;
END;
