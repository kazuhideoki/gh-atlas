// The document is deliberately last-write-wins; no per-card merge or versions.
export const MAX_LAYOUT_BYTES = 512 * 1024;
export function validPositions(value) {
  return (
    value !== null &&
    typeof value === "object" &&
    !Array.isArray(value) &&
    Object.keys(value).length <= 5000 &&
    Object.entries(value).every(
      ([id, p]) =>
        id.length > 0 &&
        id.length <= 300 &&
        p &&
        typeof p === "object" &&
        Number.isFinite(p.x) &&
        Number.isFinite(p.y) &&
        Math.abs(p.x) <= 1e7 &&
        Math.abs(p.y) <= 1e7,
    )
  );
}
export function cleanPositions(value) {
  if (!validPositions(value)) throw new Error("Invalid layout");
  return Object.fromEntries(
    Object.entries(value).map(([id, p]) => [id, { x: p.x, y: p.y }]),
  );
}
export class LayoutStore {
  constructor(db, repo, registrationId) {
    this.db = db;
    this.repo = repo;
    this.registrationId = registrationId;
  }
  async read() {
    const row = await this.db
      .prepare(
        `SELECT positions FROM atlas_repos LEFT JOIN task_map_layout USING (repo)
                WHERE atlas_repos.repo = ? AND registration_id = ?`,
      )
      .bind(this.repo, this.registrationId)
      .first();
    // A missing registration is stale. A registered repo may have no layout yet.
    if (!row) return undefined;
    return row.positions === null ? null : JSON.parse(row.positions);
  }
  async write(positions, initialize = false) {
    const assignment = initialize
      ? "task_map_layout.positions"
      : "excluded.positions";
    const row = await this.db
      .prepare(
        `
      INSERT INTO task_map_layout (repo, positions)
      SELECT repo, ? FROM atlas_repos WHERE repo = ? AND registration_id = ?
      ON CONFLICT(repo) DO UPDATE SET positions = ${assignment}
      RETURNING positions
    `,
      )
      .bind(JSON.stringify(positions), this.repo, this.registrationId)
      .first();
    return row ? JSON.parse(row.positions) : null;
  }
}
export async function layoutApi(request, store) {
  const json = (body, status = 200) =>
    Response.json(body, {
      status,
      headers: { "Cache-Control": "private, no-store" },
    });
  const stale = () =>
    json(
      {
        error: "リポジトリの登録が変わりました。画面を再読み込みしてください。",
      },
      409,
    );
  if (
    (request.headers.get("X-Atlas-Registration") ?? "legacy") !==
    store.registrationId
  )
    return stale();
  if (request.method === "GET") {
    try {
      const positions = await store.read();
      return positions === undefined ? stale() : json({ positions });
    } catch {
      return json({ error: "配置を取得できません。" }, 503);
    }
  }
  if (!["PUT", "POST"].includes(request.method))
    return json({ error: "Method not allowed" }, 405);
  const origin = request.headers.get("origin");
  if (
    request.headers.get("x-task-map") !== "layout" ||
    (origin && origin !== new URL(request.url).origin) ||
    request.headers.get("sec-fetch-site") === "cross-site"
  )
    return json({ error: "Forbidden" }, 403);
  let positions;
  try {
    const reader = request.body?.getReader();
    if (!reader) return json({ error: "Invalid layout" }, 400);
    const chunks = [];
    let size = 0;
    while (true) {
      const { done, value } = await reader.read();
      if (done) break;
      size += value.byteLength;
      if (size > MAX_LAYOUT_BYTES) {
        await reader.cancel();
        return json({ error: "Layout too large" }, 413);
      }
      chunks.push(value);
    }
    const bytes = new Uint8Array(size);
    let offset = 0;
    for (const chunk of chunks) {
      bytes.set(chunk, offset);
      offset += chunk.length;
    }
    positions = cleanPositions(
      JSON.parse(new TextDecoder().decode(bytes)).positions,
    );
  } catch {
    return json({ error: "Invalid layout" }, 400);
  }
  try {
    const saved = await store.write(positions, request.method === "POST");
    return saved === null ? stale() : json({ positions: saved });
  } catch {
    return json({ error: "配置を保存できません。" }, 503);
  }
}
