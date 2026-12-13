-- Share links stay visible in Settings, so their token is kept. Share keys read the headline
-- reports only (summary, timeseries, sources). Read and server keys never store their token.
ALTER TABLE api_keys ADD COLUMN share_token TEXT;
