import { dependencyContainer } from "./dependency-routing.mjs";
import { prerequisiteState } from "./dependency-view.mjs";

import { issueFilter } from "./issue-status.mjs";

// 保存済みの範囲が取得対象から外れたら、選択欄と実際の表示を揃える。
export function resolveScope(snapshot, scope) {
  if (!scope) return "";
  const parent = snapshot.issues.find((i) => i.id === scope && !i.boundary);
  return parent && snapshot.issues.some((i) => i.parent === scope) ? scope : "";
}

// GitHubのsourceは後続、targetは前提。同じ親の子だけを安定して並べる。
function orderChildren(ids, issues, dependencies) {
  const compare = (a, b) =>
    issues.get(a).number - issues.get(b).number || a.localeCompare(b);
  const remaining = new Set(ids);
  const incoming = new Map(ids.map((id) => [id, new Set()]));
  const outgoing = new Map(ids.map((id) => [id, new Set()]));
  for (const { source, target } of dependencies) {
    if (!remaining.has(source) || !remaining.has(target) || source === target)
      continue;
    incoming.get(source).add(target);
    outgoing.get(target).add(source);
  }
  const ordered = [];
  while (remaining.size) {
    const ready = [...remaining].filter((id) => incoming.get(id).size === 0);
    // 不正な循環があっても描画を止めず、残りを番号順で表示する。
    if (!ready.length) return [...ordered, ...[...remaining].sort(compare)];
    const next = ready.sort(compare)[0];
    remaining.delete(next);
    ordered.push(next);
    for (const dependent of outgoing.get(next))
      incoming.get(dependent).delete(next);
  }
  return ordered;
}

// フィルタで消した端点と、折り畳みで代表させた端点を区別する。
export function project(snapshot, view = {}) {
  const scope = resolveScope(snapshot, view.scope);
  const issues = new Map(snapshot.issues.map((i) => [i.id, { ...i }]));
  const checked = new Set();
  for (const i of issues.values()) {
    if (checked.has(i.id)) continue;
    const seen = new Set([i.id]);
    let p = i.parent;
    while (p && issues.has(p) && !checked.has(p)) {
      if (seen.has(p)) {
        i.parent = null;
        i.parentKnown = false;
        break;
      }
      seen.add(p);
      p = issues.get(p).parent;
    }
    if (!p || !issues.has(p) || checked.has(p)) {
      for (const id of seen) checked.add(id);
    } else checked.add(i.id);
  }
  const children = new Map();
  for (const i of issues.values())
    if (i.parent && issues.has(i.parent)) {
      if (!children.has(i.parent)) children.set(i.parent, []);
      children.get(i.parent).push(i.id);
    }
  const siblingDependencies = new Map();
  for (const edge of snapshot.dependencies) {
    const parent = issues.get(edge.source)?.parent;
    if (!children.has(parent) || parent !== issues.get(edge.target)?.parent)
      continue;
    if (!siblingDependencies.has(parent)) siblingDependencies.set(parent, []);
    siblingDependencies.get(parent).push(edge);
  }
  for (const [parent, ids] of children)
    children.set(
      parent,
      orderChildren(ids, issues, siblingDependencies.get(parent) || []),
    );
  const ancestors = new Map();
  const ancestry = (id) => {
    if (ancestors.has(id)) return ancestors.get(id);
    const out = [];
    let p = issues.get(id)?.parent;
    while (p && issues.has(p)) {
      out.push(p);
      if (ancestors.has(p)) {
        out.push(...ancestors.get(p));
        break;
      }
      p = issues.get(p).parent;
    }
    ancestors.set(id, out);
    return out;
  };
  const inScope = (i) =>
    !scope || i.id === scope || ancestry(i.id).includes(scope);
  const match = (i) =>
    (!i.boundary ||
      (snapshot.scopeMode === "open-and-closed-children" &&
        i.repo !== snapshot.repo &&
        i.state === "closed" &&
        issues.get(i.parent)?.repo === snapshot.repo &&
        issues.get(i.parent)?.state === "open")) &&
    inScope(i) &&
    (view.showClosedStandalone ||
      i.state !== "closed" ||
      i.parent ||
      !i.parentKnown ||
      children.has(i.id)) &&
    (!view.query ||
      `${i.title} #${i.number}`
        .toLowerCase()
        .includes(view.query.toLowerCase())) &&
    (!view.status ||
      view.status === "all" ||
      (["open", "closed"].includes(view.status)
        ? i.state === view.status
        : issueFilter(i) === view.status));
  const matched = new Set([...issues.values()].filter(match).map((i) => i.id));
  // 表示上の折り畳み・絞り込みで未解消の前提を見落とさない。
  const activePrIssues = new Set();
  const prsByIssue = new Map();
  let activePrClosesUnknown = false;
  for (const pr of snapshot.prs) {
    const active = pr.status === "open" || pr.status === "draft";
    if (active && pr.closesKnown === false) activePrClosesUnknown = true;
    for (const id of new Set(pr.closes)) {
      if (active) activePrIssues.add(id);
      if (!prsByIssue.has(id)) prsByIssue.set(id, []);
      prsByIssue.get(id).push(pr);
    }
  }
  const unresolved = new Set(
    snapshot.dependencies
      .filter((pair) => prerequisiteState(pair, issues) !== "completed")
      .map((pair) => pair.source),
  );
  const candidates = new Set(
    [...issues.values()]
      .filter(
        (i) =>
          i.state === "open" &&
          i.status === "open" &&
          !snapshot.relationsPending &&
          !activePrClosesUnknown &&
          !i.boundary &&
          !children.has(i.id) &&
          i.parentKnown &&
          i.childrenKnown &&
          i.dependenciesKnown &&
          !unresolved.has(i.id) &&
          !activePrIssues.has(i.id),
      )
      .map((i) => i.id),
  );
  const candidateCounts = new Map();
  for (const id of candidates)
    if (matched.has(id))
      for (const parent of ancestry(id))
        candidateCounts.set(parent, (candidateCounts.get(parent) || 0) + 1);
  const included = new Set(matched);
  // 親自身の状態とは別に、絞り込み・折り畳みに関係なく子孫の着手を伝える。
  const activeDescendantCounts = new Map();
  for (const issue of issues.values())
    if (issue.state === "open" && issue.status === "started")
      for (const parent of ancestry(issue.id))
        activeDescendantCounts.set(
          parent,
          (activeDescendantCounts.get(parent) || 0) + 1,
        );
  for (const id of matched) for (const p of ancestry(id)) included.add(p);
  const boundary = new Set();
  const relevant = snapshot.dependencies.filter((e) => {
    if (!included.has(e.source) && !included.has(e.target)) return false;
    const prerequisite = issues.get(e.target);
    // 表示対象外の完了済み前提は図へ戻さず、元の関係は詳細用に保持する。
    return !(
      (!included.has(e.target) || prerequisite?.boundary) &&
      prerequisite?.state === "closed" &&
      prerequisite.status === "completed"
    );
  });
  for (const e of relevant)
    for (const id of [e.source, e.target])
      if (!included.has(id)) {
        included.add(id);
        boundary.add(id);
      }
  for (const id of included) if (issues.get(id)?.boundary) boundary.add(id);
  const depth = (id) => ancestry(id).length;
  const closed = (id) =>
    view.collapsed?.[id] ?? depth(id) >= Number(view.depth ?? 1);
  const representative = (id) => {
    if (boundary.has(id)) return id;
    return (
      ancestry(id).findLast(
        (p) => included.has(p) && !boundary.has(p) && closed(p),
      ) || id
    );
  };
  const visible = new Set([...included].map(representative));
  const grouped = new Map();
  for (const e of relevant) {
    const source = representative(e.source),
      target = representative(e.target),
      id = `${source}->${target}`;
    if (!grouped.has(id))
      grouped.set(id, { id, source, target, pairs: [], aggregated: false });
    const g = grouped.get(id);
    g.pairs.push(e);
    g.aggregated ||= source !== e.source || target !== e.target;
  }
  const rootIds = [...issues.values()]
    // 境界の親は子を展開しないため、取得済みの子を別の表示起点にする。
    .filter((i) => !i.parent || !issues.has(i.parent) || boundary.has(i.parent))
    .map((i) => i.id);
  const roots = rootIds.filter((id) => visible.has(id) && !boundary.has(id));
  const parentRoots = roots.filter((id) => children.has(id));
  const boundaryParentRoots = roots.filter(
    (id) => !children.has(id) && boundary.has(issues.get(id)?.parent),
  );
  const loneRoots = roots.filter(
    (id) => !children.has(id) && !boundary.has(issues.get(id)?.parent),
  );
  const bins = [
    ...parentRoots.map((id) => ({ id, ids: [id], real: true })),
    {
      id: "__unparented",
      title: "親のまとまりなし",
      ids: loneRoots,
    },
    {
      id: "__boundary_parent_children",
      title: "範囲外・絞り込み外の親を持つ課題",
      ids: boundaryParentRoots,
    },
    {
      id: "__boundary",
      title: "範囲外・絞り込み外の関連Issue",
      ids: [...boundary].filter((id) => visible.has(id)),
    },
  ].filter((b) => b.ids.length);
  const nodes = [];
  const containerCounts = new Map();
  for (const g of grouped.values()) {
    if (g.source === g.target) continue;
    const container = dependencyContainer(
      g.source,
      g.target,
      (key) => issues.get(key)?.parent,
    );
    if (container)
      containerCounts.set(container, (containerCounts.get(container) || 0) + 1);
  }
  for (const bin of bins.filter((bin) => !bin.real)) {
    const members = new Set(bin.ids);
    const count = [...grouped.values()].filter(
      (edge) =>
        edge.source !== edge.target &&
        members.has(edge.source) &&
        members.has(edge.target),
    ).length;
    containerCounts.set(bin.id, count);
  }
  const gutter = (id) => 36 + 10 * (containerCounts.get(id) || 0);
  const collectionWidth = (id) => 310 + gutter(id) + 24;
  const sizes = new Map();
  const visibleSize = (id) => {
    if (sizes.has(id)) return sizes.get(id);
    const kids =
      closed(id) || boundary.has(id)
        ? []
        : (children.get(id) || []).filter(
            (k) => visible.has(k) && !boundary.has(k),
          );
    const size = {
      width: kids.length
        ? Math.max(
            330,
            ...kids.map((k) => visibleSize(k).width + gutter(id) + 24),
          )
        : 310,
      height: kids.length
        ? 136 + kids.reduce((sum, k) => sum + visibleSize(k).height + 16, 0)
        : 162,
    };
    sizes.set(id, size);
    return size;
  };
  function add(id, parentId, position) {
    if (!visible.has(id)) return;
    const i = issues.get(id);
    if (!i) return;
    const kids = boundary.has(id) ? [] : children.get(id) || [];
    const expanded = kids.length && !closed(id);
    const size = expanded
      ? visibleSize(id)
      : { width: expanded ? visibleSize(id).width : 310, height: 162 };
    const internal = grouped.get(`${id}->${id}`)?.pairs || [];
    nodes.push({
      id,
      type: "issue",
      parentId,
      position,
      style: { width: size.width, height: size.height },
      data: {
        issue: i,
        kids: kids.length,
        expanded,
        internal,
        boundary: boundary.has(id),
        candidate: candidates.has(id) && !boundary.has(id),
        activeDescendantCount: activeDescendantCounts.get(id) || 0,
        candidateCount:
          !expanded && !boundary.has(id) && i.state === "open"
            ? candidateCounts.get(id) || 0
            : 0,
        prs: prsByIssue.get(id) || [],
      },
    });
    if (expanded) {
      let y = 136;
      for (const child of kids.filter(
        (k) => visible.has(k) && !boundary.has(k),
      )) {
        add(child, id, { x: gutter(id), y });
        y += visibleSize(child).height + 16;
      }
    }
  }
  const columnHeights = [0, 0, 0];
  const columnWidth = Math.max(
    430,
    ...parentRoots.map((id) => visibleSize(id).width + 80),
    ...bins
      .filter((bin) => !bin.real)
      .map((bin) => collectionWidth(bin.id) + 80),
  );
  for (const bin of bins) {
    // 表示中の子だけで領域の高さを求め、折り畳み後の余白を詰める。
    const col = columnHeights.indexOf(Math.min(...columnHeights));
    const expanded =
      view.collapsed?.[bin.id] === undefined
        ? ["__boundary", "__boundary_parent_children"].includes(bin.id)
        : !view.collapsed[bin.id];
    const reserved = bin.real
      ? visibleSize(bin.id).height
      : expanded
        ? 80 + bin.ids.length * 178
        : 140;
    const position = view.positions?.[bin.id] || {
      x: col * columnWidth,
      y: columnHeights[col],
    };
    columnHeights[col] += reserved + 80;
    if (bin.real) {
      add(bin.id, undefined, position);
      continue;
    }
    nodes.push({
      id: bin.id,
      type: "collection",
      position,
      style: {
        width: collectionWidth(bin.id),
        height: expanded ? 80 + bin.ids.length * 178 : 112,
      },
      data: {
        title: bin.title,
        count: bin.ids.length,
        expanded,
        ids: bin.ids,
        candidateCount: expanded
          ? 0
          : bin.ids.filter(
              (id) =>
                candidates.has(id) && matched.has(id) && !boundary.has(id),
            ).length,
      },
    });
    // 合成の表示グループは依存の端点にしない。閉じたときも小さい独立ノードを残す。
    if (expanded)
      bin.ids.forEach((id, n) =>
        add(id, bin.id, { x: gutter(bin.id), y: 70 + n * 178 }),
      );
    else {
      const members = new Set(bin.ids);
      const needed = new Set(
        relevant
          .flatMap((e) => [e.source, e.target])
          .filter((id) => members.has(id)),
      );
      let n = 0;
      for (const id of needed)
        add(id, undefined, { x: position.x, y: position.y + 145 + n++ * 178 });
    }
  }
  const present = new Set(nodes.map((n) => n.id));
  const edges = [...grouped.values()].filter(
    (e) =>
      e.source !== e.target && present.has(e.source) && present.has(e.target),
  );
  return {
    nodes,
    edges,
    issues,
    children,
    matched,
    groups: [...grouped.values()],
    bins,
  };
}
