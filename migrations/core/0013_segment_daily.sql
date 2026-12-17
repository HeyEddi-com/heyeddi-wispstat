-- Segment rollups: one day of numbers for visitors who match one value (country US, path /pricing),
-- so a click-to-filter report can cover weeks and not only the few days of raw events.
-- bdim = '' is the segment total. Other bdim rows break it down. bdim = '#cap' holds the number of
-- distinct values that day (visitors column) so a reader can tell "none" from "not in the top 10".
CREATE TABLE segment_daily (
  sid INTEGER NOT NULL,
  day TEXT NOT NULL,
  fdim TEXT NOT NULL,
  fval TEXT NOT NULL,
  bdim TEXT NOT NULL,
  bval TEXT NOT NULL,
  visitors INTEGER NOT NULL DEFAULT 0,
  pv INTEGER NOT NULL DEFAULT 0,
  events INTEGER NOT NULL DEFAULT 0,
  conversions INTEGER NOT NULL DEFAULT 0,
  converters INTEGER NOT NULL DEFAULT 0,
  value_x100 INTEGER NOT NULL DEFAULT 0,
  PRIMARY KEY (sid, day, fdim, fval, bdim, bval)
) WITHOUT ROWID;
