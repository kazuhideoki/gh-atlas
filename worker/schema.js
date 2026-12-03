// Bindings on a newly provisioned Site may be available before tables exist.
import cache from "../drizzle/0000_task_map_cache.sql";
import layout from "../drizzle/0001_task_map_layout.sql";
import atlas from "../drizzle/0002_atlas.sql";
import registrationId from "../drizzle/0003_registration_id.sql";
async function ensureRegistrationId(db) {
  const hasColumn = async () => {
    const { results } = await db
      .prepare("PRAGMA table_info(atlas_repos)")
      .all();
    return results.some((column) => column.name === "registration_id");
  };
  if (await hasColumn()) return;
  try {
    await db.prepare(registrationId).run();
  } catch (error) {
    // Another Worker may have migrated the same database concurrently.
    if (!(await hasColumn())) throw error;
  }
}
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
      db
        .batch(ddl)
        .then(() => ensureRegistrationId(db))
        .catch((error) => {
          ready.delete(db);
          throw error;
        }),
    );
  }
  return ready.get(db);
}
