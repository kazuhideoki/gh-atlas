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

function firstAfter(intervals, value, coordinate) {
  let start = 0,
    end = intervals.length;
  while (start < end) {
    const middle = (start + end) >>> 1;
    if (intervals[middle][coordinate] <= value) start = middle + 1;
    else end = middle;
  }
  return start;
}

// Every step on a grid line checks the same union of obstacle intervals.
function obstacleIndex(blocks, vertical) {
  const lines = new Map();
  return (fixed, low, high) => {
    let intervals = lines.get(fixed);
    if (!intervals) {
      const candidates = [];
      for (const { x, y, width, height } of blocks) {
        if (vertical && x < fixed && fixed < x + width)
          candidates.push([y, y + height]);
        if (!vertical && y < fixed && fixed < y + height)
          candidates.push([x, x + width]);
      }
      candidates.sort((a, b) => a[0] - b[0]);
      intervals = [];
      for (const interval of candidates) {
        const last = intervals.at(-1);
        if (last && interval[0] <= last[1])
          last[1] = Math.max(last[1], interval[1]);
        else intervals.push(interval);
      }
      lines.set(fixed, intervals);
    }
    const interval = intervals[firstAfter(intervals, low, 1)];
    return interval !== undefined && interval[0] < high;
  };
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
  const [horizontalOverlap, verticalOverlap] = overlapIndex(reserved);
  const horizontalBlocked = obstacleIndex(blocks, false);
  const verticalBlocked = obstacleIndex(blocks, true);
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
  const heap = [];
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
      y = Math.floor(id / xs.length);
    function visit(next, fixed, low, high, blocked, overlap) {
      const base = cost + (high - low);
      if (base >= distance[next] || blocked(fixed, low, high)) return;
      const nextCost = base + overlap(fixed, low, high) * 10000;
      if (nextCost >= distance[next]) return;
      distance[next] = nextCost;
      previous[next] = id;
      origin[next] = origin[id];
      push({ id: next, cost: nextCost });
    }
    if (x > 0)
      visit(
        id - 1,
        ys[y],
        xs[x - 1],
        xs[x],
        horizontalBlocked,
        horizontalOverlap,
      );
    if (x + 1 < xs.length)
      visit(
        id + 1,
        ys[y],
        xs[x],
        xs[x + 1],
        horizontalBlocked,
        horizontalOverlap,
      );
    if (y > 0)
      visit(
        id - xs.length,
        xs[x],
        ys[y - 1],
        ys[y],
        verticalBlocked,
        verticalOverlap,
      );
    if (y + 1 < ys.length)
      visit(
        id + xs.length,
        xs[x],
        ys[y],
        ys[y + 1],
        verticalBlocked,
        verticalOverlap,
      );
  }
  return null;
}

function overlapIndex(reserved) {
  const byAxis = [[], []];
  for (const points of reserved) {
    for (let i = 1; i < points.length; i++) {
      const a = points[i - 1],
        b = points[i],
        axis = a[0] === b[0] ? 1 : 0;
      byAxis[axis].push([
        a[1 - axis],
        Math.min(a[axis], b[axis]),
        Math.max(a[axis], b[axis]),
      ]);
    }
  }
  return byAxis.map((segments) => {
    if (!segments.length) return () => 0;
    segments.sort((a, b) => a[0] - b[0]);
    return (fixed, low, high) => {
      let total = 0;
      for (
        let i = firstAfter(segments, fixed - 8, 0);
        i < segments.length && segments[i][0] < fixed + 8;
        i++
      ) {
        const [, start, end] = segments[i];
        total += Math.max(0, Math.min(high, end) - Math.max(low, start));
      }
      return total;
    };
  });
}

export function parallelOverlapCost(reserved) {
  const byAxis = overlapIndex(reserved);
  return (a, b) => {
    const axis = a[0] === b[0] ? 1 : 0;
    return byAxis[axis](
      a[1 - axis],
      Math.min(a[axis], b[axis]),
      Math.max(a[axis], b[axis]),
    );
  };
}
