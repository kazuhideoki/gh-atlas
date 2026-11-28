// Saved cursors are only prefetch hints. Always follow this run's actual pageInfo
// so deletion, transfer, insertion and stale hints cannot skip a page.
export async function readPages(
  read,
  { hints = [], concurrency = 6, stop = () => false } = {},
) {
  const pending = new Map();
  const candidates = [
    ...new Set([
      null,
      ...(Array.isArray(hints)
        ? hints.filter((cursor) => typeof cursor === "string")
        : []),
    ]),
  ];
  let index = 0;
  function prime() {
    while (pending.size < concurrency && index < candidates.length) {
      const cursor = candidates[index++];
      pending.set(
        cursor,
        read(cursor).then(
          (page) => ({ page }),
          (error) => ({ error }),
        ),
      );
    }
  }
  prime();
  const cursors = [],
    seen = new Set();
  let cursor = null;
  do {
    if (seen.has(cursor)) throw new Error("Repeated GitHub page cursor");
    seen.add(cursor);
    const prefetched = pending.get(cursor);
    const result = prefetched ? await prefetched : { page: await read(cursor) };
    if (result.error) throw result.error;
    const page = result.page;
    if (
      !Array.isArray(page?.nodes) ||
      typeof page.pageInfo?.hasNextPage !== "boolean"
    )
      throw new Error("Repository unavailable or incomplete response");
    cursors.push(cursor);
    if (stop(page) || !page.pageInfo.hasNextPage) break;
    const next = page.pageInfo.endCursor;
    if (typeof next !== "string" || !next)
      throw new Error("GitHub page cursor missing");
    pending.delete(cursor);
    // Replenish only after following a hint, keeping speculative work bounded
    // when GitHub changes the page boundaries.
    if (prefetched) prime();
    cursor = next;
  } while (cursor !== null);
  return { cursors };
}
