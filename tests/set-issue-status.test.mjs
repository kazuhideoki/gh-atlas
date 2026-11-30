import test from "node:test";
import assert from "node:assert/strict";
import { githubRequest } from "../worker/github.js";
import { openStatusCategories } from "../lib/issue-status.mjs";
import { setIssueStatus, statusMutation } from "../lib/set-issue-status.mjs";
import { readCachedSnapshot } from "../lib/snapshot.mjs";

const repo = "owner/map";
const choices = Object.entries(openStatusCategories).map(([name, key]) => ({
  id: "status-" + name,
  name,
  category: { key },
}));
function github(
  current,
  {
    canWrite = true,
    state = "OPEN",
    statuses = choices,
    ignoreWrite = false,
  } = {},
) {
  const calls = [];
  let status = choices.find((choice) => choice.name === current) ?? null;
  const request = githubRequest("test", repo, true, async (_url, init) => {
    const { query, variables } = JSON.parse(init.body);
    if (query === statusMutation) {
      calls.push("write");
      assert.equal(variables.issueId, "issue");
      if (!ignoreWrite)
        status = choices.find((choice) => choice.id === variables.statusId);
      return Response.json({
        data: { setIssueStatus: { issue: { id: "issue" } } },
      });
    }
    assert.deepEqual(variables, { owner: "owner", name: "map", number: 1 });
    calls.push(query.includes("planningStatuses") ? "lookup" : "readback");
    return Response.json({
      data: {
        repository: {
          issue: { id: "issue", state, status, viewerCanSetStatus: canWrite },
          planningStatuses: { nodes: statuses },
        },
      },
    });
  });
  return { request, calls };
}

test("selector writes each repository status and reads back the Issue", async () => {
  for (const target of Object.keys(openStatusCategories)) {
    const { request, calls } = github(null);
    const issue = await setIssueStatus(request, repo, 1, target);
    assert.equal(issue.status.name, target);
    assert.deepEqual(calls, ["lookup", "write", "readback"]);
  }
});

test("start advances only idle issues and preserves review on repeat", async () => {
  for (const current of [null, ...Object.keys(openStatusCategories)]) {
    const { request, calls } = github(current);
    const start = () =>
      setIssueStatus(request, repo, 1, "In progress", { start: true });
    const issue = await start();
    assert.equal(
      issue.status.name,
      current === "In review" ? current : "In progress",
    );
    await start();
    assert.equal(
      calls.filter((call) => call === "write").length,
      ["In progress", "In review"].includes(current) ? 0 : 1,
    );
  }
});

test("status writes reject unavailable choices, closed issues, missing permission and unconfirmed results", async () => {
  for (const [options, message] of [
    [{ statuses: [] }, /利用できません/],
    [{ state: "CLOSED" }, /Open Issue/],
    [{ canWrite: false }, /権限/],
    [{ ignoreWrite: true }, /変更結果/],
  ]) {
    const { request, calls } = github(null, options);
    await assert.rejects(setIssueStatus(request, repo, 1, "Todo"), message);
    assert.deepEqual(
      calls,
      options.ignoreWrite ? ["lookup", "write", "readback"] : ["lookup"],
    );
  }
});

test("legacy cache uses the recorded GitHub status before its first refresh", () => {
  const issue = {
    state: "open",
    status: "started",
    labels: ["atlas:started"],
    labelsKnown: true,
  };
  const cache = readCachedSnapshot({
    version: 1,
    issues: [
      { ...issue, githubStatusKnown: true, githubStatus: null },
      { ...issue, githubStatusKnown: false },
    ],
    problems: [{ relation: "labels" }],
  });
  assert.deepEqual(
    cache.issues.map((i) => i.status),
    ["open", "unknown"],
  );
  assert.deepEqual(cache.problems, []);
});
