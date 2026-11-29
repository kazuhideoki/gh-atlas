export function direction(event) {
  if (event.metaKey || event.altKey || event.shiftKey) return null;
  if (event.ctrlKey)
    return { f: "right", b: "left", n: "down", p: "up" }[event.key] || null;
  return (
    {
      ArrowRight: "right",
      ArrowLeft: "left",
      ArrowDown: "down",
      ArrowUp: "up",
    }[event.key] || null
  );
}

function byPosition(a, b) {
  return a.position.x - b.position.x || a.position.y - b.position.y;
}

export function navigate(nodes, id, key) {
  const current = nodes.find((n) => n.id === id);
  if (!current)
    return { id: nodes.filter((n) => !n.parentId).sort(byPosition)[0]?.id };
  const expandable = current.data.kids > 0 || current.data.count > 0;
  if (key === "right") {
    if (expandable && !current.data.expanded)
      return { toggle: id, expanded: true };
    const children = nodes.filter((n) => n.parentId === id).sort(byPosition);
    return { id: children[0]?.id || id };
  }
  if (key === "left") {
    if (expandable && current.data.expanded)
      return { toggle: id, expanded: false };
    return { id: current.parentId || id };
  }
  const childrenByParent = new Map();
  for (const node of nodes) {
    const parent = node.parentId ?? null;
    if (!childrenByParent.has(parent)) childrenByParent.set(parent, []);
    childrenByParent.get(parent).push(node);
  }
  // The graph supplies only displayed cards. Sort siblings in their shared
  // coordinate space and visit each subtree before moving to the next sibling.
  const order = [];
  function visitChildren(parent) {
    for (const node of (childrenByParent.get(parent) ?? []).sort(byPosition)) {
      order.push(node.id);
      visitChildren(node.id);
    }
  }
  visitChildren(null);
  const index = order.indexOf(id);
  return { id: order[index + (key === "down" ? 1 : -1)] ?? id };
}

export function jumpCandidates(issues, prs = [], query = "") {
  const term = query.trim().replace(/^#/, "").toLowerCase();
  const matches = (item) =>
    `${item.number} ${item.title}`.toLowerCase().includes(term);
  const related = new Map();
  if (term) {
    for (const pr of prs) {
      if (!matches(pr)) continue;
      for (const id of pr.closes ?? (pr.primary?.id ? [pr.primary.id] : [])) {
        const linked = related.get(id) || [];
        linked.push(pr);
        related.set(id, linked);
      }
    }
  }
  return issues.flatMap((issue) => {
    const matchedPRs = related.get(issue.id) || [];
    return matches(issue) || matchedPRs.length
      ? [{ issue, prs: matchedPRs }]
      : [];
  });
}
