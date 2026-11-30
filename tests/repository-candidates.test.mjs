import assert from "node:assert/strict";
import test from "node:test";
import { repositoryCandidates } from "../worker/repository-candidates.js";
import { route } from "../worker/router.js";

const origin = "https://atlas.test";
const endpoint = origin + "/api/repos/candidates";
const page = (path, number = 1) => `${path}?per_page=100&page=${number}`;
const next = (path) => ({
  Link: `<https://api.github.com${page(path, 2)}>; rel="next"`,
});
const repo = (id, full_name, fields) => ({
  id,
  full_name,
  private: false,
  archived: false,
  fork: false,
  updated_at: "2026-11-29T11:00:00Z",
  ...fields,
});
const database = (all) => ({
  prepare(sql) {
    assert.equal(sql, "SELECT github_id,repo FROM atlas_repos");
    return { all: () => ({ results: all() }) };
  },
});

test("candidate route authenticates, follows pagination, refreshes and keeps registration marks current", async (t) => {
  let calls = 0;
  let registered = [];
  let fail = false;
  t.mock.method(globalThis, "fetch", (url, { headers }) => {
    calls++;
    const github = new URL(url);
    assert.equal(github.origin, "https://api.github.com");
    if (headers.Authorization === "Bearer other-token")
      return Response.json([]);
    assert.equal(headers.Authorization, "Bearer local-test-token");
    if (github.pathname + github.search === page("/user/repos"))
      return Response.json([repo(1, "owner/first")], {
        headers: next("/user/repos"),
      });
    assert.equal(github.pathname + github.search, page("/user/repos", 2));
    if (fail) return new Response(null, { status: 429 });
    return Response.json([
      repo(2, "team/second", { private: true, archived: true, fork: true }),
    ]);
  });
  const env = {
    DB: database(() => registered),
    GITHUB_APP_SLUG: "ignored-in-local-mode",
    GITHUB_APP_CLIENT_ID: "test-client",
    GITHUB_APP_CLIENT_SECRET: "test-secret",
    GH_ATLAS_OWNER_ID: "123",
    GH_ATLAS_SECRET: Buffer.alloc(32).toString("base64"),
  };
  const get = (token) => route(new Request(endpoint), env, {}, token);
  const refresh = () =>
    route(
      new Request(endpoint, { method: "POST", headers: { Origin: origin } }),
      env,
      {},
      "local-test-token",
    );
  assert.equal((await get()).status, 401);
  assert.equal(
    (
      await route(
        new Request(endpoint, { method: "POST" }),
        env,
        {},
        "local-test-token",
      )
    ).status,
    403,
  );
  const first = await get("local-test-token");
  assert.equal(first.headers.get("Cache-Control"), "private, no-store");
  const list = await first.json();
  assert.equal(
    list.installationUrl,
    "https://github.com/settings/installations",
  );
  assert.equal(list.candidates.length, 2);
  assert.deepEqual(list.candidates[1], {
    repo: "team/second",
    private: true,
    archived: true,
    fork: true,
    updatedAt: "2026-11-29T11:00:00Z",
    registeredAs: null,
  });
  registered = [{ github_id: 2, repo: "team/previous-name" }];
  assert.equal(
    (await (await get("local-test-token")).json()).candidates[1].registeredAs,
    "team/previous-name",
  );
  assert.equal(calls, 2);
  assert.deepEqual((await (await get("other-token")).json()).candidates, []);
  fail = true;
  assert.equal((await refresh()).status, 429);
  assert.equal(
    (await (await get("local-test-token")).json()).candidates.length,
    2,
  );
  fail = false;
  assert.equal((await refresh()).status, 200);
  assert.equal(calls, 7);
});

test("GitHub App candidates are limited to accessible repositories of the configured App", async (t) => {
  const calls = [];
  const installations = "/user/installations";
  const repositories = (id) => `${installations}/${id}/repositories`;
  const app = (id, app_slug = "test-atlas") => ({ id, app_slug });
  const responses = new Map([
    [
      page(installations),
      Response.json(
        { installations: [app(1), app(2, "another-app")] },
        { headers: next(installations) },
      ),
    ],
    [
      page(installations, 2),
      Response.json({
        installations: [app(3), { ...app(4), suspended_at: "2026-11-30" }],
      }),
    ],
    [
      page(repositories(1)),
      Response.json(
        { repositories: [repo(1, "owner/first")] },
        { headers: next(repositories(1)) },
      ),
    ],
    [
      page(repositories(1), 2),
      Response.json({ repositories: [repo(2, "owner/second")] }),
    ],
    [
      page(repositories(3)),
      Response.json({
        repositories: [repo(2, "owner/second"), repo(3, "team/third")],
      }),
    ],
  ]);
  t.mock.method(globalThis, "fetch", (url) => {
    const { pathname, search } = new URL(url);
    calls.push(pathname + search);
    return responses.get(pathname + search);
  });
  const response = await repositoryCandidates(
    { DB: database(() => []), GITHUB_APP_SLUG: "test-atlas" },
    "app-test-token",
    false,
    false,
  );
  assert.equal(response.status, 200);
  const result = await response.json();
  assert.deepEqual(
    result.candidates.map(({ repo }) => repo),
    ["owner/first", "owner/second", "team/third"],
  );
  assert.equal(
    result.installationUrl,
    "https://github.com/apps/test-atlas/installations/new",
  );
  assert.deepEqual(calls, [
    page(installations),
    page(repositories(1)),
    page(repositories(1), 2),
    page(installations, 2),
    page(repositories(3)),
  ]);
});
