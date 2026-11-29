import test from "node:test";
import assert from "node:assert/strict";
import { direction, navigate, jumpCandidates } from "../lib/keyboard.mjs";
const nodes = [
  { id: "a", data: { kids: 1, expanded: true } },
  { id: "child", parentId: "a", data: {} },
  { id: "b", data: { kids: 1, expanded: false } },
  { id: "group", data: { count: 2, expanded: false } },
].map((node, index) => ({ ...node, position: { x: 0, y: index * 200 } }));
// MacのControl移動と矢印の対応を保証し、修飾キーの競合を避ける。
test("Mac cursor keys follow arrow navigation", () => {
  for (const [key, value] of Object.entries({
    f: "right",
    b: "left",
    n: "down",
    p: "up",
  }))
    assert.equal(direction({ key, ctrlKey: true }), value);
  assert.equal(direction({ key: "ArrowDown" }), "down");
  assert.equal(direction({ key: "f", ctrlKey: true, metaKey: true }), null);
  assert.equal(direction({ key: "ArrowDown", altKey: true }), null);
});
/** 左右は親子を移動し、展開・折り畳みを切り替える。 */
test("horizontal navigation moves between parent and child or toggles expansion", () => {
  assert.deepEqual(navigate(nodes, "a", "right"), { id: "child" });
  assert.deepEqual(navigate(nodes, "child", "left"), { id: "a" });
  assert.deepEqual(navigate(nodes, "a", "left"), {
    toggle: "a",
    expanded: false,
  });
  assert.deepEqual(navigate(nodes, "b", "right"), {
    toggle: "b",
    expanded: true,
  });
  assert.deepEqual(navigate(nodes, "group", "right"), {
    toggle: "group",
    expanded: true,
  });
});

/** 上下は表示中の子孫をたどり、折り畳み中の配下を飛ばす。 */
test("vertical navigation visits visible subtrees in both directions", () => {
  const [parent, child, collapsed, group] = nodes;
  const cards = [
    {
      id: "group-child",
      parentId: "group",
      position: { x: 30, y: 70 },
      data: {},
    },
    { id: "child-last", parentId: "a", position: { x: 0, y: 400 }, data: {} },
    {
      id: "grandchild",
      parentId: "child",
      position: { x: 30, y: 100 },
      data: {},
    },
    collapsed,
    { ...child, data: { kids: 1, expanded: true } },
    { ...group, data: { count: 1, expanded: true } },
    parent,
  ];
  const order = [
    "a",
    "child",
    "grandchild",
    "child-last",
    "b",
    "group",
    "group-child",
  ];
  assert.deepEqual(navigate(cards, "missing", "down"), { id: order[0] });
  for (const [index, id] of order.entries()) {
    assert.deepEqual(navigate(cards, id, "down"), {
      id: order[index + 1] ?? id,
    });
    assert.deepEqual(navigate(cards, id, "up"), { id: order[index - 1] ?? id });
  }
});

/** Issue番号や配列順に依存せず、兄弟を左から右へ、同じX座標では上から下へたどり、手動移動にも追従する。 */
test("navigation reads sibling positions left to right and follows moved cards", () => {
  const cards = [
    { id: "#10", position: { x: 400, y: 300 }, data: {} },
    { id: "#20", position: { x: 400, y: 0 }, data: {} },
    { id: "#30", position: { x: 0, y: 300 }, data: {} },
    { id: "#40", position: { x: 0, y: 0 }, data: {} },
  ];
  const order = ["#40", "#30", "#20", "#10"];
  assert.deepEqual(navigate(cards, null, "down"), { id: order[0] });
  for (let i = 0; i < order.length; i++) {
    assert.deepEqual(navigate(cards, order[i], "down"), {
      id: order[Math.min(i + 1, order.length - 1)],
    });
    assert.deepEqual(navigate(cards, order[i], "up"), {
      id: order[Math.max(i - 1, 0)],
    });
  }
  const nested = cards.map((card) => ({ ...card, parentId: "parent" }));
  const parent = {
    id: "parent",
    position: { x: 1000, y: 1000 },
    data: { kids: 4, expanded: true },
  };
  assert.deepEqual(navigate([parent, ...nested], "parent", "right"), {
    id: "#40",
  });
  assert.deepEqual(navigate([parent, ...nested], "#30", "down"), { id: "#20" });
  assert.deepEqual(navigate([parent, ...nested], "#30", "left"), {
    id: "parent",
  });
  cards[0] = { ...cards[0], position: { x: -400, y: 0 } };
  assert.deepEqual(navigate(cards, "#10", "down"), { id: "#40" });
  assert.deepEqual(navigate([], null, "down"), { id: undefined });
});

/** PR検索はGitHubの終了リンクで指定された各Issueを返す。 */
test("jump search resolves matching PRs to all their closing issues", () => {
  const issues = [
    { id: "repo#10", number: 10, title: "録音" },
    { id: "repo#11", number: 11, title: "再生" },
  ];
  const prs = [
    {
      id: "pr:201",
      number: 201,
      title: "Buffer fix",
      primary: { status: "linked", id: "repo#10" },
      closes: ["repo#10", "repo#11"],
    },
    {
      id: "pr:202",
      number: 202,
      title: "Buffer cleanup",
      primary: { status: "linked", id: "repo#10" },
    },
    {
      id: "pr:203",
      number: 203,
      title: "Unlinked",
      primary: { status: "none" },
    },
    {
      id: "pr:204",
      number: 204,
      title: "Unknown",
      primary: { status: "unknown" },
    },
  ];
  for (const query of ["201", "#201", " #201 ", "BUFFER FIX"]) {
    assert.deepEqual(jumpCandidates(issues, prs, query), [
      { issue: issues[0], prs: [prs[0]] },
      { issue: issues[1], prs: [prs[0]] },
    ]);
  }
  assert.deepEqual(jumpCandidates(issues, prs, "buffer"), [
    { issue: issues[0], prs: prs.slice(0, 2) },
    { issue: issues[1], prs: [prs[0]] },
  ]);
  assert.deepEqual(jumpCandidates(issues, prs, "203"), []);
  assert.deepEqual(jumpCandidates(issues, prs, "204"), []);
  assert.deepEqual(jumpCandidates(issues, prs, "#11"), [
    { issue: issues[1], prs: [] },
  ]);
  assert.deepEqual(jumpCandidates(issues, prs, "再生"), [
    { issue: issues[1], prs: [] },
  ]);
  assert.deepEqual(
    jumpCandidates(issues, prs, ""),
    issues.map((issue) => ({ issue, prs: [] })),
  );
});
