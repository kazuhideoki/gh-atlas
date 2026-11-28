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
  const children = nodes.filter((n) => n.parentId === id).sort(byPosition);
  const expandable = current.data.kids > 0 || current.data.count > 0;
  if (key === "right") {
    if (expandable && !current.data.expanded)
      return { toggle: id, expanded: true };
    return { id: children[0]?.id || id };
  }
  if (key === "left") {
    if (expandable && current.data.expanded)
      return { toggle: id, expanded: false };
    return { id: current.parentId || id };
  }
  const siblings = nodes
    .filter((n) => n.parentId === current.parentId)
    .sort(byPosition);
  const index = siblings.findIndex((n) => n.id === id);
  return {
    id: siblings[
      Math.max(
        0,
        Math.min(siblings.length - 1, index + (key === "down" ? 1 : -1)),
      )
    ].id,
  };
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
