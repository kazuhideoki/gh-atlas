import test from "node:test";
import assert from "node:assert/strict";
import { collect } from "../lib/github.mjs";
import { githubRequest, graphqlIssue, page } from "./github-fake.mjs";

const repo = "a/b";
const issue = (
  number,
  title = `Issue ${number}`,
  updatedAt = new Date().toISOString(),
) => graphqlIssue(repo, number, { title, updatedAt });
const source = (issues, dependencies = async () => []) =>
  githubRequest({ issues, rest: (path) => dependencies(path) });

/** 全件照合は前回のページ位置を並行取得し、全件の最新値と追加ページを反映する。 */
test("full refresh prefetches saved pages and follows newly appended pages", async () => {
  const previous = await collect(
    repo,
    source(({ variables: { cursor } }) =>
      cursor === null ? page([issue(1)], true, "two") : page([issue(2)]),
    ),
  );
  const pending = [];
  const calls = [];
  // The API fake returns pages synchronously; use a gate at the request boundary.
  const api = source(({ variables: { cursor } }) => {
    calls.push(cursor);
    if (cursor === null) return page([issue(1, "Renamed")], true, "two");
    if (cursor === "two") return page([issue(2)], true, "three");
    assert.equal(cursor, "three");
    return page([issue(3)]);
  });
  const updated = collect(
    repo,
    async (path, body) => {
      if (path === "/graphql" && body.query.includes("issues(")) {
        const response = api(path, body);
        if (body.variables.cursor !== "three")
          await new Promise((resolve) => pending.push(resolve));
        return response;
      }
      return api(path, body);
    },
    undefined,
    { previous, full: true },
  );
  try {
    assert.deepEqual(calls, [null, "two"]);
  } finally {
    pending.forEach((resolve) => resolve());
  }
  const next = await updated;
  assert.deepEqual(
    next.issues.map((i) => i.number),
    [1, 2, 3],
  );
  assert.equal(next.issues[0].title, "Renamed");
  assert.deepEqual(next.connectionCursors.issues, [null, "two", "three"]);
});

/** 削除・移管でページ境界が変わっても現応答のカーソルをたどり、古い先読みを混ぜない。 */
test("changed page boundaries discard obsolete prefetched pages including their errors", async () => {
  const previous = await collect(
    repo,
    source(({ variables: { cursor } }) => {
      if (cursor === null) return page([issue(1)], true, "two");
      if (cursor === "two") return page([issue(2)], true, "three");
      return page([issue(3)]);
    }),
  );
  const next = await collect(
    repo,
    source(({ variables: { cursor } }) => {
      if (cursor === null) return page([issue(1)], true, "shifted");
      if (cursor === "two") throw Error("Obsolete cursor");
      if (cursor === "three") return page([issue(3, "Obsolete")]);
      assert.equal(cursor, "shifted");
      return page([issue(4)]);
    }),
    undefined,
    { previous, full: true },
  );
  assert.deepEqual(
    next.issues.map((i) => i.number),
    [1, 4],
  );
  assert.deepEqual(next.connectionCursors.issues, [null, "shifted"]);
});

/** 一覧を先に反映しても未取得の依存をなしと判定せず、変更分だけ依存を取り直す。 */
test("incremental collection publishes new and renamed issues before dependencies and retains unchanged records", async () => {
  const oldTime = new Date(Date.now() - 300_000).toISOString();
  const previous = await collect(repo, source([issue(1), issue(2)]));
  const changedAt = new Date(
    Date.parse(previous.issues[0].updatedAt) + 1000,
  ).toISOString();
  previous.syncAt = new Date(Date.now() - 120_000).toISOString();
  let partial;
  const requests = [];
  const next = await collect(
    repo,
    source(
      [issue(3), issue(1, "Renamed", changedAt), issue(2, "Old", oldTime)],
      async (path) => {
        assert.ok(partial, "list is published before dependency requests");
        requests.push(path);
        return [];
      },
    ),
    undefined,
    {
      previous,
      onPartial: async (snapshot) => {
        partial = snapshot;
      },
    },
  );
  assert.equal(partial.issues.find((i) => i.number === 1).title, "Renamed");
  assert.equal(
    partial.issues.find((i) => i.number === 3).dependenciesKnown,
    false,
  );
  assert.equal(partial.issues.find((i) => i.number === 2).title, "Issue 2");
  assert.equal(requests.length, 2);
  assert.equal(next.issues.find((i) => i.number === 3).dependenciesKnown, true);
  assert.equal(
    partial.issues.find((i) => i.number === 3).dependenciesKnown,
    false,
  );
  assert.equal(next.relationsPending, false);
});

/** 変更なしなら依存APIを呼ばず、全件照合では削除されたIssueを除去する。 */
test("unchanged incremental runs avoid dependencies; full reconciliation removes absent issues", async () => {
  const previous = await collect(repo, source([issue(1), issue(2)]));
  const unchanged = source([issue(1, "old", "2020-01-01T00:00:00Z")], () =>
    assert.fail("unnecessary dependencies"),
  );
  assert.equal(
    (await collect(repo, unchanged, undefined, { previous })).issues.length,
    2,
  );
  const full = await collect(repo, source([issue(1)]), undefined, {
    previous,
    full: true,
  });
  assert.deepEqual(
    full.issues.map((i) => i.number),
    [1],
  );
  previous.fullSyncAt = "2020-01-01T00:00:00Z";
  assert.deepEqual(
    (
      await collect(repo, source([issue(1)]), undefined, { previous })
    ).issues.map((i) => i.number),
    [1],
  );
});

/** 依存取得が失敗したIssueは前回の矢印を保持し、次の差分取得でも再試行する。 */
test("failed dependencies keep previous edges and retry without a new issue update", async () => {
  const previous = await collect(
    repo,
    source([issue(1), issue(2)], async (path) =>
      path.includes("/issues/1/")
        ? [{ ...issue(2), html_url: issue(2).url }]
        : [],
    ),
  );
  const failed = await collect(
    repo,
    source(
      [
        issue(
          1,
          "Changed",
          new Date(
            Date.parse(previous.issues[0].updatedAt) + 1000,
          ).toISOString(),
        ),
      ],
      async () => {
        throw Error("offline");
      },
    ),
    undefined,
    { previous },
  );
  assert.deepEqual(failed.dependencies, previous.dependencies);
  assert.equal(failed.issues[0].dependenciesKnown, false);
  const recovered = await collect(repo, source([]), undefined, {
    previous: failed,
  });
  assert.equal(recovered.issues[0].dependenciesKnown, true);
  assert.equal(recovered.dependencies.length, 0);
  assert.equal(recovered.problems.length, 0);
});

/** 直近1分を重ねて読んでも、変更のない課題の依存を再取得せず、手動照合では確認し直す。 */
test("overlap reads embedded dependencies and reconciles incomplete results via REST", async () => {
  const timestamp = new Date().toISOString();
  const initial = [issue(1, "One", timestamp), issue(2, "Two", timestamp)].map(
    (row) => ({ ...row, blockedBy: page([]) }),
  );
  const previous = await collect(repo, source(initial));
  const calls = [];
  const dependencies = async (path) => {
    calls.push(path);
    return [];
  };
  const unchanged = await collect(
    repo,
    source(initial, dependencies),
    undefined,
    { previous },
  );
  assert.equal(calls.length, 0);
  assert.ok(unchanged.issues.every((i) => i.dependenciesKnown));
  const changed = [
    initial[0],
    {
      ...issue(
        2,
        "Renamed",
        new Date(Date.parse(timestamp) + 1000).toISOString(),
      ),
      blockedBy: page([], true),
    },
  ];
  const updated = await collect(
    repo,
    source(changed, dependencies),
    undefined,
    { previous: unchanged },
  );
  assert.equal(calls.length, 1);
  assert.match(calls[0], /\/issues\/2\/dependencies/);
  calls.length = 0;
  await collect(
    repo,
    source(
      changed.map((row) => ({ ...row, blockedBy: page([], true) })),
      dependencies,
    ),
    undefined,
    {
      previous: updated,
      full: true,
    },
  );
  assert.equal(calls.length, 2);
});

/** 片方の一覧が遅くてももう片方を取得し、一覧が失敗した場合は部分結果を公開しない。 */
test("issue and PR lists start concurrently and a failed list cannot publish an incomplete map", async () => {
  for (const fail of [false, true]) {
    const pending = [];
    const calls = [];
    let released = false;
    let published = false;
    const result = collect(
      repo,
      async (path, body) => {
        if (path !== "/graphql") return [];
        const type = body.query.includes("pullRequests(")
          ? "pullRequests"
          : "issues";
        calls.push(type);
        if (!released) await new Promise((resolve) => pending.push(resolve));
        if (fail && type === "pullRequests") throw Error("offline");
        return {
          data: {
            repository: {
              [type]: {
                nodes: type === "issues" ? [issue(1)] : [],
                pageInfo: { hasNextPage: false },
              },
            },
          },
        };
      },
      undefined,
      {
        onPartial: () => {
          published = true;
        },
      },
    );
    try {
      assert.deepEqual(calls, ["issues", "pullRequests"]);
    } finally {
      released = true;
      pending.forEach((resolve) => resolve());
    }
    if (fail) {
      await assert.rejects(result, /offline/);
      assert.equal(published, false);
    } else {
      assert.equal((await result).issues.length, 1);
      assert.equal(published, true);
    }
  }
});

test("incremental PR pagination updates active PRs without fetching older pages", async () => {
  const previous = await collect(repo, source([issue(1)]));
  previous.prs = [
    {
      id: "pr:a/b#5",
      number: 5,
      primary: { status: "none" },
      status: "open",
      automationSources: [],
      automationKnown: true,
    },
  ];
  let pages = 0;
  const pr = (number, updatedAt) => ({
    number,
    updatedAt,
    title: `PR ${number}`,
    body: "主対象Issue: #1",
    state: "CLOSED",
    mergedAt: new Date().toISOString(),
    closingIssuesReferences: { nodes: [], pageInfo: { hasNextPage: false } },
  });
  const next = await collect(
    repo,
    githubRequest({
      rest: () => assert.fail("only GraphQL is requested"),
      prs: () => {
        pages++;
        assert.ok(pages <= 2, "old pages must not be requested");
        return page(
          pages === 1
            ? [pr(6, new Date().toISOString())]
            : [pr(7, new Date().toISOString()), pr(5, "2020-01-01T00:00:00Z")],
          true,
          `page${pages}`,
        );
      },
    }),
    undefined,
    { previous },
  );
  assert.equal(pages, 2);
  assert.equal(next.prs.find((p) => p.number === 5).status, "open");
  assert.equal(next.prs.find((p) => p.number === 7).status, "merged");
});

/** 手動更新はPRの追加・削除・関連先変更を照合し、headが変わったPRだけ本文とコミット作者を取得し直す。 */
test("warm full refresh reconciles PR membership, links and changed commit provenance", async () => {
  const pr = (number) => ({
    id: `pr-${number}`,
    number,
    updatedAt: "2026-01-01T00:00:00Z",
    state: "OPEN",
    title: "PR",
    body: "主対象Issue: なし",
    author: { login: "person" },
    headRefOid: "old-head",
    baseRefOid: "base",
    closingIssuesReferences: page([]),
    automationCommits: page([]),
  });
  const first = [pr(1), pr(2), pr(3)];
  const cached = await collect(repo, githubRequest({ prs: first }));
  const current = [
    {
      ...first[0],
      closingIssuesReferences: page([
        { number: 5, repository: { nameWithOwner: repo } },
      ]),
    },
    {
      ...first[1],
      headRefOid: "new-head",
      body: "主対象Issue: #5",
      automationCommits: page([
        {
          commit: {
            author: { user: { login: "dependabot[bot]", __typename: "User" } },
          },
        },
      ]),
    },
    pr(4),
  ];
  const list = githubRequest({
    issues: [issue(5)],
    prs: ({ query }) => {
      assert.ok(!query.includes("automationCommits"));
      return current.map(
        ({ body: _body, automationCommits: _commits, ...summary }) => summary,
      );
    },
  });
  let batch;
  const request = async (path, body) => {
    if (!body?.variables.ids) return list(path, body);
    batch = body.variables.ids;
    return {
      data: { nodes: batch.map((id) => current.find((pr) => pr.id === id)) },
    };
  };
  const updated = await collect(repo, request, undefined, {
    previous: cached,
    full: true,
  });
  assert.deepEqual(batch, ["pr-2", "pr-4"]);
  assert.deepEqual(
    updated.prs.map((pr) => pr.number),
    [1, 2, 4],
  );
  assert.deepEqual(updated.prs[0].closes, ["a/b#5"]);
  assert.deepEqual(updated.prs[1].closes, []);
  assert.deepEqual(updated.prs[1].automationSources, ["dependabot"]);
  await assert.rejects(
    collect(
      repo,
      (path, body) =>
        body?.variables.ids ? { data: { nodes: [] } } : list(path, body),
      undefined,
      { previous: cached, full: true },
    ),
    /details incomplete/,
  );
});
