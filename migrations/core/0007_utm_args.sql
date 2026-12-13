-- Five UTM arguments kept after the raw visit partition is dropped.

CREATE TABLE utm_args_daily (
  sid INTEGER NOT NULL,
  day TEXT NOT NULL,
  source TEXT NOT NULL DEFAULT '',
  medium TEXT NOT NULL DEFAULT '',
  campaign TEXT NOT NULL DEFAULT '',
  content TEXT NOT NULL DEFAULT '',
  term TEXT NOT NULL DEFAULT '',
  visitors INTEGER NOT NULL,
  pv INTEGER NOT NULL,
  PRIMARY KEY (sid, day, source, medium, campaign, content, term)
) WITHOUT ROWID;
