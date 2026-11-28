export const prerequisiteText = {
  pending: "前提未完了",
  completed: "前提完了",
  unknown: "前提要確認",
};

// 不採用・取得不明で閉じた前提を、成果が得られたものとして薄くしない。
export function prerequisiteState(pair, issues) {
  const issue = issues.get(pair.target);
  if (issue?.state === "closed" && issue.status === "completed")
    return "completed";
  return issue?.state === "open" ? "pending" : "unknown";
}

export function splitDependencies(pairs, scope) {
  return {
    prerequisites: pairs.filter(
      (p) => scope.has(p.source) && !scope.has(p.target),
    ),
    downstream: pairs.filter(
      (p) => scope.has(p.target) && !scope.has(p.source),
    ),
    internal: pairs.filter((p) => scope.has(p.source) && scope.has(p.target)),
  };
}

// 正本の待つ側→前提とpairsは維持し、描画する端点だけを前提→後続へ反転する。
export function dependencyView(graph, selection) {
  const scope = new Set();
  if (selection?.type === "issue" && graph?.issues.has(selection.id)) {
    scope.add(selection.id);
    for (const id of scope)
      for (const child of graph.children.get(id) || []) scope.add(child);
  }
  const focused =
    scope.size > 0 ||
    (selection?.type === "edge" &&
      graph?.groups.some((e) => e.id === selection.id));
  const prerequisites = new Map();
  for (const edge of graph?.groups || []) {
    const pairs = edge.pairs.filter(
      (pair) => scope.has(pair.source) && !scope.has(pair.target),
    );
    if (!pairs.length) continue;
    const previous = prerequisites.get(edge.target);
    const states = pairs.map((pair) => prerequisiteState(pair, graph.issues));
    if (previous) states.push(previous.state);
    prerequisites.set(edge.target, {
      state: states.includes("pending")
        ? "pending"
        : states.includes("unknown")
          ? "unknown"
          : "completed",
      aggregated: Boolean(
        previous?.aggregated ||
        pairs.some((pair) => pair.target !== edge.target),
      ),
    });
  }
  const edges = (graph?.edges || []).map((e) => {
    const progress = { pending: 0, completed: 0, unknown: 0 };
    for (const pair of e.pairs)
      progress[prerequisiteState(pair, graph.issues)]++;
    const state =
      progress.completed === e.pairs.length
        ? "completed"
        : progress.pending > 0
          ? "pending"
          : "unknown";
    const summary = [
      progress.pending > 0 && `未完了${progress.pending}`,
      progress.unknown > 0 && `要確認${progress.unknown}`,
      state === "completed" && "完了済み",
    ]
      .filter(Boolean)
      .join("・");
    const highlighted =
      (selection?.type === "edge" && selection.id === e.id) ||
      e.pairs.some((p) => scope.has(p.source) || scope.has(p.target));
    return {
      ...e,
      source: e.target,
      target: e.source,
      prerequisiteState: state,
      highlighted,
      dimmed: Boolean(focused && !highlighted),
      label: e.aggregated
        ? `子Issue間の前提 ${e.pairs.length}件 · ${summary}`
        : e.pairs.length > 1
          ? `完了の前提 ${e.pairs.length}件 · ${summary}`
          : prerequisiteText[state],
      ariaLabel: e.pairs
        .map(
          (p) =>
            `#${graph.issues.get(p.source)?.number}の完了には、#${graph.issues.get(p.target)?.number}の成果が必要（${prerequisiteText[prerequisiteState(p, graph.issues)]}）`,
        )
        .join("。"),
    };
  });
  const summaries = new Map();
  for (const node of graph?.nodes || []) {
    if (node.type !== "issue") continue;
    const incoming = graph.groups.filter(
      (g) => g.source === node.id && g.source !== g.target,
    );
    const outgoing = graph.groups.filter(
      (g) => g.target === node.id && g.source !== g.target,
    );
    const own = incoming.flatMap((g) => g.pairs);
    summaries.set(node.id, {
      aggregated:
        incoming.some((g) => g.aggregated) ||
        outgoing.some((g) => g.aggregated),
      pending: own.filter(
        (p) => prerequisiteState(p, graph.issues) === "pending",
      ).length,
      unknown: own.filter(
        (p) => prerequisiteState(p, graph.issues) === "unknown",
      ).length,
      downstream: outgoing.reduce((count, g) => count + g.pairs.length, 0),
    });
  }
  return { edges, scope, prerequisites, summaries };
}
