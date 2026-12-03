export async function refreshSession(
  db,
  digest,
  owner,
  previousSecret,
  rotate,
) {
  const holder = crypto.randomUUID();
  const now = Date.now();
  // Acquire only for the token version the caller read. Another Worker may
  // already have rotated it and released its lease.
  const lease = await db
    .prepare(
      `INSERT INTO atlas_session_refresh_leases (digest, holder, expires)
     SELECT digest, ?, ? FROM atlas_sessions
     WHERE digest=? AND owner=? AND secret=? AND expires>?
     ON CONFLICT (digest) DO UPDATE SET holder=excluded.holder, expires=excluded.expires
     WHERE atlas_session_refresh_leases.expires<=?
     RETURNING holder`,
    )
    .bind(holder, now + 25_000, digest, owner, previousSecret, now, now)
    .first();
  if (!lease) return null;

  try {
    let next;
    try {
      next = await rotate();
    } catch {
      return { status: "unavailable" };
    }
    // Only the current holder can commit a rotation or revoke the session.
    // Logout deletes the session and its lease, so a refresh cannot restore it.
    const predicate = `WHERE digest=? AND owner=? AND secret=? AND expires>?
      AND EXISTS (
        SELECT 1 FROM atlas_session_refresh_leases WHERE digest=? AND holder=?
      ) RETURNING digest`;
    const statement = next
      ? db.prepare(`UPDATE atlas_sessions SET secret=? ${predicate}`)
      : db.prepare(`DELETE FROM atlas_sessions ${predicate}`);
    const retryDelays = [100, 500];
    let retries = 0;
    let changed;
    while (true) {
      // GitHub has already invalidated the old token. Retry the same D1
      // write under the lease without exchanging the token again.
      try {
        const params = [
          digest,
          owner,
          previousSecret,
          Date.now(),
          digest,
          holder,
        ];
        changed = await statement
          .bind(...(next ? [next.secret, ...params] : params))
          .first();
        break;
      } catch (error) {
        if (!next || retries === retryDelays.length) throw error;
        await new Promise((resolve) =>
          setTimeout(resolve, retryDelays[retries++]),
        );
      }
    }
    // If a write committed but its response was lost, the old-secret guard
    // now matches nothing and authenticate rereads the committed tokens.
    if (!changed) return null;
    return next
      ? { status: "updated", accessToken: next.accessToken }
      : { status: "revoked" };
  } finally {
    await db
      .prepare(
        "DELETE FROM atlas_session_refresh_leases WHERE digest=? AND holder=?",
      )
      .bind(digest, holder)
      .run();
  }
}
