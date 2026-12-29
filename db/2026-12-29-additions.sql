-- Two new, empty tables for a database that already exists. Only adds: nothing is changed or deleted, and running
-- it twice does no harm. Paste it into the Neon SQL Editor, or: psql "$DATABASE_URL" -f db/2026-12-29-additions.sql
-- The app tries to create them itself; this file is for a database user that may not create tables.
-- The same tables are in schema.sql, for a new database.

-- Password attempts per account and per address (src/lib/loginLimit.ts). Keys are hashes.
CREATE TABLE IF NOT EXISTS login_attempts (
  key      TEXT PRIMARY KEY,
  attempts INT NOT NULL,
  ends_at  TIMESTAMPTZ NOT NULL
);

-- Cloud copies of removed clips, waiting to be deleted (src/lib/cloudCleanup.ts). A copy that is used again
-- is taken off this list; it is deleted only after some days and only when no project uses it.
CREATE TABLE IF NOT EXISTS cloud_deletions (
  public_id TEXT PRIMARY KEY,
  user_id   UUID NOT NULL,
  marked_at TIMESTAMPTZ NOT NULL DEFAULT now()
);
