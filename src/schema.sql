PRAGMA foreign_keys = ON;

CREATE TABLE IF NOT EXISTS trips (
  id         TEXT PRIMARY KEY NOT NULL,
  title      TEXT NOT NULL CHECK (length(trim(title)) BETWEEN 1 AND 80),
  created_at TEXT NOT NULL,
  updated_at TEXT NOT NULL
) STRICT;

CREATE TABLE IF NOT EXISTS stops (
  id         TEXT PRIMARY KEY NOT NULL,
  trip_id    TEXT NOT NULL REFERENCES trips(id) ON DELETE CASCADE,
  position   INTEGER NOT NULL CHECK (position > 0),
  name       TEXT NOT NULL CHECK (length(trim(name)) BETWEEN 1 AND 80),
  visited    INTEGER NOT NULL DEFAULT 0 CHECK (visited IN (0, 1)),
  created_at TEXT NOT NULL,
  updated_at TEXT NOT NULL
) STRICT;

CREATE UNIQUE INDEX IF NOT EXISTS stops_by_trip ON stops(trip_id, position);
CREATE INDEX IF NOT EXISTS trips_by_date ON trips(created_at DESC, id);
