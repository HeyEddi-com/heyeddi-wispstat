-- WS-11: heat cells are page-relative and split by device class.
-- device '' marks rows written before this change. Those cells were viewport-relative,
-- so they cannot be converted and are reported separately.

CREATE TABLE heat_daily_new (
  sid INTEGER NOT NULL,
  day TEXT NOT NULL,
  path TEXT NOT NULL,
  device TEXT NOT NULL DEFAULT '',
  gx INTEGER NOT NULL,
  gy INTEGER NOT NULL,
  clicks INTEGER NOT NULL DEFAULT 0,
  PRIMARY KEY (sid, day, path, device, gx, gy)
) WITHOUT ROWID;

INSERT INTO heat_daily_new (sid, day, path, device, gx, gy, clicks)
SELECT sid, day, path, '', gx, gy, clicks FROM heat_daily;

DROP TABLE heat_daily;
ALTER TABLE heat_daily_new RENAME TO heat_daily;
CREATE INDEX idx_heat_daily_day ON heat_daily(sid, day);
