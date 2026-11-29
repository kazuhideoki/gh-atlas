import test from "node:test";
import assert from "node:assert/strict";
import { changeDraft, validDraftInput } from "../lib/pr-draft.mjs";
import { prActionShortcut } from "../lib/pr-shortcuts.mjs";
import { pullRequestApi } from "../lib/pull-requests.mjs";
import { githubRequest } from "../worker/github.js";
const sha = "a".repeat(40);
const input = { draft: true, expectedStatus: "open", headSha: sha };
function fixture(options = {}) {
  let current = {
      pr: {
        number: 202,
        nodeId: "PR_test",
        status: "open",
        headSha: sha,
        ...options.pr,
      },
      permissions: { canChangeDraft: options.permission !== false },
    },
    writes = 0;
  const read = async () => structuredClone(current);
  const request = async (path, body) => {
    writes++;
    assert.equal(path, "/graphql");
    assert.equal(body.variables.input.pullRequestId, "PR_test");
    const draft = body.query.includes("convertPullRequestToDraft");
    assert.match(
      body.query,
      new RegExp(
        draft
          ? "ConvertPullRequestToDraftInput"
          : "MarkPullRequestReadyForReviewInput",
      ),
    );
    if (options.denied) throw Object.assign(Error(), { status: 403 });
    if (!options.noChange) current.pr.status = draft ? "draft" : "open";
    if (options.newHead) current.pr.headSha = "b".repeat(40);
    if (options.transport) throw Error("lost response");
    return {
      data: {
        [draft ? "convertPullRequestToDraft" : "markPullRequestReadyForReview"]:
          { pullRequest: { id: "PR_test", state: "OPEN", isDraft: draft } },
      },
    };
  };
  return {
    change: (i) => changeDraft(request, read, 202, i),
    get writes() {
      return writes;
    },
  };
}
test("Draft and Open use explicit targets and become idempotent without a second mutation", async () => {
  const f = fixture();
  assert.equal((await f.change(input)).pr.status, "draft");
  assert.equal((await f.change(input)).pr.status, "draft");
  assert.equal(f.writes, 1);
  assert.equal(
    (await f.change({ ...input, draft: false, expectedStatus: "draft" })).pr
      .status,
    "open",
  );
  assert.equal(f.writes, 2);
});
test("Draft mutations refuse changed head, closed PRs, missing permission and malformed targets", async () => {
  for (const options of [
    { pr: { headSha: "b".repeat(40) } },
    { pr: { status: "closed" } },
    { pr: { status: "merged" } },
    { permission: false },
  ]) {
    const f = fixture(options);
    await assert.rejects(f.change(input));
    assert.equal(f.writes, 0);
  }
  for (const value of [
    null,
    {},
    { ...input, draft: "true" },
    { ...input, expectedStatus: "draft" },
    { ...input, headSha: "bad" },
    { ...input, extra: true },
  ])
    assert.ok(!validDraftInput(value));
  const f = fixture({ denied: true });
  await assert.rejects(f.change(input), { status: 403, uncertain: false });
  assert.equal(f.writes, 1);
});
test("Lost mutation responses reconcile once and never resend", async () => {
  const f = fixture({ transport: true });
  assert.equal((await f.change(input)).pr.status, "draft");
  assert.equal(f.writes, 1);
  const g = fixture({ transport: true, noChange: true });
  await assert.rejects(g.change(input), { status: 502, uncertain: true });
  assert.equal(g.writes, 1);
});
test("Lost Draft responses cannot confirm another commit's target state", async () => {
  const f = fixture({ transport: true, newHead: true });
  await assert.rejects(f.change(input), { status: 502, uncertain: true });
  assert.equal(f.writes, 1);
});
test("Draft API enforces CSRF and exact inputs before the mutation boundary", async () => {
  let writes = 0;
  const service = {
    setDraft: async (n, i) => {
      writes++;
      assert.equal(n, 202);
      assert.deepEqual(i, input);
      return { pr: { status: "draft" } };
    },
  };
  const call = (
    body = input,
    headers = { "x-task-map": "draft" },
    method = "POST",
    number = "202",
  ) =>
    pullRequestApi(
      new Request(`https://map.test/api/pulls/${number}/draft`, {
        method,
        headers,
        ...(method === "POST" ? { body: JSON.stringify(body) } : {}),
      }),
      service,
    );
  for (const [body, headers, method, number, status] of [
    [input, {}, "POST", "202", 403],
    [
      input,
      { "x-task-map": "draft", origin: "https://evil.test" },
      "POST",
      "202",
      403,
    ],
    [
      input,
      { "x-task-map": "draft", "sec-fetch-site": "cross-site" },
      "POST",
      "202",
      403,
    ],
    [
      { ...input, expectedStatus: "draft" },
      { "x-task-map": "draft" },
      "POST",
      "202",
      400,
    ],
    [input, {}, "GET", "202", 405],
    [input, { "x-task-map": "draft" }, "POST", "9007199254740992", 400],
  ])
    assert.equal((await call(body, headers, method, number)).status, status);
  assert.equal(writes, 0);
  assert.equal((await call()).status, 200);
  assert.equal(writes, 1);
});
test("Sites classifies draft write permission failures", async () => {
  const request = githubRequest(
    "synthetic",
    "example/project",
    true,
    async () => Response.json({ errors: [{ type: "FORBIDDEN" }] }),
  );
  await assert.rejects(
    request("/graphql", {
      query: "mutation TaskMapDraft($input:X!){x(input:$input)}",
    }),
    { code: "pull-request-permission", status: 403 },
  );
});
test("D/M and confirmation shortcuts ignore editing, IME, repeat and wrong modifiers", () => {
  const key = (value, extra = {}, context = {}) =>
    prActionShortcut({ key: value, ...extra }, context);
  assert.equal(key("d"), "draft");
  assert.equal(key("m"), "merge");
  assert.equal(key("c"), "close");
  assert.equal(key("Enter", { metaKey: true }, { inDialog: true }), "confirm");
  assert.equal(key("Enter", { ctrlKey: true }, { inDialog: true }), "confirm");
  for (const extra of [
    { repeat: true },
    { isComposing: true },
    { keyCode: 229 },
    { nativeEvent: { isComposing: true } },
    { nativeEvent: { keyCode: 229 } },
    { defaultPrevented: true },
    { altKey: true },
    { metaKey: true },
    { ctrlKey: true },
    { shiftKey: true },
  ]) {
    assert.equal(key("d", extra), null);
    assert.equal(key("c", extra), null);
  }
  assert.equal(key("m", {}, { editing: true }), null);
  assert.equal(key("c", {}, { editing: true }), null);
  assert.equal(key("c", {}, { inDialog: true }), null);
  assert.equal(
    key("Enter", { metaKey: true }, { inDialog: true, editing: true }),
    null,
  );
  assert.equal(key("m", {}, { inDialog: true }), null);
  assert.equal(key("Enter", {}, { inDialog: true }), null);
  assert.equal(
    key("Enter", { metaKey: true, ctrlKey: true }, { inDialog: true }),
    null,
  );
});
