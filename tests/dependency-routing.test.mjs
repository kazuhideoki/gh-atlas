import { test } from "node:test";
import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import { demo } from "./fixtures/demo.mjs";
import { project } from "../lib/graph.mjs";
import { dependencyView } from "../lib/dependency-view.mjs";
import {
  dependencyRoutes,
  dependencyPath,
  dependencyBounds,
} from "../lib/dependency-routing.mjs";
import {
  intersectsRoute,
  parallelOverlapCost,
} from "../lib/obstacle-route.mjs";
const id = (n) => `demo/task-map#${n}`;
function scene(data, view = {}) {
  const graph = project(data, { depth: 99, status: "all", ...view });
  const edges = dependencyView(graph).edges;
  return { graph, edges, routes: dependencyRoutes(graph.nodes, edges) };
}

// 経路の判定は、カードを横切らない・別レーンに分かれる・許可範囲に収まる、の3種類に揃える。
/** 探索経路が端点以外のカードを横切らない。 */
function assertAvoidsCards(waypoints, nodes, endpoints) {
  assert.ok(waypoints, "searched route has waypoints");
  const obstacles = nodes
    .filter((n) => !endpoints.includes(n.id))
    .map((n) => ({ ...n.position, ...n.style }));
  assert.equal(intersectsRoute(waypoints, obstacles), false);
}
/** 並べた位置の隣同士が最小間隔を超えて離れ、同じレーン・接続点を共有しない。 */
function assertSeparated(values, minimum, { inclusive = false, message } = {}) {
  const sorted = [...values].sort((a, b) => a - b);
  for (let i = 1; i < sorted.length; i++) {
    const gap = sorted[i] - sorted[i - 1];
    assert.ok(
      inclusive ? gap >= minimum : gap > minimum,
      message ?? `gap ${gap} must exceed ${minimum}`,
    );
  }
}
/** 位置が許可された範囲に収まる。既定では境界を含まない。 */
function assertBetween(value, low, high, { inclusive = false } = {}) {
  assert.ok(
    inclusive ? value >= low && value <= high : value > low && value < high,
    `${value} must be between ${low} and ${high}`,
  );
}

// 親の依存はヘッダーにつなぎ、複数の子依存は重ならない接続点へ分散する。
test("parent and child arrows attach separately without changing canonical pairs", () => {
  const data = demo();
  data.dependencies.push(
    ...[106, 107, 108].map((n) => ({ source: id(n), target: id(101) })),
  );
  const original = structuredClone(data);
  const { graph, edges, routes } = scene(data);
  const parent = graph.nodes.find((n) => n.id === id(101));
  const parentEdges = edges.filter((e) => e.source === id(101));
  const offsets = parentEdges.map((e) => routes.get(e.id).sourceOffset);
  assertSeparated(offsets, 0);
  for (const offset of offsets)
    assertBetween(parent.style.height / 2 + offset, 28, 68, {
      inclusive: true,
    });
  assert.deepEqual(data, original);
  assert.deepEqual(dependencyRoutes(graph.nodes, [...edges].reverse()), routes);
  const folded = scene(data, { depth: 0 });
  assert.equal(
    folded.edges.flatMap((e) => e.pairs).length,
    data.dependencies.length,
  );
});

// 孫から叔父への依存も、共通の親の余白を使いカード本文を横切らない。
test("nested and sibling dependencies use distinct lanes inside the common parent", () => {
  const data = demo();
  data.issues.push({
    ...data.issues[1],
    id: id(120),
    number: 120,
    parent: id(102),
    title: "Nested task",
  });
  data.dependencies = [104, 105].map((n) => ({
    source: id(n),
    target: id(120),
  }));
  const { graph, edges, routes } = scene(data);
  const parent = graph.nodes.find((n) => n.id === id(101));
  const sibling = graph.nodes.find((n) => n.id === id(104));
  assert.equal(edges.length, 2);
  assertSeparated(
    edges.map((e) => routes.get(e.id).laneX),
    0,
  );
  for (const e of edges) {
    const r = routes.get(e.id);
    assert.equal(r.sourceSide, "left");
    assert.equal(r.targetSide, "left");
    assertBetween(
      r.laneX,
      parent.position.x,
      parent.position.x + sibling.position.x,
    );
    const path = dependencyPath({
      sourceX: 100,
      sourceY: 100,
      targetX: 100,
      targetY: 300,
      data: r,
    }).path;
    assert.match(path, / Q /);
    assert.doesNotMatch(path, /NaN|undefined/);
  }
});

// 逆向き・縦配置・途中の別領域への迂回でも、矢印の前提→後続方向を維持する。
test("reversed, aligned, and obstructed layouts keep finite paths and correct endpoint sides", () => {
  const data = demo();
  data.dependencies = [{ source: id(111), target: id(102) }];
  for (const [kind, x] of [
    ["forward", 1200],
    ["reverse", -1200],
    ["aligned", 0],
  ]) {
    const { edges, routes } = scene(data, {
      positions: {
        [id(101)]: { x: 0, y: 0 },
        [id(106)]: { x: kind === "reverse" ? -600 : 600, y: 0 },
        [id(109)]: { x, y: kind === "aligned" ? 900 : 0 },
      },
    });
    const edge = edges[0],
      route = routes.get(edge.id);
    assert.equal(edge.source, id(102));
    assert.equal(edge.target, id(111));
    assert.equal(route.sourceSide, kind === "forward" ? "right" : "left");
    if (kind === "aligned") assert.ok(Number.isFinite(route.laneX));
    else assert.ok(route.routeY < 0);
    const result = dependencyPath({
      sourceX: 0,
      sourceY: 100,
      targetX: x,
      targetY: 500,
      data: route,
    });
    assert.doesNotMatch(result.path, /NaN|undefined/);
  }
});

// 密な迂回線も左右両方向で空き区間内を通り、出口を同じ位置へ重ねない。
test("dense detours keep distinct exits inside the gaps around an obstacle", () => {
  const nodes = ["a", "obstacle", "b"].map((id, i) => ({
    id,
    position: { x: i * 390, y: 0 },
    style: { width: 310, height: 162 },
    data: { expanded: false },
  }));
  for (const reverse of [false, true]) {
    const edges = Array.from({ length: 24 }, (_, i) => ({
      id: String(i),
      source: reverse ? "b" : "a",
      target: reverse ? "a" : "b",
    }));
    const routes = dependencyRoutes(nodes, edges);
    const exits = [];
    for (const route of routes.values()) {
      const nearLeft = reverse ? route.targetExitX : route.sourceExitX;
      const nearRight = reverse ? route.sourceExitX : route.targetExitX;
      assertBetween(nearLeft, 310, 390);
      assertBetween(nearRight, 700, 780);
      assert.ok(route.routeY < 0);
      exits.push(nearLeft);
    }
    assertSeparated(exits, 2.5, {
      message: "keep visible separation beyond the highlighted stroke width",
    });
    assert.deepEqual(dependencyRoutes(nodes, [...edges].reverse()), routes);
  }
});

// 横方向に重ならない経路帯の依存が増えても、既存の迂回高さを押し上げない。
test("unrelated detour bands do not shift each other's routes", () => {
  const nodes = Array.from({ length: 6 }, (_, i) => ({
    id: String(i),
    position: { x: (i % 3) * 390 + (i < 3 ? 0 : 1600), y: 0 },
    style: { width: 310, height: 162 },
    data: { expanded: false },
  }));
  const right = { id: "z-right", source: "3", target: "5" };
  const left = Array.from({ length: 20 }, (_, i) => ({
    id: `a-left-${i}`,
    source: "0",
    target: "2",
  }));
  const routes = dependencyRoutes(nodes, [...left, right]);
  assert.deepEqual(
    routes.get(right.id),
    dependencyRoutes(nodes, [right]).get(right.id),
  );
  assertSeparated(
    left.map((edge) => routes.get(edge.id).routeY),
    12,
    { inclusive: true },
  );
});

// 接触する障害物には側面の出口を作らず、上端から迂回する。
test("detours leave through the top when an obstacle touches the side", () => {
  const nodes = [0, 310, 700].map((x, i) => ({
    id: String(i),
    position: { x, y: 0 },
    style: { width: 310, height: 162 },
    data: {},
  }));
  for (const reverse of [false, true]) {
    const route = dependencyRoutes(nodes, [
      { id: "e", source: reverse ? "2" : "0", target: reverse ? "0" : "2" },
    ]).get("e");
    assert.equal(route[reverse ? "targetSide" : "sourceSide"], "top");
    assert.equal(route[reverse ? "targetExitX" : "sourceExitX"], 155);
    assert.ok(route.routeY < 0);
  }
  const dense = Array.from({ length: 24 }, (_, i) => ({
    id: String(i),
    source: "0",
    target: "2",
  }));
  const routes = dependencyRoutes(nodes, dense);
  assertSeparated(
    [...routes.values()].map((r) => r.sourceExitX),
    3,
  );
  for (const route of routes.values())
    assert.ok(route.exitSpacing > 0 && route.exitSpacing <= 80 / 23);
});

// 側面が接触し上側にも障害物がある場合は、下端から領域の下を迂回する。
test("touching detours use the lower corridor when the top is blocked", () => {
  const nodes = [
    ...[0, 310, 700].map((x, i) => ({
      id: String(i),
      position: { x, y: 400 },
      style: { width: 310, height: 162 },
      data: {},
    })),
    {
      id: "above",
      position: { x: 0, y: 200 },
      style: { width: 310, height: 180 },
      data: {},
    },
  ];
  for (const reverse of [false, true]) {
    const route = dependencyRoutes(nodes, [
      { id: "e", source: reverse ? "2" : "0", target: reverse ? "0" : "2" },
    ]).get("e");
    assert.equal(route[reverse ? "targetSide" : "sourceSide"], "bottom");
    assert.ok(route.routeY > 562);
    const bounds = dependencyBounds(
      nodes.map((n) => ({
        ...n.position,
        right: n.position.x + 310,
        bottom: n.position.y + n.style.height,
      })),
      [{ data: route }],
    );
    assert.ok(bounds.y + bounds.height > route.routeY);
  }
});

// 上下の両方が塞がれた接触端点は、空いている反対側の側面から迂回する。
test("detours leave the opposite side when both vertical exits are blocked", () => {
  const nodes = [
    ...[0, 310, 700].map((x, i) => ({
      id: String(i),
      position: { x, y: 400 },
      style: { width: 310, height: 162 },
      data: {},
    })),
    ...[200, 600].map((y) => ({
      id: `block${y}`,
      position: { x: 0, y },
      style: { width: 310, height: 180 },
      data: {},
    })),
  ];
  for (const reverse of [false, true]) {
    const route = dependencyRoutes(nodes, [
      { id: "e", source: reverse ? "2" : "0", target: reverse ? "0" : "2" },
    ]).get("e");
    assert.equal(route[reverse ? "targetSide" : "sourceSide"], "left");
    assert.ok(route[reverse ? "targetExitX" : "sourceExitX"] < 0);
    assert.ok(route.routeY > 780);
  }
});

// 側面反転後は元から同じ側へ出る線も含めて、最終的な接続点を分散する。
test("flipped side exits share port allocation with existing side connections", () => {
  const nodes = [
    ...[0, 310, 700, -500].map((x, i) => ({
      id: String(i),
      position: { x, y: 400 },
      style: { width: 310, height: 162 },
      data: {},
    })),
    ...[200, 600].map((y) => ({
      id: `block${y}`,
      position: { x: 0, y },
      style: { width: 310, height: 180 },
      data: {},
    })),
  ];
  const routes = dependencyRoutes(nodes, [
    { id: "flipped", source: "0", target: "2" },
    { id: "existing", source: "0", target: "3" },
  ]);
  const flipped = routes.get("flipped"),
    existing = routes.get("existing");
  assert.equal(flipped.sourceSide, "left");
  assert.equal(existing.sourceSide, "left");
  assertSeparated([flipped.sourceOffset, existing.sourceOffset], 12, {
    inclusive: true,
  });
});

// 再配分で端点が移動しても、移動可能範囲にある障害物を最初から迂回する。
test("obstacle checks cover the final redistributed side-port envelope", () => {
  const nodes = [
    ...[
      ["source", 0, 0, 310, 162],
      ["right", 700, 0, 310, 162],
      ["left", -700, 0, 310, 162],
      ["touch", 310, 0, 310, 162],
      ["above", 0, -200, 310, 180],
      ["below", 0, 200, 310, 180],
      ["nearLeft", -100, 110, 80, 100],
    ].map(([id, x, y, width, height]) => ({
      id,
      position: { x, y },
      style: { width, height },
      data: {},
    })),
  ];
  const edges = [
    ...Array.from({ length: 8 }, (_, i) => ({
      id: `a-flipped${i}`,
      source: "source",
      target: "right",
    })),
    { id: "z-existing", source: "source", target: "left" },
  ];
  const route = dependencyRoutes(nodes, edges).get("z-existing");
  assert.ok(route.sourceOffset > 16);
  assert.ok(Number.isFinite(route.routeY));
  assertBetween(route.sourceExitX, -20, 0);
});

// 左右の列から同じ空き区間へ出る依存は、その区間全体で別レーンを共有する。
test("opposing fallback groups allocate unique lanes in their shared corridor", () => {
  const nodes = [
    {
      id: "left-wall",
      position: { x: 0, y: 0 },
      style: { width: 310, height: 800 },
      data: {},
    },
    ...[310, 740].flatMap((x) =>
      [0, 500].map((y) => ({
        id: `${x}-${y}`,
        position: { x, y },
        style: { width: 310, height: 162 },
        data: {},
      })),
    ),
  ];
  const edges = [310, 740].flatMap((x) =>
    Array.from({ length: 12 }, (_, i) => ({
      id: `${x}-${i}`,
      source: `${x}-0`,
      target: `${x}-500`,
    })),
  );
  const lanes = [...dependencyRoutes(nodes, edges).values()]
    .map((r) => r.laneX)
    .sort((a, b) => a - b);
  for (const lane of lanes) assertBetween(lane, 620, 740);
  assertSeparated(lanes, 3.8);
});

// 迂回レーンをずらす先にカードがあれば、そのカードも避けた高さを再選択する。
test("detour lane shifts recheck cards above the initial corridor", () => {
  const nodes = [
    ...[0, 390, 780].map((x, i) => ({
      id: String(i),
      position: { x, y: 0 },
      style: { width: 310, height: 162 },
      data: {},
    })),
    {
      id: "above",
      position: { x: 400, y: -200 },
      style: { width: 310, height: 162 },
      data: {},
    },
  ];
  const routes = dependencyRoutes(
    nodes,
    ["a", "b"].map((id) => ({ id, source: "0", target: "2" })),
  );
  assert.equal(routes.get("a").routeY, -32);
  assert.ok(routes.get("b").routeY < -200);
  for (const route of routes.values())
    assert.ok(route.routeY < -200 || route.routeY > -38);
});

// 兄弟の直列・分岐・合流では長い線を外側に置き、出入口の順序で余分な交差を防ぐ。
test("sibling chains and shortcuts nest their lanes and ports in either direction", () => {
  for (const reverse of [false, true]) {
    const data = demo();
    const pairs = [
      [102, 103],
      [103, 104],
      [104, 105],
      [102, 105],
    ];
    data.dependencies = pairs.map(([from, to]) => ({
      source: id(reverse ? from : to),
      target: id(reverse ? to : from),
    }));
    const original = structuredClone(data.dependencies);
    const { graph, edges } = scene(data);
    // 自動整列後も逆向きの線を検証できるよう、カード位置を固定する。
    const siblings = graph.nodes
      .filter((node) => [102, 103, 104, 105].includes(node.data.issue?.number))
      .sort((a, b) => a.data.issue.number - b.data.issue.number);
    const positions = siblings
      .map((node) => node.position.y)
      .sort((a, b) => a - b);
    siblings.forEach((node, index) => {
      node.position.y = positions[index];
    });
    const routes = dependencyRoutes(graph.nodes, edges);
    const between = (a, b) =>
      edges.find(
        (e) =>
          [e.source, e.target].includes(id(a)) &&
          [e.source, e.target].includes(id(b)),
      );
    const port = (edge, n) =>
      routes.get(edge.id)[
        edge.source === id(n) ? "sourceOffset" : "targetOffset"
      ];
    const long = between(102, 105),
      top = between(102, 103),
      middle = between(103, 104),
      bottom = between(104, 105);
    for (const short of [top, middle, bottom])
      assert.ok(routes.get(long.id).laneX < routes.get(short.id).laneX);
    assert.ok(port(long, 102) < port(top, 102));
    assert.ok(port(long, 105) > port(bottom, 105));
    assert.ok(port(top, 103) < port(middle, 103));
    assert.deepEqual(
      dependencyRoutes(graph.nodes, [...edges].reverse()),
      routes,
    );
    assert.deepEqual(data.dependencies, original);
  }
});

// 別々の兄弟サブツリーに属する末端同士は、末端位置ではなく共通親の余白で結ぶ。
test("deep cross-subtree arrows stay outside both immediate child regions", () => {
  const data = demo();
  for (const [number, parent] of [
    [120, 102],
    [121, 104],
    [122, 120],
  ])
    data.issues.push({
      ...data.issues[1],
      id: id(number),
      number,
      parent: id(parent),
      title: "Nested task",
    });
  data.dependencies = [{ source: id(121), target: id(122) }];
  const { graph, edges, routes } = scene(data);
  const root = graph.nodes.find((n) => n.id === id(101));
  const branch = graph.nodes.find((n) => n.id === id(102));
  const route = routes.get(edges[0].id);
  assertBetween(
    route.laneX,
    root.position.x,
    root.position.x + branch.position.x,
  );
});

// 親自身と子孫の直接依存も親の内部余白を使い、隣の領域へはみ出さない。
test("ancestor endpoints route in their own reserved gutter in either direction", () => {
  for (const reverse of [false, true]) {
    const data = demo();
    data.issues.push({
      ...data.issues[1],
      id: id(120),
      number: 120,
      parent: id(102),
    });
    data.dependencies = [
      [101, 102],
      [101, 120],
      [102, 120],
    ].map(([a, b]) => ({
      source: id(reverse ? a : b),
      target: id(reverse ? b : a),
    }));
    const { graph, routes, edges } = scene(data);
    const nodes = new Map(graph.nodes.map((n) => [n.id, n]));
    const absoluteX = (node) =>
      node.position.x +
      (node.parentId ? absoluteX(nodes.get(node.parentId)) : 0);
    for (const edge of edges) {
      const parent = nodes.get(
        edge.source === id(101) || edge.target === id(101) ? id(101) : id(102),
      );
      const child = nodes.get(parent.id === id(101) ? id(102) : id(120));
      assertBetween(
        routes.get(edge.id).laneX,
        absoluteX(parent),
        absoluteX(child),
      );
    }
  }
});

// 別の列へ依存を追加しても、無関係な縦配置の線を左へ押し出さない。
test("aligned columns allocate lanes independently", () => {
  const nodes = ["a", "b", "c", "d"].map((id, index) => ({
    id,
    type: "issue",
    position: { x: index < 2 ? 0 : 1000, y: (index % 2) * 400 },
    style: { width: 310, height: 162 },
    data: { expanded: false },
  }));
  const left = { id: "left", source: "a", target: "b" },
    right = { id: "right", source: "c", target: "d" };
  const combined = dependencyRoutes(nodes, [left, right]);
  assert.deepEqual(
    combined.get(right.id),
    dependencyRoutes(nodes, [right]).get(right.id),
  );
  assert.deepEqual(
    combined.get(left.id),
    dependencyRoutes(nodes, [left]).get(left.id),
  );
});

// 同列の依存が密でも左隣のカードへ侵入せず、列間の幅へ等間隔に配置する。
test("dense fallback lanes stay between their column and its neighbor", () => {
  const nodes = [
    {
      id: "neighbor",
      position: { x: 0, y: 0 },
      style: { width: 310, height: 800 },
      data: {},
    },
    ...["a", "b"].map((id, i) => ({
      id,
      position: { x: 430, y: i * 500 },
      style: { width: 310, height: 162 },
      data: {},
    })),
  ];
  const edges = Array.from({ length: 24 }, (_, i) => ({
    id: String(i),
    source: i % 2 ? "a" : "b",
    target: i % 2 ? "b" : "a",
  }));
  const routes = dependencyRoutes(nodes, edges);
  const lanes = [...routes.values()].map((r) => r.laneX).sort((a, b) => a - b);
  for (const lane of lanes) assertBetween(lane, 310, 430);
  assertSeparated(lanes, 3.8);
});

// 接する列の間に幅ゼロのレーンを作らず、可視の経路を維持する。
test("touching columns retain finite visible fallback spacing", () => {
  const nodes = [
    {
      id: "neighbor",
      position: { x: 0, y: 0 },
      style: { width: 310, height: 800 },
      data: {},
    },
    ...["a", "b"].map((id, i) => ({
      id,
      position: { x: 310, y: i * 500 },
      style: { width: 310, height: 162 },
      data: {},
    })),
  ];
  const routes = dependencyRoutes(nodes, [
    { id: "ab", source: "a", target: "b" },
  ]);
  assert.ok(routes.get("ab").exitSpacing >= 1.5);
  assert.ok(routes.get("ab").laneX > 620);
  assert.equal(routes.get("ab").sourceSide, "right");
  assert.equal(routes.get("ab").targetSide, "right");
});

// 左右を接する領域に挟まれても、上下の空き区間を使って隣のカードを横切らない。
test("fallbacks pinched between touching regions use clear vertical ports", () => {
  const nodes = [
    ...[0, 620].map((x) => ({
      id: `wall${x}`,
      position: { x, y: 0 },
      style: { width: 310, height: 800 },
      data: {},
    })),
    ...["a", "b"].map((id, i) => ({
      id,
      position: { x: 310, y: i * 500 },
      style: { width: 310, height: 162 },
      data: {},
    })),
  ];
  for (const reverse of [false, true]) {
    const r = dependencyRoutes(nodes, [
      { id: "edge", source: reverse ? "b" : "a", target: reverse ? "a" : "b" },
    ]).get("edge");
    assert.equal(r.sourceSide, reverse ? "top" : "bottom");
    assert.equal(r.targetSide, reverse ? "bottom" : "top");
    const result = dependencyPath({
      sourceX: 465,
      sourceY: reverse ? 500 : 162,
      targetX: 465,
      targetY: reverse ? 162 : 500,
      data: r,
    });
    assert.doesNotMatch(result.path, /NaN|undefined/);
    assert.equal(result.sx, 465);
    assert.equal(result.tx, 465);
    assert.equal(r.laneX, undefined);
  }
  const dense = Array.from({ length: 24 }, (_, i) => ({
    id: String(i),
    source: "a",
    target: "b",
  }));
  for (const route of dependencyRoutes(nodes, dense).values())
    assert.ok(route.exitSpacing > 0 && route.exitSpacing <= 80 / 23);
});

// 左右と中央の直線経路が塞がれている場合は、上端・下端から領域群の外周へ迂回する。
test("pinched fallback with an intermediate card routes around the outside", () => {
  const nodes = [
    ...[0, 620].map((x) => ({
      id: `wall${x}`,
      position: { x, y: 0 },
      style: { width: 310, height: 1000 },
      data: {},
    })),
    ...["a", "middle", "b"].map((id, i) => ({
      id,
      position: { x: 310, y: i * 300 },
      style: { width: 310, height: 162 },
      data: {},
    })),
  ];
  for (const reverse of [false, true]) {
    const route = dependencyRoutes(nodes, [
      { id: "edge", source: reverse ? "b" : "a", target: reverse ? "a" : "b" },
    ]).get("edge");
    assert.equal(route.sourceSide, reverse ? "bottom" : "top");
    assert.equal(route.targetSide, reverse ? "top" : "bottom");
    assert.ok(
      route.outerTop < 0 && route.outerBottom > 1000 && route.laneX < 0,
    );
    const bounds = dependencyBounds(
      nodes.map((n) => ({
        ...n.position,
        right: n.position.x + 310,
        bottom: n.position.y + n.style.height,
      })),
      [{ data: route }],
    );
    assert.ok(
      bounds.y < route.outerTop && bounds.y + bounds.height > route.outerBottom,
    );
    const path = dependencyPath({
      sourceX: 465,
      sourceY: reverse ? 762 : 0,
      targetX: 465,
      targetY: reverse ? 0 : 762,
      data: route,
    }).path;
    assert.doesNotMatch(path, /NaN|undefined/);
  }
});

// 直接の上下経路と上方迂回が同じ上端を使う場合も、最後にまとめて接続点を分散する。
test("vertical and detour paths share the final top-port allocation", () => {
  const nodes = [
    ...[0, 620].map((x) => ({
      id: `wall${x}`,
      position: { x, y: 400 },
      style: { width: 310, height: 800 },
      data: {},
    })),
    ...[
      ["a", 310, 0],
      ["b", 310, 500],
      ["far", 1010, 500],
    ].map(([id, x, y]) => ({
      id,
      position: { x, y },
      style: { width: 310, height: 162 },
      data: {},
    })),
  ];
  const routes = dependencyRoutes(nodes, [
    { id: "vertical", source: "b", target: "a" },
    { id: "detour", source: "b", target: "far" },
  ]);
  const vertical = routes.get("vertical"),
    detour = routes.get("detour");
  assert.equal(vertical.sourceSide, "top");
  assert.equal(detour.sourceSide, "top");
  assertSeparated([vertical.sourceOffset, detour.sourceOffset], 12, {
    inclusive: true,
  });
  assert.equal(detour.sourceExitX, 465 + detour.sourceOffset);
  assert.equal(vertical.exitSpacing, 12);
  assert.ok(detour.exitSpacing > 0 && detour.exitSpacing <= 12);
});

/** 表示上のまとまりでも、依存線はカードと外枠の間に確保した別々のレーンを通る。 */
test("standalone collection dependencies use reserved internal lanes", () => {
  const nodes = [
    {
      id: "neighbor",
      position: { x: 0, y: 0 },
      style: { width: 310, height: 2000 },
      data: {},
    },
    {
      id: "collection",
      type: "collection",
      position: { x: 430, y: 0 },
      style: { width: 460, height: 2000 },
      data: { expanded: true },
    },
    ...Array.from({ length: 10 }, (_, i) => ({
      id: String(i),
      type: "issue",
      parentId: "collection",
      position: { x: 126, y: 80 + i * 178 },
      style: { width: 310, height: 162 },
      data: {},
    })),
  ];
  const edges = Array.from({ length: 9 }, (_, i) => ({
    id: `e${i}`,
    source: String(i),
    target: String(i + 1),
  }));
  const routes = dependencyRoutes(nodes, edges);
  for (const route of routes.values()) assertBetween(route.laneX, 430, 556);
  assertSeparated(
    [...routes.values()].map((route) => route.laneX),
    0,
  );
});

/** 表示上のまとまりの左余白は、内部依存の本数に応じて親Issueと同様に広がる。 */
test("standalone collection reserves space for its internal dependency", () => {
  const data = demo();
  const original = data.issues.find((issue) => issue.number === 112);
  data.issues.push({
    ...original,
    id: id(114),
    number: 114,
    title: "単独の後続",
    boundary: false,
    dependenciesKnown: true,
  });
  data.dependencies.push({ source: id(114), target: id(112) });
  const graph = project(data, {
    depth: 99,
    status: "all",
    collapsed: { __unparented: false },
  });
  const collection = graph.nodes.find((node) => node.id === "__unparented");
  const child = graph.nodes.find((node) => node.id === id(112));
  assert.equal(child.parentId, collection.id);
  assert.equal(child.position.x, 46);
  assert.equal(collection.style.width, 380);
});

/** 他の領域を避ける探索に切り替わっても、表示上のまとまり内のカードを横切らない。 */
test("searched standalone dependency avoids intermediate collection cards", () => {
  const nodes = [
    {
      id: "other0",
      position: { x: 406, y: 579 },
      style: { width: 279, height: 721 },
      data: {},
    },
    {
      id: "other1",
      position: { x: 646, y: 106 },
      style: { width: 168, height: 337 },
      data: {},
    },
    {
      id: "collection",
      type: "collection",
      position: { x: 430, y: 0 },
      style: { width: 350, height: 1000 },
      data: { expanded: true },
    },
    ...Array.from({ length: 5 }, (_, i) => ({
      id: String(i),
      type: "issue",
      parentId: "collection",
      position: { x: 20, y: 70 + i * 178 },
      style: { width: 310, height: 162 },
      data: { expanded: false },
    })),
  ];
  const route = dependencyRoutes(nodes, [
    { id: "dependency", source: "4", target: "1" },
  ]).get("dependency");
  assert.ok(route.waypoints);
  assert.equal(
    intersectsRoute(
      route.waypoints,
      nodes.slice(5, 7).map((node) => ({
        x: 430 + node.position.x,
        y: node.position.y,
        ...node.style,
      })),
    ),
    false,
  );
});

// 全体表示には迂回線の左右の折り返しも収め、非表示の線は範囲を広げない。
test("scene fitting includes both detour exits and excludes hidden routes", () => {
  const bounds = dependencyBounds(
    [{ x: 0, y: 0, right: 100, bottom: 100 }],
    [
      { data: { sourceExitX: -200, targetExitX: 400, routeY: -100 } },
      {
        hidden: true,
        data: { sourceExitX: -2000, targetExitX: 4000, routeY: -1000 },
      },
    ],
  );
  assertBetween(bounds.x, -2000, -200);
  assertBetween(bounds.x + bounds.width, 400, 4000);
  assertBetween(bounds.y, -1000, -100);
});

// 深い階層のサイズ再計算が指数的に増えず、表示と折り畳みを短時間で完了できる。
test("deep hierarchy projection finishes within a bounded worker process", () => {
  const result = spawnSync(
    process.execPath,
    [
      "--input-type=module",
      "-e",
      `
    import {project} from ${JSON.stringify(new URL("../lib/graph.mjs", import.meta.url).href)};
    import {demo} from ${JSON.stringify(new URL("./fixtures/demo.mjs", import.meta.url).href)};
    const data=demo();
    data.issues=Array.from({length:60},(_,i)=>({...data.issues[0],id:'deep'+i,number:i+1,parent:i?'deep'+(i-1):null}));
    data.dependencies=Array.from({length:58},(_,i)=>({source:'deep'+(i+2),target:'deep1'}));
    data.prs=[];
    const open=project(data,{depth:99,status:'all'});
    const folded=project(data,{depth:0,status:'all'});
    if(open.nodes.length!==60 || folded.nodes.length!==1)process.exit(1);
  `,
    ],
    { timeout: 5000, encoding: "utf8" },
  );
  assert.equal(result.error, undefined, result.error?.message);
  assert.equal(result.status, 0, result.stderr);
});

// 同じ物理列の異なるルート間でも重なる区間を別レーンにし、他列からの影響は受けない。
test("overlapping spans between different root pairs share only their physical column", () => {
  const nodes = ["a", "b", "c", "d", "e", "f"].map((id, index) => ({
    id,
    type: "issue",
    position: { x: index < 4 ? 0 : 1000, y: (index % 4) * 250 },
    style: { width: 310, height: 162 },
    data: { expanded: false },
  }));
  const outer = { id: "outer", source: "a", target: "d" },
    inner = { id: "inner", source: "b", target: "c" },
    other = { id: "other", source: "e", target: "f" };
  const routes = dependencyRoutes(nodes, [outer, inner, other]);
  assertSeparated([routes.get(outer.id).laneX, routes.get(inner.id).laneX], 0);
  const own = dependencyRoutes(nodes, [outer, inner]);
  for (const e of [outer, inner])
    assert.deepEqual(routes.get(e.id), own.get(e.id));
  assert.deepEqual(
    routes.get(other.id),
    dependencyRoutes(nodes, [other]).get(other.id),
  );
});

// 遠い列や塞がれた出口に引きずられず、実際に空いている通路を選ぶ。
for (const [name, rectangles] of [
  [
    "distant walls",
    [
      ["source", 310, 300, 310, 162],
      ["target", 310, 900, 310, 162],
      ["above", 310, 0, 310, 162],
      ["blocker", 310, 600, 310, 162],
      ["left", 0, 1800, 310, 500],
      ["right", 620, 1800, 310, 500],
    ],
  ],
  [
    "blocked lower exit",
    [
      ["source", 310, 900, 310, 162],
      ["target", 930, 300, 310, 162],
      ["middle", 620, 600, 310, 162],
      ["above", 310, 150, 310, 162],
      ["below", 930, 900, 310, 162],
      ["right", 1240, 600, 310, 162],
    ],
  ],
])
  test(`free corridor search avoids cards with ${name}`, async () => {
    const nodes = rectangles.map(([id, x, y, width, height]) => ({
      id,
      position: { x, y },
      style: { width, height },
      data: { expanded: false },
    }));
    const edge = { id: "edge", source: "source", target: "target" };
    const route = dependencyRoutes(nodes, [edge]).get(edge.id);
    assertAvoidsCards(route.waypoints, nodes, ["source", "target"]);
    const bounds = dependencyBounds([], [{ data: route }]);
    for (const [x, y] of route.waypoints) {
      assertBetween(x, bounds.x, bounds.x + bounds.width, { inclusive: true });
      assertBetween(y, bounds.y, bounds.y + bounds.height, { inclusive: true });
    }
    assert.deepEqual(
      dependencyRoutes([...nodes].reverse(), [edge]).get(edge.id),
      route,
    );
  });

// 同じ空き通路を逆方向に通る探索結果も重ねない。
test("searched routes reserve separate parallel corridors", () => {
  const nodes = [
    [930, 0],
    [930, 180],
    [930, 540],
    [930, 720],
    [620, 180],
    [1240, 900],
  ].map(([x, y], i) => ({
    id: String(i),
    position: { x, y },
    style: { width: 310, height: 162 },
    data: { expanded: false },
  }));
  const edges = [
    { id: "a", source: "2", target: "0" },
    { id: "b", source: "1", target: "3" },
  ];
  const routes = dependencyRoutes(nodes, edges);
  const paths = edges.map((e) => routes.get(e.id).waypoints);
  edges.forEach((edge, i) =>
    assertAvoidsCards(paths[i], nodes, [edge.source, edge.target]),
  );
  const segments = (p) => p.slice(1).map((b, i) => [p[i], b]);
  for (const [a, b] of segments(paths[0]))
    for (const [c, d] of segments(paths[1])) {
      const v = a[0] === b[0],
        axis = v ? 1 : 0,
        fixed = 1 - axis;
      if (v !== (c[0] === d[0]) || Math.abs(a[fixed] - c[fixed]) >= 8) continue;
      const overlap =
        Math.min(Math.max(a[axis], b[axis]), Math.max(c[axis], d[axis])) -
        Math.max(Math.min(a[axis], b[axis]), Math.min(c[axis], d[axis]));
      assert.ok(overlap <= 0, `parallel lines overlap ${overlap}`);
    }
  assert.deepEqual(dependencyRoutes(nodes, [...edges].reverse()), routes);
});

// 探索済みの線を、後から確定する通常の迂回線が覆わない。
test("later default detours respect previously searched corridors", () => {
  const nodes = [
    [620, 720],
    [0, 540],
    [620, 360],
    [0, 180],
    [310, 360],
    [-310, 180],
  ].map(([x, y], i) => ({
    id: String(i),
    position: { x, y },
    style: { width: 310, height: 162 },
    data: { expanded: false },
  }));
  const edges = [
    { id: "a", source: "0", target: "3" },
    { id: "b", source: "2", target: "1" },
  ];
  const routes = dependencyRoutes(nodes, edges);
  const first = routes.get("a").waypoints,
    second = routes.get("b").waypoints;
  assert.ok(first);
  assert.ok(second);
  const overlap = parallelOverlapCost([first]);
  assert.equal(
    second.slice(1).some((p, i) => overlap(second[i], p) > 0),
    false,
  );
  assert.deepEqual(dependencyRoutes(nodes, [...edges].reverse()), routes);
});

// 物理列の境界を端点が作る場合も、同列経路の横線を検査する。
test("column boundary endpoints avoid intermediate regions", () => {
  const nodes = [
    ["target", 500, 0, 310, 340],
    ["middle", 300, 600, 400, 520],
    ["source", 800, 800, 620, 520],
  ].map(([id, x, y, width, height]) => ({
    id,
    position: { x, y },
    style: { width, height },
    data: { expanded: false },
  }));
  const edge = { id: "a", source: "source", target: "target" };
  const route = dependencyRoutes(nodes, [edge]).get(edge.id);
  assertAvoidsCards(route.waypoints, nodes, ["source", "target"]);
});
