import test from "node:test";
import assert from "node:assert/strict";
import {
  createPullRequestService,
  mergeBlockReason,
  pullRequestApi,
  applyMergedPullRequest,
  historicalPrDetail,
} from "../lib/pull-requests.mjs";
import { githubRequest } from "../worker/github.js";
import { createApi, handleApi } from "../worker/api.js";
import { demo } from "./fixtures/demo.mjs";
const head = "a".repeat(40),
  base = "b".repeat(40);
const input = { headSha: head, baseSha: base, method: "squash" };
const page = (nodes, more = false) => ({
  nodes,
  pageInfo: { hasNextPage: more, endCursor: more ? "next" : null },
});
function raw(overrides = {}) {
  return {
    number: 202,
    title: "Unlinked PR",
    url: "https://github.com/example/project/pull/202",
    body: "主対象Issue: なし",
    state: "OPEN",
    isDraft: false,
    updatedAt: "2026-11-16T00:00:00Z",
    headRefOid: head,
    baseRefOid: base,
    mergeable: "MERGEABLE",
    mergeStateStatus: "CLEAN",
    reviewDecision: "APPROVED",
    commits: page([{ commit: { statusCheckRollup: { state: "SUCCESS" } } }]),
    automationCommits: page([]),
    reviewThreads: page([{ isResolved: true }, { isResolved: false }]),
    reviews: { nodes: [], pageInfo: { hasPreviousPage: false } },
    closingIssuesReferences: page([]),
    ...overrides,
  };
}

test("hosted PR writes reconcile after the operation deadline expires", async (t) => {
  for (const [action, mutationInput, confirmed, status] of [
    ["merge", input, { mergedAt: "now" }, "merged"],
    [
      "close",
      { expectedStatus: "open", headSha: head },
      { state: "CLOSED" },
      "closed",
    ],
    [
      "draft",
      { expectedStatus: "open", headSha: head, draft: true },
      { isDraft: true },
      "draft",
    ],
  ]) {
    await t.test(action, async (t) => {
      let now = 100_000;
      t.mock.method(Date, "now", () => now);
      const timeout = t.mock.method(AbortSignal, "timeout");
      const calls = [];
      let current = raw({ id: "PR_202" });
      t.mock.method(globalThis, "fetch", async (_url, init) => {
        const payload = JSON.parse(init.body);
        if (init.method === "PUT" || payload.query.startsWith("mutation")) {
          calls.push("write");
          current = { ...current, ...confirmed };
          now += 25_000;
          throw new DOMException("write deadline expired", "TimeoutError");
        }
        calls.push("read");
        return Response.json({
          data: {
            repository: {
              viewerPermission: "WRITE",
              squashMergeAllowed: true,
              pullRequest: current,
            },
          },
        });
      });
      const env = {
        DB: {
          prepare: () => ({
            bind: () => ({ run: async () => ({}), first: async () => ({}) }),
          }),
        },
      };
      const response = await handleApi(
        new Request("https://map.test/api/pulls/202/" + action, {
          method: "POST",
          headers: { "x-task-map": action },
          body: JSON.stringify(mutationInput),
        }),
        env,
        {},
        "example/project",
        "fake",
        true,
      );
      assert.equal(response.status, 200);
      assert.equal((await response.json()).pr.status, status);
      assert.deepEqual(calls, ["read", "write", "read"]);
      assert.deepEqual(
        timeout.mock.calls.map((call) => call.arguments[0]),
        [25_000, 25_000, 5_000],
      );
    });
  }
});

function fixture(overrides = {}, options = {}) {
  let current = raw(overrides);
  const writes = [],
    queries = [];
  const request = async (path, body, method) => {
    if (method === "PUT") {
      writes.push({ path, body, method });
      if (options.mergeError) {
        if (options.didMerge) current = { ...current, mergedAt: "now" };
        throw options.mergeError;
      }
      return { merged: true };
    }
    assert.equal(path, "/graphql");
    queries.push(body);
    // Catch an invalid query that a permissive mock would otherwise hide.
    const declaration = body.query.slice(0, body.query.indexOf("){"));
    for (const variable of declaration.matchAll(/\$(\w+):/g))
      assert.ok(
        body.query.slice(declaration.length).includes(`$${variable[1]}`),
        `Unused variable ${variable[1]}`,
      );
    return {
      data: {
        repository: {
          viewerPermission: options.permission || "WRITE",
          squashMergeAllowed: true,
          mergeCommitAllowed: false,
          rebaseMergeAllowed: false,
          ...(body.query.includes("pullRequests(")
            ? { pullRequests: page([current]) }
            : {
                pullRequest: body.variables.cursor
                  ? { reviewThreads: page([{ isResolved: false }]) }
                  : current,
              }),
        },
      },
    };
  };
  return {
    service: createPullRequestService(request, "example/project"),
    writes,
    queries,
  };
}
test("PR summaries include orphan PRs and mark incomplete thread counts; details finish pagination", async () => {
  const { service } = fixture({
    reviewThreads: page([{ isResolved: false }], true),
  });
  const summary = await service.list();
  assert.equal(summary.prs.length, 1);
  assert.equal(summary.prs[0].threadsKnown, false);
  assert.equal(summary.prs[0].unresolved, 1);
  assert.equal(summary.prs[0].ci, "SUCCESS");
  assert.deepEqual(summary.permissions.methods, ["squash"]);
  const detail = await service.read(202);
  assert.equal(detail.pr.threadsKnown, true);
  assert.equal(detail.pr.unresolved, 2);
});
test("missing commit permission preserves PR and reviews, marks CI unknown and prevents merging", async () => {
  let writes = 0;
  const transport = githubRequest(
    "synthetic",
    "example/project",
    true,
    async (_url, init) => {
      if (init.method === "PUT") {
        writes++;
        return Response.json({ merged: true });
      }
      const payload = JSON.parse(init.body);
      if (payload.query.includes("commits(last:"))
        return Response.json({
          errors: [
            {
              type: "FORBIDDEN",
              path: [
                "repository",
                "pullRequests",
                "nodes",
                0,
                "commits",
                "nodes",
                0,
              ],
            },
          ],
        });
      const pr = raw();
      delete pr.commits;
      delete pr.automationCommits;
      const repository = {
        viewerPermission: "WRITE",
        squashMergeAllowed: true,
        ...(payload.query.includes("pullRequests(")
          ? { pullRequests: page([pr]) }
          : { pullRequest: pr }),
      };
      return Response.json({ data: { repository } });
    },
  );
  const service = createPullRequestService(transport, "example/project");
  const summary = await service.list();
  assert.equal(summary.prs[0].ci, "UNKNOWN");
  assert.equal(summary.prs[0].automationKnown, false);
  assert.equal(summary.prs[0].reviewDecision, "APPROVED");
  assert.match(summary.warning, /権限/);
  assert.equal((await service.read(202)).pr.body, "主対象Issue: なし");
  await assert.rejects(service.merge(202, input), /CI情報が未取得/);
  assert.equal(writes, 0);
});
test("merge rereads state and pins the approved head; unsupported methods and changed commits never write", async () => {
  const { service, writes } = fixture();
  const result = await service.merge(202, input);
  assert.equal(result.pr.status, "merged");
  assert.deepEqual(writes, [
    {
      path: "/repos/example/project/pulls/202/merge",
      body: { sha: head, merge_method: "squash" },
      method: "PUT",
    },
  ]);
  for (const payload of [
    { ...input, headSha: "c".repeat(40) },
    { ...input, baseSha: "c".repeat(40) },
    { ...input, method: "merge" },
    { ...input, admin: true },
  ]) {
    const f = fixture();
    await assert.rejects(f.service.merge(202, payload));
    assert.equal(f.writes.length, 0);
  }
});
test("draft, conflicts, failing/running CI, required/changes-requested reviews and permission denial prevent merge", async () => {
  for (const overrides of [
    { isDraft: true },
    { state: "CLOSED" },
    { mergeable: "CONFLICTING" },
    { mergeable: "UNKNOWN" },
    { mergeStateStatus: "BLOCKED" },
    { reviewDecision: "CHANGES_REQUESTED" },
    { reviewDecision: "REVIEW_REQUIRED" },
    {
      commits: page([{ commit: { statusCheckRollup: { state: "FAILURE" } } }]),
    },
    {
      commits: page([{ commit: { statusCheckRollup: { state: "PENDING" } } }]),
    },
  ]) {
    const f = fixture(overrides);
    await assert.rejects(f.service.merge(202, input));
    assert.equal(f.writes.length, 0);
  }
  const f = fixture({}, { permission: "READ" });
  await assert.rejects(f.service.merge(202, input));
  assert.equal(f.writes.length, 0);
  const noChecks = fixture({
    commits: page([{ commit: { statusCheckRollup: null } }]),
  });
  assert.equal(
    mergeBlockReason((await noChecks.service.read(202)).pr, {
      canMerge: true,
      methods: ["squash"],
    }),
    "",
  );
});
test("transport failures reconcile a completed merge or return uncertain without retrying", async () => {
  const done = fixture(
    {},
    { mergeError: new Error("timeout"), didMerge: true },
  );
  assert.equal((await done.service.merge(202, input)).pr.status, "merged");
  assert.equal(done.writes.length, 1);
  const unknown = fixture({}, { mergeError: new Error("timeout") });
  await assert.rejects(unknown.service.merge(202, input), {
    uncertain: true,
    status: 502,
  });
  assert.equal(unknown.writes.length, 1);
  const refused = fixture(
    {},
    { mergeError: Object.assign(new Error("denied"), { status: 403 }) },
  );
  await assert.rejects(refused.service.merge(202, input), {
    status: 403,
    uncertain: false,
  });
});
const req = (suffix = "", options = {}) =>
  new Request(`https://map.test/api/pulls${suffix}`, options);
const post = (payload = input, headers = {}) => ({
  method: "POST",
  headers: { "x-task-map": "merge", ...headers },
  body: JSON.stringify(payload),
});
test("HTTP merge validates CSRF, method, number and bounded payload before invoking any write", async () => {
  const f = fixture();
  for (const [request, status] of [
    [req("/202/merge"), 405],
    [req("/202/merge", post(input, { origin: "https://evil.test" })), 403],
    [req("/202/merge", post(input, { "sec-fetch-site": "cross-site" })), 403],
    [req("/202/merge", { method: "POST", body: JSON.stringify(input) }), 403],
    [req("/202/merge", post({ ...input, method: "admin" })), 400],
    [req("/9007199254740992/merge", post()), 400],
    [req("/202/merge", { ...post(), body: "x".repeat(3000) }), 400],
  ]) {
    assert.equal((await pullRequestApi(request, f.service)).status, status);
  }
  assert.equal(f.writes.length, 0);
});
test("Sites GitHub adapter permits only exact fixed-repository SHA-pinned merges", async () => {
  const writes = [];
  const request = githubRequest(
    "synthetic",
    "example/project",
    true,
    async (url, init) => {
      writes.push({ url, init });
      return Response.json({ merged: true });
    },
  );
  await request(
    "/repos/example/project/pulls/202/merge",
    { sha: head, merge_method: "squash" },
    "PUT",
  );
  for (const [path, body, method] of [
    [
      "/repos/other/repo/pulls/202/merge",
      { sha: head, merge_method: "squash" },
      "PUT",
    ],
    [
      "/repos/example/project/pulls/202/merge",
      { merge_method: "squash" },
      "PUT",
    ],
    [
      "/repos/example/project/pulls/202/merge",
      { sha: head, merge_method: "admin" },
      "PUT",
    ],
    [
      "/repos/example/project/pulls/202/merge",
      { sha: head, merge_method: "squash", extra: true },
      "PUT",
    ],
  ])
    await assert.rejects(request(path, body, method), { code: "request" });
  assert.equal(writes.length, 1);
});
test("merging a PR preserves issue state, labels and dependency information", () => {
  const snapshot = demo(),
    before = structuredClone(snapshot);
  const next = applyMergedPullRequest(snapshot, {
    ...snapshot.prs[0],
    status: "merged",
  });
  assert.deepEqual(next.issues, before.issues);
  assert.deepEqual(next.dependencies, before.dependencies);
  assert.deepEqual(snapshot, before);
});

test("PR actions retain newly discovered PRs in cached history without duplicates or Issue changes", () => {
  const snapshot = demo(),
    before = structuredClone(snapshot);
  const pr = {
    ...snapshot.prs[0],
    number: 9001,
    id: "pr:demo/task-map#9001",
    status: "closed",
  };
  const inserted = applyMergedPullRequest(snapshot, pr);
  assert.equal(inserted.prs.length, snapshot.prs.length + 1);
  assert.deepEqual(
    inserted.prs.find((p) => p.number === 9001),
    pr,
  );
  const updated = applyMergedPullRequest(inserted, { ...pr, status: "merged" });
  assert.equal(updated.prs.filter((p) => p.number === 9001).length, 1);
  assert.equal(updated.prs.find((p) => p.number === 9001).status, "merged");
  assert.deepEqual(updated.issues, before.issues);
  assert.deepEqual(snapshot, before);
});

test("PR mutations compact old and new snapshot entries to the map schema", async () => {
  const { service } = fixture();
  const { pr } = await service.read(202);
  const snapshot = demo();
  const staleDetail = { body: "old body", bodyText: "old text", reviews: [] };
  snapshot.prs = snapshot.prs.map((p) => ({ ...p, ...staleDetail }));
  const next = applyMergedPullRequest(snapshot, { ...pr, status: "closed" });
  const closed = next.prs.find(
    (p) => p.status === "closed" && p.repo === pr.repo,
  );
  assert.deepEqual(closed, {
    id: pr.id,
    number: pr.number,
    repo: pr.repo,
    title: pr.title,
    url: pr.url,
    updatedAt: pr.updatedAt,
    author: pr.author,
    headSha: head,
    baseSha: base,
    creationSource: null,
    automationSources: [],
    automationKnown: true,
    primary: { status: "none" },
    status: "closed",
    closes: [],
    closesKnown: true,
  });
  const replaced = applyMergedPullRequest(next, { ...pr, status: "draft" });
  assert.ok(
    replaced.prs.every(
      (p) => !("body" in p || "bodyText" in p || "reviews" in p),
    ),
  );
  assert.equal(replaced.prs.length, next.prs.length);
});

test("Sites preserves confirmed PR results when releasing the shared lease fails", async () => {
  for (const failSave of [false, true]) {
    let current = demo();
    const closed = {
      ...current.prs[0],
      status: "closed",
      body: "## PR本文",
      reviews: [{ body: "レビュー本文" }],
    };
    const api = createApi({
      repo: "example/project",
      pullRequests: { close: async () => ({ pr: closed }) },
      store: {
        acquireWrite: async () => ({}),
        read: async () => ({ snapshot: JSON.stringify(current) }),
        publish: async (_lease, next) => {
          if (failSave) throw Error("save failed");
          current = next;
        },
        finish: async () => {
          throw Error("release failed");
        },
      },
    });
    const response = await api(
      req(
        "/202/close",
        post(
          { headSha: head, expectedStatus: "open" },
          { "x-task-map": "close" },
        ),
      ),
    );
    assert.equal(response.status, 200);
    const result = await response.json();
    assert.equal(result.pr.status, "closed");
    assert.equal(result.pr.body, closed.body);
    assert.deepEqual(result.pr.reviews, closed.reviews);
    assert.match(result.warning, /操作は完了.*終了を確認/);
    if (failSave) assert.match(result.warning, /表示用の保存に失敗/);
    else {
      const persisted = current.prs.find((p) => p.id === closed.id);
      assert.equal(persisted.status, "closed");
      assert.equal(Object.hasOwn(persisted, "body"), false);
      assert.equal(Object.hasOwn(persisted, "reviews"), false);
    }
  }
});

test("Reopened PRs in a newer active list take precedence over retained Closed details", () => {
  const closed = {
    pr: { number: 202, status: "closed" },
    checkedAt: "2026-11-16T01:00:02Z",
  };
  const active = {
    prs: [{ number: 202, status: "open" }],
    checkedAt: "2026-11-16T01:00:01Z",
  };
  assert.deepEqual(historicalPrDetail(closed, active), closed.pr);
  assert.equal(
    historicalPrDetail(closed, {
      ...active,
      checkedAt: "2026-11-16T01:00:03Z",
    }),
    null,
  );
  assert.deepEqual(
    historicalPrDetail(closed, {
      ...active,
      prs: [],
      checkedAt: "2026-11-16T01:00:03Z",
    }),
    closed.pr,
  );
  assert.equal(
    historicalPrDetail(
      { ...closed, pr: { number: 202, status: "open" } },
      active,
    ),
    null,
  );
});

test("only PR detail queries and returns Markdown bodies", async () => {
  const body = "## 概要\n\n- **修正内容**\n\n```sh\nnpm test\n```";
  const review = "### 確認\n\n- `code` を確認";
  const { service, queries } = fixture({
    body,
    bodyText: "概要 修正内容 npm test",
    reviews: {
      nodes: [
        { body: review, bodyText: "確認 code を確認", state: "COMMENTED" },
      ],
      pageInfo: { hasPreviousPage: false },
    },
  });
  const summary = await service.list();
  assert.doesNotMatch(queries[0].query, /\bbody(?:Text)?\b/);
  assert.equal(Object.hasOwn(summary.prs[0], "body"), false);
  const detail = await service.read(202);
  assert.match(queries[1].query, /\bbody\b/);
  assert.doesNotMatch(queries[1].query, /\bbodyText\b/);
  assert.equal(detail.pr.body, body);
  assert.equal(detail.pr.reviews[0].body, review);
});

test("PR writes reject an incomplete UTF-8 sequence after valid JSON", async () => {
  const f = fixture();
  const json = new TextEncoder().encode(JSON.stringify(input));
  const body = new ReadableStream({
    start(controller) {
      controller.enqueue(json);
      controller.enqueue(Uint8Array.of(0xe3, 0x81));
      controller.close();
    },
  });
  const response = await pullRequestApi(
    req("/202/merge", { ...post(), body, duplex: "half" }),
    f.service,
  );
  assert.equal(response.status, 400);
  assert.equal(f.writes.length, 0);
});
