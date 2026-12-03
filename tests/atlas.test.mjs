import test from "node:test";
import assert from "node:assert/strict";
import { DatabaseSync } from "node:sqlite";
import { readFileSync } from "node:fs";
import { route } from "../worker/router.js";
import { githubRequest } from "../worker/github.js";
import { SnapshotStore } from "../worker/api.js";
import { LayoutStore } from "../lib/layout.mjs";
import { normalizeIssue } from "../lib/github.mjs";
import { githubIssueRef, normalizeRepo } from "../lib/repo.mjs";
const a = "first/map",
  b = "second/map";
test("parallel repositories isolate cached issue #1, leases and layouts", async () => {
  const db = new DatabaseSync(":memory:");
  for (const file of [
    "0000_task_map_cache",
    "0001_task_map_layout",
    "0002_atlas",
    "0003_registration_id",
  ])
    db.exec(
      readFileSync(
        new URL("../drizzle/" + file + ".sql", import.meta.url),
        "utf8",
      ),
    );
  const DB = {
    prepare: (sql) => ({
      bind: (...args) => ({
        first: () => db.prepare(sql).get(...args),
        run: () => db.prepare(sql).run(...args),
      }),
    }),
  };
  for (const [index, repo] of [a, b].entries())
    db.prepare("INSERT INTO atlas_repos (repo, github_id) VALUES (?, ?)").run(
      repo,
      index + 1,
    );
  await Promise.all(
    [a, b].map(async (repo) => {
      const store = new SnapshotStore(DB, repo);
      assert.ok(await store.acquireWrite(10000, repo));
      await store.finish(repo, { repo, number: 1 }, null);
      await new LayoutStore(DB, repo, "legacy").write({
        [repo + "#1"]: { x: 7, y: 9 },
      });
    }),
  );
  for (const repo of [a, b]) {
    assert.equal(
      JSON.parse((await new SnapshotStore(DB, repo).read()).snapshot).repo,
      repo,
    );
    assert.deepEqual(
      Object.keys(await new LayoutStore(DB, repo, "legacy").read()),
      [repo + "#1"],
    );
  }
});
test("read-only and cross-repository writes are rejected before dispatch", async () => {
  let calls = 0;
  const fake = () => {
    calls++;
    return Response.json({});
  };
  const read = githubRequest("fake", a, false, fake),
    write = githubRequest("fake", a, true, fake);
  await assert.rejects(
    read("/repos/" + a + "/issues/1", { title: "new" }, "PATCH"),
  );
  await assert.rejects(
    read("/graphql", { query: "mutation TaskMapClose($x:ID!){...}" }),
  );
  await assert.rejects(
    write("/repos/" + b + "/issues/1", { title: "new" }, "PATCH"),
  );
  assert.equal(calls, 0);
});
test("unregistered targets and unauthenticated cache reads are denied", async () => {
  const req = new Request("https://test.invalid/api/repos/first/map/snapshot");
  const env = {
    GITHUB_APP_SLUG: "test-atlas",
    GITHUB_APP_CLIENT_ID: "test-client",
    GITHUB_APP_CLIENT_SECRET: "test-secret",
    GH_ATLAS_OWNER_ID: "123",
    GH_ATLAS_SECRET: Buffer.alloc(32).toString("base64"),
  };
  assert.equal((await route(req, env, {})).status, 401);
  const DB = { prepare: () => ({ bind: () => ({ first: () => null }) }) };
  assert.equal((await route(req, { DB }, {}, "local-test")).status, 404);
});
test("legacy labels do not override an unset GitHub status", () => {
  assert.equal(
    normalizeIssue(
      { number: 1, state: "open", status: null, labels: ["atlas:started"] },
      a,
    ).status,
    "open",
  );
});

test("repository validation is shared by repository and issue identifiers", () => {
  assert.equal(normalizeRepo("  Owner/Repo.Name_1  "), "Owner/Repo.Name_1");
  assert.equal(normalizeRepo("owner/.github"), "owner/.github");
  for (const value of [
    null,
    ["owner/repo"],
    "owner/.",
    "owner/..",
    "../repo",
    "owner/repo/extra",
    "owner/%2e",
  ]) {
    assert.equal(normalizeRepo(value), null);
    if (typeof value === "string")
      assert.equal(
        githubIssueRef(`https://github.com/${value}/issues/1`),
        null,
      );
  }
  assert.deepEqual(githubIssueRef("https://github.com/Owner/Repo/issues/1"), {
    repo: "Owner/Repo",
    number: 1,
  });
});

test("GraphQL comments and ignored tokens preserve write permission checks", async () => {
  const fetcher = () => Response.json({ data: {} });
  const read = githubRequest("fake", a, false, fetcher);
  const write = githubRequest("fake", a, true, fetcher);
  const query =
    "\uFEFF, # change PR state\r\nmutation # operation name\nTaskMapClose($input:ClosePullRequestInput!){closePullRequest(input:$input){pullRequest{id state}}}";
  await assert.rejects(read("/graphql", { query }), { code: "read-only" });
  await assert.rejects(
    write("/graphql", { query: "mutation # TaskMapClose\nOther{__typename}" }),
    { code: "request" },
  );
  await assert.rejects(
    read("/graphql", {
      query: "query Read{viewer{login}}",
      operationName: "Read",
    }),
    { code: "request" },
  );
  assert.deepEqual(await write("/graphql", { query }), { data: {} });
  assert.deepEqual(
    await read("/graphql", { query: "# get viewer\n{viewer{login}}" }),
    { data: {} },
  );
});
