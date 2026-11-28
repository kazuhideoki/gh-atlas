// Bindings on a newly provisioned Site may be available before tables exist.
import cache from "../drizzle/0000_task_map_cache.sql";
import layout from "../drizzle/0001_task_map_layout.sql";
import atlas from "../drizzle/0002_atlas.sql";
let ready;
export function prepareDatabase(db) {
  if (!ready) {
    const ddl = [cache, layout, atlas]
      .flatMap((sql) => sql.split("--> statement-breakpoint"))
      .map((sql) =>
        db.prepare(
          sql.trim().replace(/^CREATE TABLE /, "CREATE TABLE IF NOT EXISTS "),
        ),
      );
    ready = db.batch(ddl).catch((error) => {
      ready = undefined;
      throw error;
    });
  }
  return ready;
}
