import test from "node:test";
import assert from "node:assert/strict";
import { closePullRequest, validCloseInput } from "../lib/pr-close.mjs";
import {
  pullRequestApi,
  createPullRequestService,
} from "../lib/pull-requests.mjs";
import { githubRequest } from "../worker/github.js";
const sha = "a".repeat(40),
  input = { headSha: sha, expectedStatus: "open" };
function fixture(options = {}) {
  let pr = {
      number: 202,
      nodeId: "PR_test",
      status: "open",
      headSha: sha,
      ...options.pr,
    },
    reads = 0;
  const writes = [];
  const read = async () => {
    reads++;
    if (options.failRefresh && reads > 1) throw Error("read failed");
    return {
      pr: structuredClone(pr),
      permissions: { canClose: options.permission !== false },
    };
  };
  const request = async (path, body) => {
    writes.push({ path, body });
    assert.equal(path, "/graphql");
    assert.match(body.query, /closePullRequest\(input:\$input\)/);
    assert.deepEqual(body.variables, { input: { pullRequestId: "PR_test" } });
    if (options.denied) throw Object.assign(Error(), { status: 403 });
    if (!options.noChange)
      pr = { ...pr, status: options.reopened ? "open" : "closed" };
    if (options.transport) throw Error("lost response");
    return {
      data: {
        closePullRequest: {
          pullRequest: {
            id: options.wrongId ? "WRONG" : "PR_test",
            state: "CLOSED",
          },
        },
      },
    };
  };
  return { close: (i) => closePullRequest(request, read, 202, i), writes };
}
test("Close handles Open/Draft, idempotence and confirmed-write read failures", async () => {
  for (const expectedStatus of ["open", "draft"]) {
    const f = fixture({ pr: { status: expectedStatus } });
    assert.equal(
      (await f.close({ ...input, expectedStatus })).pr.status,
      "closed",
    );
    assert.equal(
      (await f.close({ ...input, expectedStatus })).pr.status,
      "closed",
    );
    assert.equal(f.writes.length, 1);
  }
  const f = fixture({ failRefresh: true });
  const result = await f.close(input);
  assert.equal(result.pr.status, "closed");
  assert.match(result.warning, /再取得/);
  assert.equal(f.writes.length, 1);
  const g = fixture({ reopened: true });
  assert.match((await g.close(input)).warning, /再度更新/);
});
test("Close rejects changed commits/status, merged PRs and missing permission before writing", async () => {
  for (const options of [
    { pr: { headSha: "b".repeat(40) } },
    { pr: { status: "draft" } },
    { pr: { status: "merged" } },
    { pr: { nodeId: null } },
    { permission: false },
  ]) {
    const f = fixture(options);
    await assert.rejects(f.close(input));
    assert.equal(f.writes.length, 0);
  }
  for (const value of [
    null,
    {},
    { ...input, headSha: "bad" },
    { ...input, expectedStatus: "closed" },
    { ...input, comment: "extra" },
  ])
    assert.ok(!validCloseInput(value));
  const f = fixture({ denied: true });
  await assert.rejects(f.close(input), { status: 403, uncertain: false });
  assert.equal(f.writes.length, 1);
});
test("Close reconciles lost responses once and never retries a mutation", async () => {
  const f = fixture({ transport: true });
  assert.equal((await f.close(input)).pr.status, "closed");
  assert.equal(f.writes.length, 1);
  for (const options of [
    { transport: true, noChange: true },
    { wrongId: true, noChange: true },
    { transport: true, failRefresh: true },
  ]) {
    const g = fixture(options);
    await assert.rejects(g.close(input), { status: 502, uncertain: true });
    assert.equal(g.writes.length, 1);
  }
});
test("Close API requires correct CSRF action, method, bounded exact body and safe number", async () => {
  let writes = 0;
  const service = {
    close: async (n, i) => {
      writes++;
      assert.equal(n, 202);
      assert.deepEqual(i, input);
      return { pr: { status: "closed" } };
    },
  };
  const call = ({
    body = input,
    headers = { "x-task-map": "close" },
    method = "POST",
    number = "202",
  } = {}) =>
    pullRequestApi(
      new Request(`https://map.test/api/pulls/${number}/close`, {
        method,
        headers,
        ...(method === "POST"
          ? { body: typeof body === "string" ? body : JSON.stringify(body) }
          : {}),
      }),
      service,
    );
  for (const [options, status] of [
    [{ headers: {} }, 403],
    [{ headers: { "x-task-map": "merge" } }, 403],
    [{ headers: { "x-task-map": "close", origin: "https://evil.test" } }, 403],
    [
      { headers: { "x-task-map": "close", "sec-fetch-site": "cross-site" } },
      403,
    ],
    [{ method: "GET" }, 405],
    [{ number: "9007199254740992" }, 400],
    [{ body: { ...input, expectedStatus: "closed" } }, 400],
    [{ body: "x".repeat(3000) }, 400],
  ])
    assert.equal((await call(options)).status, status);
  assert.equal(writes, 0);
  assert.equal((await call()).status, 200);
  assert.equal(writes, 1);
});
test("Shared GitHub service closes only the PR node read from the fixed repository", async () => {
  let state = "OPEN",
    writes = 0;
  const page = (nodes) => ({ nodes, pageInfo: { hasNextPage: false } });
  const service = createPullRequestService(async (path, body) => {
    assert.equal(path, "/graphql");
    if (body.query.startsWith("mutation")) {
      writes++;
      assert.deepEqual(body.variables, { input: { pullRequestId: "PR_test" } });
      state = "CLOSED";
      return {
        data: { closePullRequest: { pullRequest: { id: "PR_test", state } } },
      };
    }
    assert.deepEqual(
      [body.variables.owner, body.variables.name, body.variables.number],
      ["example", "project", 202],
    );
    return {
      data: {
        repository: {
          viewerPermission: "WRITE",
          pullRequest: {
            id: "PR_test",
            number: 202,
            title: "PR",
            state,
            isDraft: false,
            headRefOid: sha,
            reviewThreads: page([]),
            closingIssuesReferences: page([]),
            reviews: { nodes: [], pageInfo: { hasPreviousPage: false } },
          },
        },
      },
    };
  }, "example/project");
  assert.equal((await service.close(202, input)).pr.status, "closed");
  assert.equal(writes, 1);
});
test("Sites adapter classifies PR Close permission failures without exposing responses", async () => {
  const request = githubRequest(
    "synthetic",
    "example/project",
    true,
    async () =>
      Response.json({
        errors: [{ type: "FORBIDDEN", message: "private body" }],
      }),
  );
  await assert.rejects(
    request("/graphql", {
      query:
        "mutation TaskMapClose($input:ClosePullRequestInput!){closePullRequest(input:$input){pullRequest{id state}}}",
    }),
    { code: "pull-request-permission", status: 403 },
  );
});
