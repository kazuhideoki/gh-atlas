import { test } from "node:test";
import assert from "node:assert/strict";
import { demo } from "./fixtures/demo.mjs";
import { project } from "../lib/graph.mjs";
import { collect } from "../lib/github.mjs";
import { githubRequest, graphqlIssue, page } from "./github-fake.mjs";

const id = (n) => `demo/task-map#${n}`;
const candidates = (data, view = {}) =>
  project(data, {
    depth: 99,
    status: "all",
    collapsed: { __unparented: false },
    ...view,
  })
    .nodes.filter((node) => node.data.candidate)
    .map((node) => node.id);

// ラベルなしの子Issueは依存だけで候補を判定し、着手済み・状態競合・取得不完全は除く。
test("unlabeled open children become candidates without a workflow label", async () => {
  const raw = (number, labels = [], hasNextPage = false, overrides = {}) =>
    graphqlIssue("a/b", number, {
      labels: page(
        labels.map((name) => ({ name })),
        hasNextPage,
      ),
      parent:
        number === 1
          ? null
          : { number: 1, repository: { nameWithOwner: "a/b" } },
      ...overrides,
    });
  const rows = [
    raw(1),
    raw(2),
    raw(3),
    raw(4, ["atlas:started"]),
    raw(5),
    raw(6, ["status:unexpected", "atlas:started"]),
    raw(7, [], true),
    raw(8, ["status:unexpected"]),
    raw(9),
    raw(10, [], false, { state: "CLOSED", stateReason: "COMPLETED" }),
  ];
  const request = githubRequest({
    issues: rows,
    rest: async (path) => {
      if (path.includes("/issues/9/"))
        throw new Error("Unavailable dependencies");
      return path.includes("/issues/3/")
        ? [{ ...raw(2), html_url: "https://github.com/a/b/issues/2" }]
        : [];
    },
  });
  const data = await collect("a/b", request);
  assert.deepEqual(candidates(data), ["a/b#2", "a/b#5", "a/b#8"]);
  assert.deepEqual(
    [2, 4, 8, 10].map((n) => data.issues.find((i) => i.number === n).status),
    ["open", "started", "open", "completed"],
  );
  assert.deepEqual(data.issues.find((i) => i.number === 2).labels, []);
});

// 前提完了も候補に含めるが、不採用・部分取得・着手済み・対応PRありを誤って勧めない。
test("candidate cards require resolved prerequisites and known idle leaf tasks", () => {
  const data = demo();
  assert.deepEqual(candidates(data), [id(104), id(108)]);
  for (const change of [
    (d) => {
      d.issues.find((i) => i.number === 103).status = "not_planned";
    },
    (d) => {
      d.issues.find((i) => i.number === 103).status = "unknown";
    },
    (d) => {
      d.dependencies.find((p) => p.source === id(108)).target = id(999);
    },
    ...["dependenciesKnown", "parentKnown", "childrenKnown"].map(
      (key) => (d) => {
        d.issues.find((i) => i.number === 108)[key] = false;
      },
    ),
    ...["started", "unknown"].map((status) => (d) => {
      d.issues.find((i) => i.number === 108).status = status;
    }),
    ...["open", "draft"].map((status) => (d) => {
      d.prs.push({
        id: "active",
        status,
        closes: [id(108)],
      });
    }),
    (d) => {
      d.issues.find((i) => i.number === 108).state = "closed";
    },
    (d) => {
      d.issues.find((i) => i.number === 107).parent = id(108);
    },
    (d) => {
      d.issues.find((i) => i.number === 108).boundary = true;
    },
  ]) {
    const changed = structuredClone(data);
    change(changed);
    assert.ok(!candidates(changed).includes(id(108)));
  }
  for (const status of ["closed", "merged"]) {
    const changed = structuredClone(data);
    changed.prs.push({ id: "past", status, closes: [id(108)] });
    assert.ok(candidates(changed).includes(id(108)));
  }
});

// 検索で隠れた依存も判定し、折り畳み時の件数は表示条件に一致する子孫だけを数える。
test("folded parents count matching candidates without hiding blockers", () => {
  const data = demo();
  const original = structuredClone(data);
  assert.deepEqual(candidates(data, { query: "言語検出" }), []);
  assert.deepEqual(candidates(data, { query: "結果整形" }), [id(108)]);
  const folded = (view = {}) => project(data, { depth: 0, ...view });
  const node = (graph, n) => graph.nodes.find((i) => i.id === id(n));
  assert.equal(node(folded(), 101).data.candidateCount, 1);
  assert.equal(node(folded(), 106).data.candidateCount, 1);
  assert.equal(node(folded({ query: "言語検出" }), 106).data.candidateCount, 0);
  assert.equal(node(folded({ query: "結果整形" }), 106).data.candidateCount, 1);
  assert.equal(node(project(data, { depth: 99 }), 106).data.candidateCount, 0);
  assert.deepEqual(data, original);
});

// 分類の有無によらず同じ区分で候補を数え、検索外・範囲外・展開済みは重複集計しない。
test("folded collections count only matching actionable cards", () => {
  const data = demo();
  const leaf = data.issues.find((i) => i.number === 104);
  leaf.parent = null;
  const count = (view = {}) =>
    project(data, view).nodes.find((n) => n.id === "__unparented")?.data
      .candidateCount;
  assert.equal(count(), 1);
  assert.equal(count({ query: "ストレージ" }), 1);
  assert.equal(count({ query: "認証" }), undefined);
  assert.equal(count({ collapsed: { __unparented: false } }), 0);
  leaf.kind = "unknown";
  assert.equal(count(), 1);
  leaf.boundary = true;
  assert.equal(count(), 0);
});

// 子孫の着手は検索・折り畳みに左右されず親へ伝え、親自身の状態と元データを変えない。
test("parents show descendant activity independently of their own workflow", () => {
  const data = demo();
  const issue = (n) => data.issues.find((i) => i.number === n);
  issue(101).status = "open";
  issue(106).parent = id(101);
  issue(106).status = "open";
  issue(107).status = "started";
  issue(103).status = "started"; // Closedの残存ラベルは数えない。
  const original = structuredClone(data);
  for (const view of [
    { depth: 0 },
    { depth: 99 },
    { depth: 99, query: "録音基盤" },
    { depth: 99, status: "open" },
  ]) {
    const graph = project(data, view);
    const parent = graph.nodes.find((n) => n.id === id(101));
    assert.equal(parent.data.activeDescendantCount, 2);
    assert.equal(parent.data.issue.status, "open");
    const nested = graph.nodes.find((n) => n.id === id(106));
    if (nested) {
      assert.equal(nested.data.activeDescendantCount, 1);
      assert.equal(nested.data.issue.status, "open");
    }
  }
  assert.deepEqual(data, original);
  issue(102).status = "open";
  issue(107).status = "open";
  const parent = project(data, { depth: 0 }).nodes.find(
    (n) => n.id === id(101),
  );
  assert.equal(parent.data.activeDescendantCount, 0);
});

/** PRがマージされても着手済みを保持し、着手候補へ戻さない。 */
test("started issues stay started and excluded from candidates after PR merge", async () => {
  const issue = graphqlIssue("a/b", 12, {
    labels: page([{ name: "kind:task" }, { name: "atlas:started" }]),
  });
  for (const mergedAt of [null, "2026-11-07T00:00:00Z"]) {
    const request = githubRequest({
      issues: [issue],
      prs: [
        {
          number: 20,
          title: "implementation",
          body: "主対象Issue: #12",
          state: mergedAt ? "CLOSED" : "OPEN",
          mergedAt,
          closingIssuesReferences: page([]),
        },
      ],
      rest: async () => [],
    });
    const data = await collect("a/b", request);
    assert.equal(data.issues[0].status, "started");
    assert.ok(!candidates(data).includes("a/b#12"));
    assert.deepEqual(data.issues[0].labels, ["kind:task", "atlas:started"]);
  }
});
