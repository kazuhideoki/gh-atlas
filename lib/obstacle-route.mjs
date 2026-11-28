const inside = ([x, y], b) =>
  x > b.x && x < b.x + b.width && y > b.y && y < b.y + b.height;

function crosses(a, z, b) {
  if (a[0] === z[0])
    return (
      a[0] > b.x &&
      a[0] < b.x + b.width &&
      Math.max(a[1], z[1]) > b.y &&
      Math.min(a[1], z[1]) < b.y + b.height
    );
  return (
    a[1] > b.y &&
    a[1] < b.y + b.height &&
    Math.max(a[0], z[0]) > b.x &&
    Math.min(a[0], z[0]) < b.x + b.width
  );
}

export function intersectsRoute(points, obstacles) {
  return points
    .slice(1)
    .some((point, i) => obstacles.some((b) => crosses(points[i], point, b)));
}

export function portPoint(b, side, offset) {
  if (side === "top" || side === "bottom")
    return [
      b.x + b.width / 2 + offset,
      b.y + (side === "bottom" ? b.height : 0),
    ];
  return [b.x + (side === "right" ? b.width : 0), b.anchorY + offset];
}

// Rare blocked layouts use the free corridors around rectangle boundaries.
// A multi-source shortest-path search chooses both endpoint sides together.
export function obstacleRoute(
  source,
  target,
  obstacles,
  offsets,
  reserved = [],
) {
  const inflate = (b) => ({
    x: b.x - 4,
    y: b.y - 4,
    width: b.width + 8,
    height: b.height + 8,
  });
  const padded = obstacles.map(inflate);
  const blocks = [...padded, inflate(source), inflate(target)];
  const candidates = (b, end) =>
    ["left", "right", "top", "bottom"]
      .map((side) => {
        const offset = offsets(end, side),
          point = portPoint(b, side, offset);
        const lead = [
          point[0] + (side === "left" ? -8 : side === "right" ? 8 : 0),
          point[1] + (side === "top" ? -8 : side === "bottom" ? 8 : 0),
        ];
        return { side, offset, point, lead };
      })
      .filter(
        (p) =>
          !blocks.some((b) => inside(p.lead, b)) &&
          !intersectsRoute([p.point, p.lead], padded),
      );
  const starts = candidates(source, "source"),
    goals = candidates(target, "target");
  if (!starts.length || !goals.length) return null;
  const overlap = parallelOverlapCost(reserved);
  const ports = [...starts, ...goals];
  const xs = [
    ...new Set([
      ...blocks.flatMap((b) => [b.x, b.x + b.width]),
      ...ports.map((p) => p.lead[0]),
      ...reserved.flat().flatMap((p) => [p[0] - 12, p[0] + 12]),
    ]),
  ].sort((a, b) => a - b);
  const ys = [
    ...new Set([
      ...blocks.flatMap((b) => [b.y, b.y + b.height]),
      ...ports.map((p) => p.lead[1]),
      ...reserved.flat().flatMap((p) => [p[1] - 12, p[1] + 12]),
    ]),
  ].sort((a, b) => a - b);
  const index = (point) =>
    ys.indexOf(point[1]) * xs.length + xs.indexOf(point[0]);
  const point = (id) => [xs[id % xs.length], ys[Math.floor(id / xs.length)]];
  const size = xs.length * ys.length;
  const distance = new Float64Array(size).fill(Infinity),
    previous = new Int32Array(size).fill(-1),
    origin = new Int32Array(size).fill(-1);
  const free = new Map(),
    heap = [];
  const push = (entry) => {
    let i = heap.length;
    heap.push(entry);
    while (i > 0) {
      const parent = (i - 1) >> 1;
      if (heap[parent].cost <= entry.cost) break;
      heap[i] = heap[parent];
      i = parent;
    }
    heap[i] = entry;
  };
  const pop = () => {
    const first = heap[0],
      last = heap.pop();
    if (heap.length) {
      let i = 0;
      while (i * 2 + 1 < heap.length) {
        let child = i * 2 + 1;
        if (child + 1 < heap.length && heap[child + 1].cost < heap[child].cost)
          child++;
        if (heap[child].cost >= last.cost) break;
        heap[i] = heap[child];
        i = child;
      }
      heap[i] = last;
    }
    return first;
  };
  starts.forEach((p, i) => {
    const id = index(p.lead);
    distance[id] = 0;
    origin[id] = i;
    push({ id, cost: 0 });
  });
  const goalAt = new Map(goals.map((p) => [index(p.lead), p]));
  while (heap.length) {
    const { id, cost } = pop();
    if (cost !== distance[id]) continue;
    if (goalAt.has(id)) {
      const start = starts[origin[id]],
        goal = goalAt.get(id),
        points = [];
      for (let cursor = id; cursor !== -1; cursor = previous[cursor])
        points.push(point(cursor));
      points.reverse();
      points.unshift(start.point);
      points.push(goal.point);
      const compact = [];
      for (const p of points) {
        while (compact.length > 1) {
          const a = compact.at(-2),
            b = compact.at(-1);
          if (
            (a[0] === b[0] && b[0] === p[0]) ||
            (a[1] === b[1] && b[1] === p[1])
          )
            compact.pop();
          else break;
        }
        compact.push(p);
      }
      return {
        sourceSide: start.side,
        targetSide: goal.side,
        sourceOffset: start.offset,
        targetOffset: goal.offset,
        waypoints: compact,
      };
    }
    const x = id % xs.length,
      y = Math.floor(id / xs.length),
      here = point(id);
    for (const next of [
      x > 0 ? id - 1 : -1,
      x + 1 < xs.length ? id + 1 : -1,
      y > 0 ? id - xs.length : -1,
      y + 1 < ys.length ? id + xs.length : -1,
    ]) {
      if (next < 0) continue;
      const there = point(next);
      if (!free.has(next))
        free.set(next, !blocks.some((b) => inside(there, b)));
      if (!free.get(next) || blocks.some((b) => crosses(here, there, b)))
        continue;
      const nextCost =
        cost +
        Math.abs(here[0] - there[0]) +
        Math.abs(here[1] - there[1]) +
        overlap(here, there) * 10000;
      if (nextCost >= distance[next]) continue;
      distance[next] = nextCost;
      previous[next] = id;
      origin[next] = origin[id];
      push({ id: next, cost: nextCost });
    }
  }
  return null;
}

export function parallelOverlapCost(reserved) {
  const segments = reserved.flatMap((points) =>
    points.slice(1).map((b, i) => [points[i], b]),
  );
  return (a, b) =>
    segments.reduce((total, [c, d]) => {
      const vertical = a[0] === b[0];
      if (vertical !== (c[0] === d[0])) return total;
      const fixed = vertical ? 0 : 1,
        axis = 1 - fixed;
      if (Math.abs(a[fixed] - c[fixed]) >= 8) return total;
      return (
        total +
        Math.max(
          0,
          Math.min(Math.max(a[axis], b[axis]), Math.max(c[axis], d[axis])) -
            Math.max(Math.min(a[axis], b[axis]), Math.min(c[axis], d[axis])),
        )
      );
    }, 0);
}
