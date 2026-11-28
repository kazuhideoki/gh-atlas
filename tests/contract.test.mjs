import { test } from "node:test";
import assert from "node:assert/strict";

import { githubRequest, graphqlIssue, page } from "./github-fake.mjs";
import { demo } from "./fixtures/demo.mjs";
import { project, resolveScope } from "../lib/graph.mjs";
import { dependencyView, splitDependencies } from "../lib/dependency-view.mjs";
test("stale saved scope falls back to all available issues", () => {
  const data = demo();
  const view = { status: "open", depth: 1 };
  const all = project(data, view);
  assert.equal(resolveScope(data, "demo/task-map#999"), "");
  assert.deepEqual(
    [...project(data, { ...view, scope: "demo/task-map#999" }).matched],
    [...all.matched],
  );
  assert.equal(resolveScope(data, "demo/task-map#106"), "demo/task-map#106");
  assert.ok(
    project(data, { ...view, scope: "demo/task-map#106" }).matched.size <
      all.matched.size,
  );
});

// Openの子が範囲外のClosed親を持っていても、境界カードの内側に消さない。
test("open children of boundary parents remain reachable on the map", () => {
  const data = demo();
  const template = data.issues.find((i) => i.number === 102);
  const parent = {
    ...template,
    id: "demo/task-map#681",
    number: 681,
    parent: null,
    state: "closed",
    status: "completed",
    boundary: true,
  };
  const child = {
    ...template,
    id: "demo/task-map#726",
    number: 726,
    parent: parent.id,
    state: "open",
    status: "started",
    boundary: false,
  };
  data.issues = [parent, child];
  data.dependencies = [];
  data.prs = [];

  const graph = project(data, { status: "open", depth: 2 });
  assert.deepEqual([...graph.matched], [child.id]);
  assert.equal(graph.nodes.filter((n) => n.id === child.id).length, 1);
  assert.equal(
    graph.nodes.find((n) => n.id === child.id).parentId,
    "__boundary_parent_children",
  );
  assert.equal(
    graph.nodes.find((n) => n.id === parent.id).data.boundary,
    true,
  );
  assert.equal(
    graph.nodes.find((n) => n.id === "__boundary_parent_children").data.title,
    "範囲外・絞り込み外の親を持つ課題",
  );
  assert.equal(
    graph.nodes.find((n) => n.id === "__boundary").data.title,
    "範囲外・絞り込み外の関連Issue",
  );
});

// 同じ親の前提を先に並べ、非表示の中間Issueや親外の依存でも親のまとまりを保つ。
test("siblings follow prerequisite order with a stable number tie-break", () => {
  const data = demo();
  const parent = data.issues.find((i) => i.number === 101);
  const template = data.issues.find((i) => i.number === 102);
  const child = (number, title = `Issue ${number}`) => ({
    ...template,
    id: `demo/task-map#${number}`,
    number,
    title,
    parent: parent.id,
    state: "open",
    status: "open",
  });
  data.issues = [
    parent,
    child(489),
    child(555),
    child(581),
    child(600),
    child(700),
  ];
  data.dependencies = [
    { source: child(489).id, target: child(581).id },
    { source: child(555).id, target: child(489).id },
    { source: child(600).id, target: "outside/repo#1" },
  ];
  data.prs = [];
  const order = (view = {}) =>
    project(data, { depth: 99, status: "all", ...view })
      .nodes.filter((node) => node.parentId === parent.id)
      .sort((a, b) => a.position.y - b.position.y)
      .map((node) => node.data.issue.number);
  assert.deepEqual(order(), [581, 489, 555, 600, 700]);
  data.issues.find((i) => i.number === 489).state = "closed";
  assert.deepEqual(order({ status: "open" }), [581, 555, 600, 700]);
  data.dependencies.push({ source: child(581).id, target: child(555).id });
  assert.deepEqual(order(), [600, 700, 489, 555, 581]);
});

// 引用・サンプルコード・複数宣言から誤ったIssue対応を作らない。
test("collapsing a nested parent compacts siblings and its containing region", () => {
  const data = demo();
  data.issues.find((i) => i.id === "demo/task-map#101").parent =
    "demo/task-map#106";
  const open = project(data, { depth: 99, status: "all" });
  const closed = project(data, {
    depth: 99,
    status: "all",
    collapsed: { "demo/task-map#101": true },
  });
  const node = (graph, number) =>
    graph.nodes.find((n) => n.id === `demo/task-map#${number}`);
  assert.ok(node(closed, 106).style.height < node(open, 106).style.height);
  assert.ok(
    node(closed, 107).position.y >=
      node(closed, 101).position.y + node(closed, 101).style.height,
  );
  assert.ok(node(closed, 107).position.y < node(open, 107).position.y);
});

// 終了理由が不明・不採用でもClosedに含め、Openの作業状態不明と区別する。
test("Closed filtering includes every closure reason", () => {
  const data = demo();
  const template = data.issues[0];
  data.issues = [
    {
      ...template,
      id: "demo/task-map#901",
      number: 901,
      parent: null,
      state: "closed",
      status: "completed",
    },
    {
      ...template,
      id: "demo/task-map#902",
      number: 902,
      parent: null,
      state: "closed",
      status: "not_planned",
    },
    {
      ...template,
      id: "demo/task-map#903",
      number: 903,
      parent: null,
      state: "closed",
      status: "unknown",
    },
    {
      ...template,
      id: "demo/task-map#904",
      number: 904,
      parent: null,
      state: "open",
      status: "unknown",
    },
  ];
  data.dependencies = [];
  data.prs = [];
  const closed = project(data, {
    depth: 99,
    status: "closed",
    showClosedStandalone: true,
  });
  // 単独のClosedは既定で隠れ、親子関係があれば残る。
  assert.equal(project(data, { status: "all" }).matched.size, 1);
  data.issues[0].parent = data.issues[1].id;
  assert.deepEqual([...project(data, { status: "all" }).matched].sort(), [
    data.issues[0].id,
    data.issues[1].id,
    data.issues[3].id,
  ]);
  assert.deepEqual(
    [...closed.matched].sort(),
    data.issues.slice(0, 3).map((i) => i.id),
  );
  const open = project(data, { depth: 99, status: "open" });
  assert.deepEqual([...open.matched], ["demo/task-map#904"]);
});

// 表示対象外のCompleted前提だけを図から除き、未解消の前提・後続と詳細を保持する。
test("filtered completed prerequisites stay in details without boundary cards or edges", () => {
  const data = demo();
  const dependent = "demo/task-map#108";
  const completed = "demo/task-map#103";
  const template = data.issues.find((i) => i.id === completed);
  const unresolved = ["not_planned", "unknown"].map((status, index) => ({
    ...template,
    id: `demo/task-map#${901 + index}`,
    number: 901 + index,
    status,
  }));
  const downstream = { ...template, id: "demo/task-map#903", number: 903 };
  data.issues.push(...unresolved, downstream);
  data.dependencies.push(
    ...unresolved.map((i) => ({ source: dependent, target: i.id })),
    { source: downstream.id, target: dependent },
  );
  for (const view of [
    { status: "open" },
    { query: "結果整形" },
    { scope: "demo/task-map#106" },
  ]) {
    const graph = project(data, { depth: 99, ...view });
    assert.ok(!graph.nodes.some((n) => n.id === completed));
    assert.ok(!graph.edges.some((e) => e.target === completed));
    for (const i of [...unresolved, downstream]) {
      assert.ok(graph.nodes.some((n) => n.id === i.id && n.data.boundary));
      assert.ok(
        graph.edges.some((e) => e.source === i.id || e.target === i.id),
      );
    }
    const { scope } = dependencyView(graph, { type: "issue", id: dependent });
    const details = splitDependencies(data.dependencies, scope);
    assert.ok(details.prerequisites.some((p) => p.target === completed));
    assert.equal(graph.issues.get(completed).status, "completed");
  }
  const all = project(data, { depth: 99, status: "all" });
  assert.ok(all.nodes.some((n) => n.id === completed && !n.data.boundary));
  assert.ok(
    all.edges.some((e) => e.source === dependent && e.target === completed),
  );
  // 外部リポジトリ由来の境界も同じ終了条件で隠す。
  data.issues.find((i) => i.id === completed).boundary = true;
  const external = project(data, { depth: 99, status: "all" });
  assert.ok(!external.nodes.some((n) => n.id === completed));
  assert.ok(!external.edges.some((e) => e.target === completed));
});
