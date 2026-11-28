CREATE TABLE atlas_repos (repo TEXT PRIMARY KEY COLLATE NOCASE, github_id INTEGER NOT NULL UNIQUE, writable INTEGER NOT NULL DEFAULT 0);
--> statement-breakpoint
CREATE TABLE atlas_sessions (digest TEXT PRIMARY KEY, owner TEXT NOT NULL, secret TEXT NOT NULL, expires INTEGER NOT NULL);
