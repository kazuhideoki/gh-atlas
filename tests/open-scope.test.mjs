import test from "node:test";
import assert from "node:assert/strict";
import { project } from "../lib/graph.mjs";
import { collect } from "../lib/github.mjs";
import { githubRequest, graphqlIssue, page } from "./github-fake.mjs";

const repo = "a/b";
const issue = (number, state = "OPEN", children = []) =>
  graphqlIssue(repo, number, {
    state,
    updatedAt: "2026-10-28T00:00:00Z",
    stateReason: state === "CLOSED" ? "COMPLETED" : null,
    subIssues: page(children),
  });
function source(roots, { nextChildren = [], dependencies = [] } = {}) {
  const calls = [];
  const request = githubRequest({
    issues: (body) => {
      assert.match(body.query, /states:OPEN/);
      return roots;
    },
    subIssues: nextChildren,
    rest: async () => dependencies,
  });
  return {
    calls,
    request: async (path, body) => {
      calls.push({ path, body });
      return request(path, body);
    },
  };
}
const collectScope = (s, options = {}) =>
  collect(repo, s.request, undefined, { openScope: true, ...options });

test("fetches Open and direct Closed children, paginates children and only reads Open dependencies", async () => {
  const parent = issue(1, "OPEN", [issue(2, "CLOSED", [issue(3, "CLOSED")])]);
  parent.subIssues.pageInfo.hasNextPage = true;
  const s = source([parent, issue(4)], {
    nextChildren: [issue(5, "CLOSED"), issue(4)],
  });
  const result = await collectScope(s);
  assert.deepEqual(
    result.issues.filter((i) => !i.boundary).map((i) => i.number),
    [1, 2, 4, 5],
  );
  assert.equal(result.issues.find((i) => i.number === 2).parent, "a/b#1");
  assert.equal(result.issues.find((i) => i.number === 2).childrenKnown, false);
  assert.equal(s.calls.filter((c) => c.path !== "/graphql").length, 2);
  assert.equal(
    s.calls.filter((c) => c.body?.query.includes("issue(number:")).length,
    1,
  );
});

test("automatic refresh removes closed roots and their closed children and reads embedded Open dependencies", async () => {
  const previous = await collectScope(
    source([issue(1, "OPEN", [issue(2, "CLOSED")]), issue(3)]),
  );
  const s = source([{ ...issue(3), blockedBy: page([]) }]);
  const result = await collectScope(s, { previous });
  assert.deepEqual(
    result.issues.map((i) => i.number),
    [3],
  );
  assert.equal(s.calls.filter((c) => c.path !== "/graphql").length, 0);
});

test("keeps and refreshes out-of-scope prerequisites without recursively reading their dependencies", async () => {
  const dep = { ...issue(9, "CLOSED"), html_url: issue(9).url };
  const previous = await collectScope(
    source([issue(1)], { dependencies: [dep] }),
  );
  assert.equal(previous.issues.find((i) => i.number === 9).boundary, true);
  const s = source([issue(1)], {
    dependencies: [{ ...dep, stateReason: "NOT_PLANNED" }],
  });
  const result = await collectScope(s, { previous });
  assert.equal(result.issues.find((i) => i.number === 9).status, "not_planned");
  assert.equal(s.calls.filter((c) => c.path !== "/graphql").length, 1);
  assert.deepEqual(result.dependencies, [{ source: "a/b#1", target: "a/b#9" }]);
});

test("a former Closed child becomes a root when reopened; old full caches cannot reintroduce excluded issues", async () => {
  const previous = await collectScope(
    source([issue(1, "OPEN", [issue(2, "CLOSED")])]),
  );
  delete previous.scopeMode;
  const result = await collectScope(source([issue(2)]), { previous });
  assert.deepEqual(
    result.issues.map((i) => [i.number, i.state, i.parent]),
    [[2, "open", null]],
  );
});

test("missing child pages fail collection instead of silently dropping Closed children", async () => {
  const root = issue(1);
  delete root.subIssues;
  await assert.rejects(
    collectScope(source([root])),
    /Sub-issues response incomplete/,
  );
});

/** 手動更新で切れた依存を取り除き、外部の前提を残す。埋め込みの上限を超えたIssueだけRESTで全ページを照合する。 */
test("reconciles embedded GitHub dependencies and falls back for overflow", async () => {
  const external = {
    ...issue(9, "CLOSED"),
    url: "https://github.com/other/repo/issues/9",
  };
  const roots = [
    { ...issue(1), blockedBy: page([issue(2)]) },
    { ...issue(2), blockedBy: page([external]) },
  ];
  const initial = source(roots);
  const previous = await collectScope(initial);
  assert.equal(
    initial.calls.filter((call) => call.path !== "/graphql").length,
    0,
  );
  assert.deepEqual(previous.dependencies, [
    { source: "a/b#1", target: "a/b#2" },
    { source: "a/b#2", target: "other/repo#9" },
  ]);
  const next = source(
    [
      { ...issue(1), blockedBy: page([]) },
      { ...issue(2), blockedBy: page([issue(1)], true) },
    ],
    {
      dependencies: [
        { ...external, html_url: external.url, stateReason: "NOT_PLANNED" },
      ],
    },
  );
  const updated = await collectScope(next, { previous, full: true });
  assert.deepEqual(updated.dependencies, [
    { source: "a/b#2", target: "other/repo#9" },
  ]);
  assert.equal(
    updated.issues.find((i) => i.id === "other/repo#9").status,
    "not_planned",
  );
  assert.deepEqual(
    next.calls.filter((call) => call.path !== "/graphql").map((c) => c.path),
    ["/repos/a/b/issues/2/dependencies/blocked_by?per_page=100&page=1"],
  );
});

/** blockedByフィールドを読めない場合もIssue一覧を保持し、RESTで依存を確かめる。 */
test("unsupported embedded dependencies fall back to the REST relationship", async () => {
  const sourceIssue = issue(1);
  const target = issue(2, "CLOSED");
  const rest = source([sourceIssue], {
    dependencies: [{ ...target, html_url: target.url }],
  });
  const request = (path, body) => {
    if (body?.query.includes("blockedBy("))
      throw Object.assign(Error("Forbidden field"), {
        code: "dependency-field",
      });
    return rest.request(path, body);
  };
  const result = await collect(repo, request, undefined, { openScope: true });
  assert.deepEqual(result.dependencies, [{ source: "a/b#1", target: "a/b#2" }]);
  assert.equal(
    result.issues.find((i) => i.number === 1).dependenciesKnown,
    true,
  );
  assert.equal(result.problems.length, 0);
});

test("external Closed children keep their repository on every page and never replace local peers", async () => {
  const child = (number) =>
    graphqlIssue("other/repo", number, {
      state: "CLOSED",
      stateReason: "DUPLICATE",
      status: { name: "Duplicate", category: { key: "duplicate" } },
    });
  const root = issue(1, "OPEN", [child(2)]);
  root.subIssues.pageInfo.hasNextPage = true;
  const s = source([root, issue(2)], { nextChildren: [child(2), child(3)] });
  const result = await collectScope(s);
  assert.deepEqual(
    result.issues.map((i) => i.id),
    ["a/b#1", "a/b#2", "other/repo#2", "other/repo#3"],
  );
  for (const i of result.issues.filter((i) => i.boundary)) {
    assert.equal(i.parent, "a/b#1");
    assert.equal(i.status, "duplicate");
  }
  assert.equal(result.issues.find((i) => i.id === "a/b#2").state, "open");
  for (const [status, visible] of [
    ["open", false],
    ["all", true],
    ["closed", true],
    ["duplicate", true],
    ["completed", false],
  ]) {
    const graph = project(result, { status });
    assert.equal(graph.matched.has("other/repo#2"), visible);
    assert.equal(
      graph.nodes.some((n) => n.id === "other/repo#2" && n.data.boundary),
      visible,
    );
  }

  assert.equal(s.calls.filter((c) => c.path !== "/graphql").length, 2);
  for (const { body } of s.calls.filter((c) =>
    c.body?.query.includes("subIssues("),
  )) {
    const selection = body.query.split("subIssues(")[1];
    assert.match(selection, /status\{name category\{key\}/);
    assert.match(selection, /repository\{nameWithOwner\}\} pageInfo/);
  }
});

test("a missing dependency error object is recorded without losing the issue", async () => {
  const request = githubRequest({
    issues: [issue(1)],
    rest: () => Promise.reject(null),
  });
  const snapshot = await collect(repo, request);
  assert.equal(snapshot.issues[0].dependenciesKnown, false);
  assert.equal(snapshot.problems[0].message, "GitHub request failed");
});
