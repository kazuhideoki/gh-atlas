import assert from "node:assert/strict";
import test from "node:test";
import { collect, normalizeIssue } from "../lib/github.mjs";
import { project } from "../lib/graph.mjs";
import { prerequisiteState } from "../lib/dependency-view.mjs";
import { issueFilter, startedSwitch } from "../lib/issue-status.mjs";
import { githubRequest as githubAdapter } from "../worker/github.js";
import { githubRequest, graphqlIssue, page } from "./github-fake.mjs";

const repo = "a/b";
const status = (name, key) => ({ name, category: { key } });
const review = status("In review", "started");
const progress = status("In progress", "started");
const todo = status("Todo", "planned");
const backlog = status("Backlog", "backlog");
const started = page([{ name: "atlas:started" }]);
const normalize = (overrides) =>
  normalizeIssue(graphqlIssue(repo, 1, overrides), repo);

test("Open filters share candidate and descendant decisions across API and legacy statuses", async () => {
  const rows = [
    [backlog, page([]), "backlog", true],
    [null, page([]), "backlog", true],
    [todo, page([]), "todo", true],
    [backlog, started, "started", false],
    [todo, started, "started", false],
    [progress, page([], true), "started", false],
    [review, started, "review", false],
    [todo, page([], true), "unknown", false],
    [status("Building", "started"), page([]), "started", false],
    [status("Future", "future"), started, "unknown", false],
  ];
  const parent = graphqlIssue(repo, 1);
  const issues = [
    parent,
    ...rows.map(([status, labels], i) =>
      graphqlIssue(repo, i + 2, { parent, status, labels }),
    ),
  ];
  const snapshot = await collect(repo, githubRequest({ issues }));
  const graph = project(snapshot, { depth: 99 });
  assert.equal(
    graph.nodes.find((n) => n.id === "a/b#1").data.activeDescendantCount,
    5,
  );
  for (const [index, [, , filter, candidate]] of rows.entries()) {
    const id = "a/b#" + (index + 2);
    assert.equal(
      graph.nodes.find((n) => n.id === id).data.candidate,
      candidate,
    );
    assert.equal(issueFilter(graph.issues.get(id)), filter);
    assert.ok(project(snapshot, { status: filter }).matched.has(id));
  }
  assert.equal(
    normalize({ status: review, labels: undefined }).status,
    "started",
  );
  assert.equal(normalize({ status: null }).githubStatusKnown, true);
  assert.equal(normalize({}).githubStatusKnown, false);
});

test("REST and GraphQL close reasons agree before prerequisites are completed", () => {
  for (const [name, category] of [
    ["Done", "completed"],
    ["Not planned", "not_planned"],
    ["Duplicate", "duplicate"],
  ]) {
    for (const raw of [{ name, category }, status(name, category)]) {
      const issue = normalize({
        state: "CLOSED",
        state_reason: category,
        status: raw,
        labels: started,
      });
      assert.deepEqual(issue.githubStatus, { name, category });
      assert.equal(issue.status, category);
      assert.equal(
        prerequisiteState({ target: issue.id }, new Map([[issue.id, issue]])),
        category === "completed" ? "completed" : "unknown",
      );
    }
  }
  assert.equal(
    normalize({
      state: "closed",
      stateReason: "COMPLETED",
      status: status("Duplicate", "duplicate"),
    }).status,
    "unknown",
  );
});

test("the switch and S shortcut operate on label membership", () => {
  for (const gh of [review, progress]) {
    assert.deepEqual(startedSwitch(normalize({ status: gh })), {
      checked: false,
      disabled: true,
      githubStarted: true,
    });
    assert.deepEqual(
      startedSwitch(normalize({ status: gh, labels: started })),
      { checked: true, disabled: false, githubStarted: false },
    );
  }
  assert.equal(startedSwitch(normalize({ status: todo })).disabled, false);
});

test("only an undefined Issue.status retries an issue page without the status selection", async () => {
  const missing = {
    extensions: {
      code: "undefinedField",
      typeName: "Issue",
      fieldName: "status",
    },
  };
  for (const [error, expected] of [
    [missing, null],
    [
      {
        type: "FORBIDDEN",
        path: ["repository", "issues", "nodes", 0, "status"],
      },
      "incomplete",
    ],
    [{ type: "RATE_LIMITED" }, "rate-limit"],
  ]) {
    const queries = [];
    const adapter = githubAdapter(
      "test",
      repo,
      false,
      async (_url, options) => {
        const { query } = JSON.parse(options.body);
        if (query.includes("pullRequests("))
          return Response.json({
            data: { repository: { pullRequests: page([]) } },
          });
        queries.push(query);
        if (queries.length === 1) return Response.json({ errors: [error] });
        return Response.json({
          data: {
            repository: {
              issues: page([graphqlIssue(repo, 1, { blockedBy: page([]) })]),
            },
          },
        });
      },
    );
    const result = collect(repo, adapter);
    if (expected) {
      await assert.rejects(result, { code: expected });
      assert.equal(queries.length, 1);
    } else {
      const snapshot = await result;
      assert.equal(snapshot.issues[0].githubStatusKnown, false);
      assert.match(queries[0], /status\{name category\{key\}/);
      assert.doesNotMatch(queries[1], /status\{/);
    }
  }
});

test("old snapshots refresh full history once, including unsupported repositories", async () => {
  const queries = [];
  const request = githubRequest({
    issues: ({ query }) => {
      queries.push(query);
      return [graphqlIssue(repo, 1)];
    },
  });
  const old = await collect(repo, request);
  delete old.issues[0].githubStatusKnown;
  const fresh = await collect(repo, request, undefined, { previous: old });
  await collect(repo, request, undefined, { previous: fresh });
  assert.match(queries[1], /CREATED_AT/);
  assert.match(queries[2], /UPDATED_AT/);
});

test("incremental updates follow Todo, draft PR progress and review without changing labels", async () => {
  let previous;
  for (const [current, filter] of [
    [todo, "todo"],
    [progress, "started"],
    [review, "review"],
  ]) {
    const request = githubRequest({
      issues: ({ query }) => {
        if (previous) assert.match(query, /UPDATED_AT/);
        return [
          graphqlIssue(repo, 1, {
            updatedAt: new Date().toISOString(),
            status: current,
          }),
        ];
      },
    });
    previous = await collect(repo, request, undefined, { previous });
    const [issue] = previous.issues;
    assert.deepEqual(issue.labels, []);
    assert.equal(issueFilter(issue), filter);
  }
});
