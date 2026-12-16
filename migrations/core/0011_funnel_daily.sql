-- Visitors reaching each funnel step on one day, written when the day closes.
-- Raw events live about 3 days, so this is what lets a funnel cover a longer range.
CREATE TABLE funnel_daily (
  sid INTEGER NOT NULL,
  funnel_id INTEGER NOT NULL,
  day TEXT NOT NULL,
  step INTEGER NOT NULL,
  visitors INTEGER NOT NULL DEFAULT 0,
  PRIMARY KEY (sid, funnel_id, day, step)
) WITHOUT ROWID;
CREATE INDEX idx_funnel_daily_day ON funnel_daily(sid, day);
