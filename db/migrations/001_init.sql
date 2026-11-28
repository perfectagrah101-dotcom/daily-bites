-- The Daily Bites & Sips: orders, admin settings and uploaded photos.
-- Applied automatically by lib/migrate.js (tracked in schema_migrations).

-- Customer orders; the full order is kept in `data`.
CREATE TABLE IF NOT EXISTS orders (
  number          text PRIMARY KEY,
  idempotency_key text UNIQUE,
  data            jsonb NOT NULL,
  created_at      timestamptz NOT NULL DEFAULT now(),
  updated_at      timestamptz NOT NULL DEFAULT now()
);

-- Prices and photo choices made on the admin page ('prices', 'photos').
CREATE TABLE IF NOT EXISTS settings (
  key        text PRIMARY KEY,
  value      jsonb NOT NULL,
  updated_at timestamptz NOT NULL DEFAULT now()
);

-- Photos uploaded on the admin page, named by the SHA-256 of their bytes.
CREATE TABLE IF NOT EXISTS photo_files (
  name         text PRIMARY KEY,
  content_type text NOT NULL,
  data         bytea NOT NULL,
  created_at   timestamptz NOT NULL DEFAULT now()
);
