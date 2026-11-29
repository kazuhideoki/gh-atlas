import test from "node:test";
import assert from "node:assert/strict";
import { DatabaseSync } from "node:sqlite";
import { readFileSync } from "node:fs";
import { route } from "../worker/router.js";
import { githubRequest } from "../worker/github.js";
import { SnapshotStore } from "../worker/api.js";
import { LayoutStore } from "../lib/layout.mjs";
import { normalizeIssue } from "../lib/github.mjs";
const a = "first/map",
  b = "second/map";
test("parallel repositories isolate cached issue #1, leases and layouts", async () => {
  const db = new DatabaseSync(":memory:");
  for (const file of ["0000_task_map_cache", "0001_task_map_layout"])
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
  await Promise.all(
    [a, b].map(async (repo) => {
      const store = new SnapshotStore(DB, repo);
      assert.ok(await store.acquireWrite(10000, repo));
      await store.finish(repo, { repo, number: 1 }, null);
      await new LayoutStore(DB, repo).write({ [repo + "#1"]: { x: 7, y: 9 } });
    }),
  );
  for (const repo of [a, b]) {
    assert.equal(
      JSON.parse((await new SnapshotStore(DB, repo).read()).snapshot).repo,
      repo,
    );
    assert.deepEqual(Object.keys(await new LayoutStore(DB, repo).read()), [
      repo + "#1",
    ]);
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
    GH_ATLAS_OWNER_ID: "123",
    GH_ATLAS_SECRET: Buffer.alloc(32).toString("base64"),
  };
  assert.equal((await route(req, env, {})).status, 401);
  const DB = { prepare: () => ({ bind: () => ({ first: () => null }) }) };
  assert.equal((await route(req, { DB }, {}, "local-test")).status, 404);
});
test("only atlas labels describe work status", () => {
  for (const [labels, status] of [
    [["status:triage", "kind:parent"], "open"],
    [["atlas:started", "status:review"], "started"],
  ])
    assert.equal(
      normalizeIssue({ number: 1, state: "open", labels }, a).status,
      status,
    );
});

import { setIssueStarted } from "../lib/issue-started.mjs";
test("first start creates the namespaced label and preserves unrelated labels", async () => {
  const labels = [{ name: "status:triage" }];
  const writes = [];
  const request = async (path, body, method) => {
    if (path.endsWith("/labels/atlas%3Astarted"))
      throw Object.assign(Error("missing"), { status: 404 });
    if (!method) return { state: "open", labels };
    writes.push([path, body]);
    if (path.includes("/issues/")) labels.push({ name: body.labels[0] });
    return {};
  };
  await setIssueStarted(request, "demo/map", 12, true);
  assert.deepEqual(
    writes.map(([path]) => path),
    ["/repos/demo/map/labels", "/repos/demo/map/issues/12/labels"],
  );
  assert.deepEqual(
    labels.map((l) => l.name),
    ["status:triage", "atlas:started"],
  );
});
