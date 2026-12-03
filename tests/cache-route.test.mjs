import { test } from "node:test";
import assert from "node:assert/strict";
import { route } from "../worker/router.js";

test("registered cache reads survive a GitHub outage; refresh and writes still verify access", async (t) => {
  const repo = "example/project";
  const snapshot = { repo, issues: [{ number: 1 }] };
  const positions = { root: { x: 3, y: 5 } };
  const rows = {
    atlas_repos: {
      repo,
      github_id: 123,
      writable: 1,
      registration_id: "legacy",
    },
    task_map_cache: { snapshot: JSON.stringify(snapshot) },
    task_map_layout: { positions: JSON.stringify(positions) },
  };
  const DB = {
    prepare: (sql) => ({
      bind: (key) => ({
        first: () => {
          assert.equal(key, repo);
          if (sql.includes("JOIN task_map_layout")) return rows.task_map_layout;
          return rows[sql.match(/FROM (\w+)/i)[1]];
        },
      }),
    }),
  };
  const upstream = t.mock.method(globalThis, "fetch", () =>
    Response.json({}, { status: 429 }),
  );
  const origin = "https://atlas.example";
  const call = (resource, method = "GET") =>
    route(
      new Request(origin + "/api/repos/" + repo + resource, {
        method,
        headers: { origin, "content-type": "application/json" },
        ...(method === "PATCH" ? { body: '{"writable":true}' } : {}),
      }),
      { DB },
      {},
      "test-token",
    );
  for (const [path, key, expected] of [
    ["/snapshot", "snapshot", snapshot],
    ["/layout", "positions", positions],
  ]) {
    const response = await call(path);
    assert.equal(response.headers.get("X-Atlas-Repo"), repo);
    assert.deepEqual((await response.json())[key], expected);
  }
  assert.equal(upstream.mock.callCount(), 0);
  for (const [path, method] of [
    ["/refresh", "POST"],
    ["/issues/1/status", "POST"],
    ["", "PATCH"],
  ]) {
    assert.equal((await call(path, method)).status, 429);
  }
  assert.equal(upstream.mock.callCount(), 3);
});
