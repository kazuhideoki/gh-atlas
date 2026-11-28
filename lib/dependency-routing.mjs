import {
  intersectsRoute,
  obstacleRoute,
  parallelOverlapCost,
  portPoint,
} from "./obstacle-route.mjs";

export function dependencyContainer(source, target, parentOf) {
  const ancestors = new Set();
  for (let id = source; id; id = parentOf(id)) ancestors.add(id);
  for (let id = target; id; id = parentOf(id)) if (ancestors.has(id)) return id;
  return null;
}

// Routing is presentation-only. Canonical pairs and collapsed-edge aggregation stay intact.
export function dependencyRoutes(nodes, edges) {
  const byId = new Map(nodes.map((n) => [n.id, n]));
  const boxes = new Map();
  function box(id) {
    if (boxes.has(id)) return boxes.get(id);
    const n = byId.get(id);
    const parent = n.parentId ? box(n.parentId) : { x: 0, y: 0 };
    const b = {
      x: parent.x + n.position.x,
      y: parent.y + n.position.y,
      width: n.style.width,
      height: n.style.height,
    };
    b.anchorY = b.y + (n.data.expanded ? 48 : b.height / 2);
    boxes.set(id, b);
    return b;
  }
  nodes.forEach((n) => box(n.id));
  const routes = new Map();
  const ports = new Map();
  const lanes = new Map();
  const fallbackRoutes = new Map();
  const rootOf = (id) => {
    while (byId.get(id)?.parentId) id = byId.get(id).parentId;
    return id;
  };
  // Horizontal overlap defines a physical column, regardless of dependency pairs.
  const columns = new Map();
  let column;
  for (const n of nodes
    .filter((n) => !n.parentId)
    .sort((a, b) => box(a.id).x - box(b.id).x || a.id.localeCompare(b.id))) {
    const b = box(n.id);
    if (!column || b.x > column.right)
      column = { x: b.x, right: b.x + b.width };
    else column.right = Math.max(column.right, b.x + b.width);
    columns.set(n.id, column);
  }
  const detours = [];
  const exits = new Map();
  // Short spans stay nearest the cards; longer spans wrap outside them.
  const span = (e) => Math.abs(box(e.source).anchorY - box(e.target).anchorY);
  const ordered = [...edges].sort(
    (a, b) => span(a) - span(b) || a.id.localeCompare(b.id),
  );
  for (const e of ordered) {
    const sn = byId.get(e.source),
      tn = byId.get(e.target);
    const s = box(e.source),
      t = box(e.target);
    const container = dependencyContainer(
      e.source,
      e.target,
      (id) => byId.get(id)?.parentId,
    );
    const commonParent = container;
    const sameColumn =
      Math.max(s.x, t.x) < Math.min(s.x + s.width, t.x + t.width);
    const left = sameColumn || s.x + s.width / 2 > t.x + t.width / 2;
    const route = {
      sourceSide: left ? "left" : "right",
      targetSide: sameColumn || !left ? "left" : "right",
      sourceOffset: 0,
      targetOffset: 0,
    };
    if (sameColumn) {
      const key = commonParent || columns.get(rootOf(e.source));
      const lane = lanes.get(key) || 0;
      lanes.set(key, lane + 1);
      const branchUnder = (id) => {
        if (id === commonParent) return null;
        while (byId.get(id).parentId !== commonParent)
          id = byId.get(id).parentId;
        return id;
      };
      const baseX = commonParent
        ? Math.min(
            ...[e.source, e.target]
              .map(branchUnder)
              .filter(Boolean)
              .map((id) => box(id).x),
          )
        : columns.get(rootOf(e.source)).x;
      route.laneX = baseX - 16 - lane * 10;
      if (!commonParent) {
        const roots = [box(rootOf(e.source)), box(rootOf(e.target))];
        const down = s.y < t.y;
        const top = down ? s.y + s.height : t.y + t.height;
        const bottom = down ? t.y : s.y;
        const excluded = new Set();
        for (const endpoint of [e.source, e.target])
          for (let id = endpoint; id; id = byId.get(id)?.parentId)
            excluded.add(id);
        const minX = Math.min(s.x + s.width / 2, t.x + t.width / 2) - 40;
        const maxX = Math.max(s.x + s.width / 2, t.x + t.width / 2) + 40;
        const verticalClear =
          bottom > top &&
          !nodes.some((node) => {
            if (excluded.has(node.id)) return false;
            const b = box(node.id);
            return (
              b.x < maxX &&
              b.x + b.width > minX &&
              b.y < bottom &&
              b.y + b.height > top
            );
          });
        if (roots.every((b) => b.x > key.x && b.x + b.width < key.right)) {
          if (verticalClear) {
            delete route.laneX;
            route.vertical = true;
            route.sourceSide = down ? "bottom" : "top";
            route.targetSide = down ? "top" : "bottom";
          } else {
            const occupied = nodes
              .filter((node) => !node.parentId && columns.get(node.id) === key)
              .map((node) => box(node.id));
            route.outer = true;
            route.outerTop = Math.min(...occupied.map((b) => b.y)) - 32;
            route.outerBottom =
              Math.max(...occupied.map((b) => b.y + b.height)) + 32;
            route.sourceSide = down ? "top" : "bottom";
            route.targetSide = down ? "bottom" : "top";
          }
        }
        const right =
          Math.max(...roots.map((b) => key.right - b.x - b.width)) <
          Math.max(...roots.map((b) => b.x - key.x));
        if (right && !route.vertical && !route.outer)
          route.sourceSide = route.targetSide = "right";
        const side = right ? "right" : "left";
        const groupKey = `${key.x}:${side}`;
        if (!fallbackRoutes.has(groupKey))
          fallbackRoutes.set(groupKey, { column: key, side, routes: [] });
        if (!route.vertical) fallbackRoutes.get(groupKey).routes.push(route);
      }
    }
    routes.set(e.id, route);
    for (const [end, node, other] of [
      ["source", sn, t],
      ["target", tn, s],
    ]) {
      const key = `${node.id}:${route[`${end}Side`]}`;
      if (!ports.has(key)) ports.set(key, []);
      ports.get(key).push({ route, end, node, other, id: e.id });
    }
  }
  const corridors = new Map();
  for (const { column, side, routes: group } of fallbackRoutes.values()) {
    const others = [...new Set(columns.values())];
    const left =
      side === "right"
        ? column.right
        : Math.max(
            ...others
              .filter((other) => other.right <= column.x)
              .map((other) => other.right),
          );
    const right =
      side === "left"
        ? column.x
        : Math.min(
            ...others
              .filter((other) => other.x >= column.right)
              .map((other) => other.x),
          );
    const key = `${left}:${right}`;
    if (!corridors.has(key)) corridors.set(key, { left, right, entries: [] });
    group.forEach((route, index) =>
      corridors.get(key).entries.push({ route, side, index }),
    );
  }
  for (const { left, right, entries } of corridors.values()) {
    entries.sort((a, b) =>
      a.side === b.side
        ? a.side === "right"
          ? a.index - b.index
          : b.index - a.index
        : a.side === "right"
          ? -1
          : 1,
    );
    const gap = right - left;
    const margin = Math.min(16, gap / 4);
    const spacing = Math.min(
      10,
      (gap - 2 * margin) / Math.max(1, entries.length - 1),
    );
    const base = entries.some((e) => e.side === "right")
      ? left + margin
      : right - margin - (entries.length - 1) * spacing;
    entries.forEach(({ route }, index) => {
      route.laneX = base + index * spacing;
      route.exitSpacing = spacing;
      if (route.outer) {
        route.outerTop -= index * 12;
        route.outerBottom += index * 12;
      }
    });
  }
  // Order all incoming and outgoing ports together to avoid shared attachment points.
  function distributePorts(groups) {
    for (const group of groups.values()) {
      const sameSide = group.every(({ route }) => route.laneX != null);
      group.sort((a, b) => {
        if (!sameSide)
          return a.other.anchorY - b.other.anchorY || a.id.localeCompare(b.id);
        // Above connections use the upper ports, below connections the lower ones.
        // Within each half, nested spans attach in the reverse order of their peers
        // so the horizontal ends do not cut across the inner vertical lanes.
        const center = box(a.node.id).anchorY;
        const half = (entry) => (entry.other.anchorY < center ? 0 : 1);
        return (
          half(a) - half(b) ||
          b.other.anchorY - a.other.anchorY ||
          a.id.localeCompare(b.id)
        );
      });
      group.forEach(({ route, end, node }, index) => {
        const height = node.style.height;
        const center = node.data.expanded ? 48 : height / 2;
        const span = Math.min(
          node.data.expanded ? 40 : 80,
          (group.length - 1) * 12,
        );
        const offset =
          group.length > 1 ? (index / (group.length - 1) - 0.5) * span : 0;
        route[`${end}Offset`] = route.vertical
          ? offset
          : center + offset - height / 2;
        if (route.vertical && group.length > 1)
          route.exitSpacing = Math.min(
            route.exitSpacing ?? Infinity,
            span / (group.length - 1),
          );
      });
    }
  }
  distributePorts(ports);
  for (const e of [...edges].sort((a, b) => a.id.localeCompare(b.id))) {
    const route = routes.get(e.id);
    if (route.laneX != null || route.vertical) continue;
    const s = box(e.source),
      t = box(e.target);
    const sr = rootOf(e.source),
      tr = rootOf(e.target);
    const sy = s.y + s.height / 2 + route.sourceOffset;
    const ty = t.y + t.height / 2 + route.targetOffset;
    const left = route.sourceSide === "left";
    const sx = s.x + (left ? 0 : s.width),
      tx = t.x + (left ? t.width : 0);
    const obstacles = nodes
      .filter((n) => !n.parentId && n.id !== sr && n.id !== tr)
      .map((n) => box(n.id))
      .filter(
        (b) =>
          b.x < Math.max(sx, tx) &&
          b.x + b.width > Math.min(sx, tx) &&
          b.y < Math.max(s.anchorY, t.anchorY) + 56 &&
          b.y + b.height > Math.min(s.anchorY, t.anchorY) - 56,
      );
    if (!obstacles.length) continue;
    route.routeY =
      Math.min(box(sr).y, box(tr).y, ...obstacles.map((b) => b.y)) - 32;
    const band = {
      left: Math.min(box(sr).x, box(tr).x),
      right: Math.max(box(sr).x + box(sr).width, box(tr).x + box(tr).width),
    };
    const rootBoxes = nodes
      .filter((node) => !node.parentId)
      .map((node) => ({ id: node.id, ...box(node.id) }));
    const freeDetourY = (start, below) => {
      const occupied = [
        ...rootBoxes
          .filter((b) => b.x < band.right && b.x + b.width > band.left)
          .map((b) => ({
            min: b.y - 4,
            max: b.y + b.height + 4,
            above: b.y - 32,
            below: b.y + b.height + 32,
          })),
        ...detours
          .filter((d) => d.left < band.right && d.right > band.left)
          .map((d) => ({
            min: d.y - 12,
            max: d.y + 12,
            above: d.y - 12,
            below: d.y + 12,
          })),
      ].sort((a, b) => (below ? a.min - b.min : b.max - a.max));
      let y = start;
      for (const interval of occupied)
        if (y > interval.min && y < interval.max)
          y = below ? interval.below : interval.above;
      return y;
    };
    route.routeY = freeDetourY(route.routeY, false);
    const endpoints = [
      [sr, s, left ? -1 : 1, sy],
      [tr, t, left ? 1 : -1, ty],
    ];
    const touchesSide = (root, direction, anchorY) => {
      const b = box(root),
        boundary = b.x + (direction > 0 ? b.width : 0);
      return rootBoxes.some(
        (other) =>
          other.id !== root &&
          (direction > 0
            ? other.x === boundary
            : other.x + other.width === boundary) &&
          other.y < anchorY &&
          other.y + other.height > route.routeY,
      );
    };
    const blockedAbove = endpoints.some(
      ([root, endpoint, direction]) =>
        touchesSide(root, direction, endpoint.anchorY + 40) &&
        rootBoxes.some(
          (other) =>
            other.id !== root &&
            other.x < endpoint.x + endpoint.width / 2 + 40 &&
            other.x + other.width > endpoint.x + endpoint.width / 2 - 40 &&
            other.y < endpoint.y &&
            other.y + other.height > route.routeY,
        ),
    );
    if (blockedAbove) {
      route.detourBelow = true;
      route.routeY =
        Math.max(
          ...rootBoxes
            .filter((b) => b.x < band.right && b.x + b.width > band.left)
            .map((b) => b.y + b.height),
        ) + 32;
    }
    if (route.detourBelow) route.routeY = freeDetourY(route.routeY, true);
    detours.push({ ...band, y: route.routeY });
    const addExit = (root, direction, anchorY, end) => {
      const b = box(root);
      const endpoint = box(end === "source" ? e.source : e.target);
      anchorY = endpoint.anchorY;
      let boundary = b.x + (direction > 0 ? b.width : 0);
      const availableGap = () =>
        Math.min(
          ...nodes
            .filter((n) => !n.parentId && n.id !== root)
            .map((n) => box(n.id))
            .filter(
              (other) =>
                other.y < Math.max(anchorY + 40, route.routeY) &&
                other.y + other.height > Math.min(anchorY - 40, route.routeY),
            )
            .map((other) =>
              direction > 0
                ? other.x - boundary
                : boundary - other.x - other.width,
            )
            .filter((gap) => gap >= 0),
        );
      let gap = availableGap();
      const portY = route.detourBelow
        ? endpoint.y + endpoint.height
        : endpoint.y;
      const verticalBlocked = rootBoxes.some(
        (other) =>
          other.id !== root &&
          other.x < endpoint.x + endpoint.width / 2 + 40 &&
          other.x + other.width > endpoint.x + endpoint.width / 2 - 40 &&
          other.y < Math.max(portY, route.routeY) &&
          other.y + other.height > Math.min(portY, route.routeY),
      );
      if (gap === 0 && verticalBlocked) {
        direction *= -1;
        boundary = b.x + (direction > 0 ? b.width : 0);
        gap = availableGap();
        route[`${end}Side`] = direction > 0 ? "right" : "left";
      }
      if (gap === 0) {
        route[`${end}Side`] = route.detourBelow ? "bottom" : "top";
        route[`${end}Offset`] = 0;
        route[`${end}ExitX`] = endpoint.x + endpoint.width / 2;
        return;
      }
      const key = `${root}:${direction}`;
      if (!exits.has(key)) exits.set(key, []);
      exits.get(key).push({ route, end, boundary, direction, gap });
    };
    addExit(sr, left ? -1 : 1, sy, "source");
    addExit(tr, left ? 1 : -1, ty, "target");
  }
  // Spread the complete set evenly; do not bunch later exits against the obstacle.
  for (const group of exits.values()) {
    const gap = Math.min(...group.map((entry) => entry.gap));
    const margin = Number.isFinite(gap) ? Math.min(8, gap / 4) : 24;
    const spacing = Math.min(
      10,
      (gap - 2 * margin) / Math.max(1, group.length - 1),
    );
    group.forEach(({ route, end, boundary, direction }, index) => {
      route[`${end}ExitX`] = boundary + direction * (margin + index * spacing);
      route.exitSpacing = Math.min(route.exitSpacing ?? Infinity, spacing);
    });
  }
  // Detour selection can change sides after the provisional port allocation.
  const finalPorts = new Map();
  for (const edge of edges) {
    const route = routes.get(edge.id);
    for (const [end, id, other] of [
      ["source", edge.source, edge.target],
      ["target", edge.target, edge.source],
    ]) {
      const key = `${id}:${route[`${end}Side`]}`;
      if (!finalPorts.has(key)) finalPorts.set(key, []);
      finalPorts.get(key).push({
        route,
        end,
        node: byId.get(id),
        other: box(other),
        id: edge.id,
      });
    }
  }
  distributePorts(finalPorts);
  const topPorts = new Map();
  for (const edge of edges) {
    const route = routes.get(edge.id);
    for (const end of ["source", "target"]) {
      if (!["top", "bottom"].includes(route[`${end}Side`])) continue;
      const id = edge[end];
      const key = `${id}:${route[`${end}Side`]}`;
      if (!topPorts.has(key)) topPorts.set(key, []);
      topPorts.get(key).push({ route, end, id: edge.id, node: id });
    }
  }
  for (const group of topPorts.values()) {
    group.sort((a, b) => a.id.localeCompare(b.id));
    const b = box(group[0].node),
      span = Math.min(80, (group.length - 1) * 12);
    group.forEach(({ route, end }, index) => {
      const offset =
        group.length > 1 ? (index / (group.length - 1) - 0.5) * span : 0;
      route[`${end}Offset`] = offset;
      if (route.routeY != null)
        route[`${end}ExitX`] = b.x + b.width / 2 + offset;
      if (group.length > 1)
        route.exitSpacing = Math.min(
          route.exitSpacing ?? Infinity,
          span / (group.length - 1),
        );
    });
  }
  const reserved = [],
    searched = [];
  // Check the complete complex route, including its entry legs, against other regions.
  for (const edge of [...edges].sort((a, b) => a.id.localeCompare(b.id))) {
    const route = routes.get(edge.id);
    if (!route.outer && route.routeY == null && route.laneX == null) continue;
    const source = box(edge.source),
      target = box(edge.target);
    const endpoint = (b, end) =>
      portPoint(
        b,
        route[`${end}Side`],
        route[`${end}Offset`] +
          (["left", "right"].includes(route[`${end}Side`])
            ? b.y + b.height / 2 - b.anchorY
            : 0),
      );
    const a = endpoint(source, "source"),
      b = endpoint(target, "target");
    const fromY =
      route.sourceSide === "top" ? route.outerTop : route.outerBottom;
    const toY = route.targetSide === "top" ? route.outerTop : route.outerBottom;
    const points =
      !route.outer && route.laneX != null
        ? [a, [route.laneX, a[1]], [route.laneX, b[1]], b]
        : route.outer
          ? [
              a,
              [a[0], fromY],
              [route.laneX, fromY],
              [route.laneX, toY],
              [b[0], toY],
              b,
            ]
          : [
              a,
              [route.sourceExitX, a[1]],
              [route.sourceExitX, route.routeY],
              [route.targetExitX, route.routeY],
              [route.targetExitX, b[1]],
              b,
            ];
    const endpointAncestors = new Set();
    for (const id of [edge.source, edge.target])
      for (let ancestor = id; ancestor; ancestor = byId.get(ancestor)?.parentId)
        endpointAncestors.add(ancestor);
    const obstacles = nodes
      .filter(
        (node) =>
          !endpointAncestors.has(node.id) &&
          (node.type === "issue" || !node.parentId),
      )
      .map((node) => box(node.id));
    const overlap = parallelOverlapCost(searched);
    if (
      !intersectsRoute(points, obstacles) &&
      !points.slice(1).some((p, i) => overlap(points[i], p) > 0)
    ) {
      reserved.push(points);
      continue;
    }
    const offsets = (end, side) => {
      const id = edge[end],
        node = byId.get(id),
        span = node.data.expanded && ["left", "right"].includes(side) ? 40 : 80;
      const used = edges
        .filter((other) => other.id !== edge.id)
        .flatMap((other) =>
          ["source", "target"]
            .filter(
              (otherEnd) =>
                other[otherEnd] === id &&
                routes.get(other.id)[`${otherEnd}Side`] === side,
            )
            .map(
              (otherEnd) =>
                routes.get(other.id)[`${otherEnd}Offset`] +
                (["left", "right"].includes(side)
                  ? node.style.height / 2 -
                    (node.data.expanded ? 48 : node.style.height / 2)
                  : 0),
            ),
        );
      const slots = [-span / 2, ...used, span / 2].sort((a, b) => a - b);
      let offset = 0,
        gap = -1;
      for (let i = 1; i < slots.length; i++)
        if (slots[i] - slots[i - 1] > gap) {
          gap = slots[i] - slots[i - 1];
          offset = (slots[i] + slots[i - 1]) / 2;
        }
      return offset;
    };
    const planned = obstacleRoute(source, target, obstacles, offsets, reserved);
    if (!planned) continue; // Fully enclosed manual layouts have no non-crossing route.
    for (const key of [
      "laneX",
      "routeY",
      "sourceExitX",
      "targetExitX",
      "outerTop",
      "outerBottom",
      "outer",
      "vertical",
    ])
      delete route[key];
    Object.assign(route, planned);
    reserved.push(planned.waypoints);
    searched.push(planned.waypoints);
    for (const end of ["source", "target"]) {
      const node = byId.get(edge[end]);
      if (["left", "right"].includes(route[`${end}Side`]))
        route[`${end}Offset`] +=
          (node.data.expanded ? 48 : node.style.height / 2) -
          node.style.height / 2;
    }
  }
  const spacingGroups = new Map();
  for (const edge of edges)
    for (const end of ["source", "target"]) {
      const route = routes.get(edge.id),
        key = `${edge[end]}:${route[`${end}Side`]}`;
      if (!spacingGroups.has(key)) spacingGroups.set(key, []);
      spacingGroups.get(key).push({ route, offset: route[`${end}Offset`] });
    }
  for (const group of spacingGroups.values()) {
    group.sort((a, b) => a.offset - b.offset);
    for (let i = 1; i < group.length; i++) {
      const spacing = group[i].offset - group[i - 1].offset;
      if (spacing <= 0) continue;
      for (const entry of [group[i - 1], group[i]])
        entry.route.exitSpacing = Math.min(
          entry.route.exitSpacing ?? Infinity,
          spacing,
        );
    }
  }
  return routes;
}

// Rounded orthogonal paths retain clear lanes where a free curve would cross cards.
function rounded(points, radius = 16) {
  let path = `M ${points[0][0]} ${points[0][1]}`;
  for (let i = 1; i < points.length - 1; i++) {
    const [x, y] = points[i],
      prev = points[i - 1],
      next = points[i + 1];
    const before = Math.hypot(x - prev[0], y - prev[1]);
    const after = Math.hypot(next[0] - x, next[1] - y);
    const r = Math.min(radius, before / 2, after / 2);
    if (!before || !after) continue;
    path += ` L ${x + ((prev[0] - x) * r) / before} ${y + ((prev[1] - y) * r) / before}`;
    path += ` Q ${x} ${y} ${x + ((next[0] - x) * r) / after} ${y + ((next[1] - y) * r) / after}`;
  }
  return `${path} L ${points.at(-1)[0]} ${points.at(-1)[1]}`;
}

export function dependencyPath({ sourceX, sourceY, targetX, targetY, data }) {
  const sourceVertical = ["top", "bottom"].includes(data.sourceSide);
  const targetVertical = ["top", "bottom"].includes(data.targetSide);
  const sx = sourceX + (sourceVertical ? data.sourceOffset : 0),
    sy = sourceY + (sourceVertical ? 0 : data.sourceOffset);
  const tx = targetX + (targetVertical ? data.targetOffset : 0),
    ty = targetY + (targetVertical ? 0 : data.targetOffset);
  const sign = data.sourceSide === "right" ? 1 : -1;
  let path;
  if (data.waypoints) {
    path = rounded([[sx, sy], ...data.waypoints.slice(1, -1), [tx, ty]], 4);
  } else if (data.outer) {
    const sourceY =
      data.sourceSide === "top" ? data.outerTop : data.outerBottom;
    const targetY =
      data.targetSide === "top" ? data.outerTop : data.outerBottom;
    path = rounded([
      [sx, sy],
      [sx, sourceY],
      [data.laneX, sourceY],
      [data.laneX, targetY],
      [tx, targetY],
      [tx, ty],
    ]);
  } else if (data.vertical) {
    const midY = (sy + ty) / 2;
    path = `M ${sx} ${sy} C ${sx} ${midY}, ${tx} ${midY}, ${tx} ${ty}`;
  } else if (data.laneX != null) {
    path = rounded([
      [sx, sy],
      [data.laneX, sy],
      [data.laneX, ty],
      [tx, ty],
    ]);
  } else if (data.routeY != null) {
    path = rounded([
      [sx, sy],
      [data.sourceExitX, sy],
      [data.sourceExitX, data.routeY],
      [data.targetExitX, data.routeY],
      [data.targetExitX, ty],
      [tx, ty],
    ]);
  } else {
    const gap = (tx - sx) * sign;
    if (gap > 0) {
      const bend = gap * 0.5;
      path = `M ${sx} ${sy} C ${sx + sign * bend} ${sy}, ${tx - sign * bend} ${ty}, ${tx} ${ty}`;
    } else {
      // Vertically aligned or overlapping regions: keep the turn outside both ends.
      const lane = sign > 0 ? Math.max(sx, tx) + 32 : Math.min(sx, tx) - 32;
      path = rounded([
        [sx, sy],
        [lane, sy],
        [lane, ty - 24],
        [tx - sign * 24, ty - 24],
        [tx - sign * 24, ty],
        [tx, ty],
      ]);
    }
  }
  return { path, sx, sy, tx, ty, labelX: (sx + tx) / 2, labelY: (sy + ty) / 2 };
}

// Include every routing excursion when fitting the scene, not just card rectangles.
export function dependencyBounds(boxes, edges) {
  const shown = edges.filter((e) => !e.hidden);
  const xs = shown
    .flatMap((e) => [
      e.data.laneX,
      e.data.sourceExitX,
      e.data.targetExitX,
      ...(e.data.waypoints || []).map((p) => p[0]),
    ])
    .filter(Number.isFinite);
  const ys = shown
    .flatMap((e) => [
      e.data.routeY,
      e.data.outerTop,
      e.data.outerBottom,
      ...(e.data.waypoints || []).map((p) => p[1]),
    ])
    .filter(Number.isFinite);
  const x = Math.min(...boxes.map((b) => b.x), ...xs) - 35;
  const y = Math.min(...boxes.map((b) => b.y), ...ys) - 25;
  return {
    x,
    y,
    width: Math.max(...boxes.map((b) => b.right), ...xs) - x + 35,
    height: Math.max(...boxes.map((b) => b.bottom), ...ys) - y + 25,
  };
}
