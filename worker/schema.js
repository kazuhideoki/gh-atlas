// Bindings on a newly provisioned Site may be available before tables exist.
import cache from "../drizzle/0000_task_map_cache.sql";
import layout from "../drizzle/0001_task_map_layout.sql";
import atlas from "../drizzle/0002_atlas.sql";
const ready = new WeakMap();
export function prepareDatabase(db) {
  if (!ready.has(db)) {
    const ddl = [cache, layout, atlas]
      .flatMap((sql) => sql.split("--> statement-breakpoint"))
      .map((sql) =>
        db.prepare(
          sql.trim().replace(/^CREATE TABLE /, "CREATE TABLE IF NOT EXISTS "),
        ),
      );
    ddl.push(
      db.prepare(`CREATE TABLE IF NOT EXISTS atlas_session_refresh_leases (
        digest TEXT PRIMARY KEY REFERENCES atlas_sessions(digest) ON DELETE CASCADE,
        holder TEXT NOT NULL,
        expires INTEGER NOT NULL
      )`),
    );
    ready.set(
      db,
      db.batch(ddl).catch((error) => {
        ready.delete(db);
        throw error;
      }),
    );
  }
  return ready.get(db);
}
