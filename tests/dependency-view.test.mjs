import { test } from "node:test";
import assert from "node:assert/strict";
import { demo } from "./fixtures/demo.mjs";
import { project } from "../lib/graph.mjs";
import {
  dependencyView,
  prerequisiteState,
  splitDependencies,
} from "../lib/dependency-view.mjs";

const id = (n) => `demo/task-map#${n}`;

// 折り畳み・状態・検索で表示を前提→後続に変えても、保存データ・集約元の関係・範囲外端点を失わない。
test("prerequisite arrows preserve canonical relations across folding and filters", () => {
  const data = demo();
  const original = structuredClone(data);
  const graphs = {};
  for (const [name, view] of [
    ["all", { depth: 99, status: "all" }],
    ["folded", { depth: 0, status: "all" }],
    ["open", { depth: 99, status: "open" }],
    ["filtered", { depth: 99, query: "言語検出" }],
  ]) {
    const graph = (graphs[name] = project(data, view));
    assert.equal(
      new Set(graph.nodes.map((n) => n.id)).size,
      graph.nodes.length,
    );
    const shown = dependencyView(graph).edges;
    assert.equal(shown.length, graph.edges.length);
    for (const edge of shown) {
      const canonical = graph.edges.find((e) => e.id === edge.id);
      assert.equal(edge.source, canonical.target);
      assert.equal(edge.target, canonical.source);
      assert.equal(edge.pairs, canonical.pairs);
    }
  }
  assert.deepEqual(data, original);
  // 折り畳んだ親同士の線は、元の2件の依存を集約して保持する。
  const aggregated = graphs.folded.edges.find(
    (e) => e.source === id(106) && e.target === id(101),
  );
  assert.equal(aggregated.aggregated, true);
  assert.deepEqual(aggregated.pairs, data.dependencies.slice(0, 2));
  assert.equal(
    dependencyView(graphs.folded).edges.find((e) => e.id === aggregated.id)
      .prerequisiteState,
    "pending",
  );
  // 検索外の前提は境界カードとして残す。
  const dep = graphs.filtered.edges.find((e) => e.source === id(107));
  assert.equal(dep.target, id(102));
  assert.equal(
    graphs.filtered.nodes.find((n) => n.id === dep.target).data.boundary,
    true,
  );
  // 同じ条件の再投影では座標が変わらない。
  assert.deepEqual(
    project(data, { depth: 0, status: "all" }).nodes.map((n) => n.position),
    graphs.folded.nodes.map((n) => n.position),
  );
});

// 不採用や取得不明を完了扱いせず、未完の前提を含む集約線を解消済みにしない。
test("only completed prerequisites resolve a dependency", () => {
  const data = demo();
  const rejected = data.issues.find((i) => i.id === id(104));
  rejected.state = "closed";
  rejected.status = "not_planned";
  const graph = project(data, { depth: 99, status: "all" });
  const state = (target) =>
    prerequisiteState({ source: id(110), target: id(target) }, graph.issues);
  assert.equal(state(103), "completed");
  assert.equal(state(102), "pending");
  assert.equal(state(104), "unknown");
  assert.equal(state(999), "unknown");
  const shown = dependencyView(graph).edges;
  assert.equal(
    shown.find((e) => e.source === id(103)).prerequisiteState,
    "completed",
  );
  assert.equal(
    shown.find((e) => e.source === id(104)).prerequisiteState,
    "unknown",
  );
});

// 選択した課題の前提・後続だけを強調し、子同士の関係を親全体への依存と混同しない。
test("selection distinguishes prerequisites downstream and internal child relations", () => {
  const data = demo();
  data.dependencies.push(
    { source: id(104), target: id(103) },
    { source: id(110), target: id(107) },
  );
  const graph = project(data, { depth: 0, status: "all" });
  const parent = dependencyView(graph, { type: "issue", id: id(101) });
  const sections = splitDependencies(data.dependencies, parent.scope);
  assert.deepEqual(sections.prerequisites, [data.dependencies[4]]);
  assert.deepEqual(sections.downstream, data.dependencies.slice(0, 4));
  assert.deepEqual(sections.internal, [data.dependencies[5]]);

  const selected = dependencyView(graph, { type: "issue", id: id(107) });
  assert.equal(selected.edges.length, graph.edges.length);
  assert.equal(selected.edges.filter((e) => e.highlighted).length, 2);
  assert.ok(selected.edges.some((e) => e.dimmed));
  const edge = selected.edges.find((e) => !e.highlighted);
  const onlyEdge = dependencyView(graph, { type: "edge", id: edge.id });
  assert.deepEqual(
    onlyEdge.edges.filter((e) => e.highlighted).map((e) => e.id),
    [edge.id],
  );
  assert.ok(dependencyView(graph).edges.every((e) => !e.dimmed));
});

// 前提だけをカードで強調し、後続・間接依存を除外して折り畳みと選択解除へ追従する。
test("prerequisite cards follow direct relations and visible folded endpoints", () => {
  const data = demo();
  data.dependencies.push({ source: id(102), target: id(113) });
  const expanded = project(data, { depth: 99, status: "all" });
  const selected = dependencyView(expanded, { type: "issue", id: id(107) });
  assert.deepEqual(
    [...selected.prerequisites],
    [[id(102), { state: "pending", aggregated: false }]],
  );
  const folded = project(data, { depth: 0, status: "all" });
  assert.deepEqual(
    [...dependencyView(folded, { type: "issue", id: id(106) }).prerequisites],
    [[id(101), { state: "pending", aggregated: true }]],
  );
  assert.equal(
    dependencyView(expanded, { type: "issue", id: id(108) }).prerequisites.get(
      id(103),
    ).state,
    "completed",
  );
  assert.equal(dependencyView(expanded).prerequisites.size, 0);
});

// 選択中の子と前提の兄弟が同じ親に折り畳まれても、親に前提表示を残す。
test("folded sibling prerequisites remain highlighted on their parent", () => {
  const data = demo();
  data.dependencies.push({ source: id(104), target: id(103) });
  for (const [depth, target, aggregated] of [
    [99, 103, false],
    [0, 101, true],
  ]) {
    const graph = project(data, { depth, status: "all" });
    const selected = dependencyView(graph, { type: "issue", id: id(104) });
    assert.deepEqual(
      [...selected.prerequisites],
      [[id(target), { state: "completed", aggregated }]],
    );
  }
});

// 折り畳み時は子の依存として集計し、完了済み前提を未完了件数へ含めない。
test("card counts preserve prerequisite state and folded child meaning", () => {
  const data = demo();
  const expanded = dependencyView(project(data, { depth: 99, status: "all" }));
  assert.equal(expanded.summaries.get(id(107)).pending, 1);
  assert.equal(expanded.summaries.get(id(108)).pending, 0);
  assert.equal(expanded.summaries.get(id(102)).downstream, 1);
  const folded = dependencyView(project(data, { depth: 0, status: "all" }));
  assert.equal(folded.summaries.get(id(106)).pending, 1);
  assert.equal(folded.summaries.get(id(106)).aggregated, true);
  assert.equal(folded.summaries.get(id(101)).downstream, 4);
});
