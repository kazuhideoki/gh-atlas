CREATE TABLE task_map_cache (
  repo TEXT PRIMARY KEY NOT NULL,
  snapshot TEXT,
  lease TEXT NOT NULL DEFAULT '',
  lease_until INTEGER NOT NULL DEFAULT 0,
  last_attempt INTEGER NOT NULL DEFAULT 0,
  error TEXT NOT NULL DEFAULT ''
);
