-- Per-site digest destination. NULL falls back to the SLACK_WEBHOOK_URL secret.
ALTER TABLE sites ADD COLUMN digest_webhook TEXT;
