import test from "node:test";
import assert from "node:assert/strict";
import { createApi } from "../worker/api.js";
import { githubRequest } from "../worker/github.js";
import {
  editDependency,
  applyDemoDependency,
  validateDependency,
} from "../lib/dependency-edit.mjs";

const repo = "example/project";
const id = (n) => `${repo}#${n}`;
const snapshot = () => ({
  version: 2,
  repo,
  issues: [1, 2, 3].map((n) => ({
    id: id(n),
    repo,
    number: n,
    state: "open",
    dependenciesKnown: true,
  })),
  dependencies: [{ source: id(2), target: id(1) }],
  problems: [],
});
const input = (action = "add") => ({ source: id(3), target: id(2), action });
const blockedIssue = (number, repository = repo) => ({
  number,
  id: number + 1000,
  state: "open",
  labels: [],
  html_url: `https://github.com/${repository}/issues/${number}`,
});

/** 自己依存・重複・循環・境界・未取得の前提は書き込まず、解除は一つの元ペアだけを対象とする。 */
test("dependency validation preserves direction and rejects unsafe edges", () => {
  const s = snapshot();
  for (const bad of [
    { source: id(1), target: id(1), action: "add" },
    { source: id(2), target: id(1), action: "add" },
    { source: id(1), target: id(2), action: "add" },
    { ...input(), target: "other/repo#1" },
  ])
    assert.throws(() => validateDependency(s, bad));
  s.issues[0].dependenciesKnown = false;
  assert.throws(() => validateDependency(s, input()), /未取得/);
  s.issues[0].dependenciesKnown = true;
  const next = applyDemoDependency(s, input());
  assert.deepEqual(next.dependencies, [
    ...s.dependencies,
    { source: id(3), target: id(2) },
  ]);
  assert.deepEqual(
    applyDemoDependency(next, input("remove")).dependencies,
    s.dependencies,
  );
});

/** 書き込みはIssue番号ではなく数値IDを使い、再取得で確認できた関係だけ反映する。 */
test("GitHub adapter adds and removes with numeric ID and confirms readback", async () => {
  let present = false;
  const writes = [];
  const raw = (n) => ({
    id: 1000 + n,
    number: n,
    state: "open",
    labels: [],
    html_url: `https://github.com/${repo}/issues/${n}`,
  });
  const request = githubRequest(
    "fake",
    "example/project",
    true,
    async (url, options) => {
      const path = new URL(url).pathname;
      if (options.method === "POST" || options.method === "DELETE") {
        writes.push({
          path,
          method: options.method,
          body: options.body && JSON.parse(options.body),
        });
        present = options.method === "POST";
        return present
          ? Response.json(raw(2))
          : new Response(null, { status: 204 });
      }
      if (path.endsWith("blocked_by"))
        return Response.json(present ? [raw(2)] : []);
      return Response.json(raw(Number(path.split("/").at(-1))));
    },
  );
  const added = await editDependency(snapshot(), input(), request);
  assert.deepEqual(added.dependencies.at(-1), { source: id(3), target: id(2) });
  assert.deepEqual(writes[0].body, { issue_id: 1002 });
  const removed = await editDependency(added, input("remove"), request);
  assert.deepEqual(removed.dependencies, snapshot().dependencies);
  assert.ok(writes[1].path.endsWith("/3/dependencies/blocked_by/1002"));
  await assert.rejects(
    request(
      `/repos/other/repo/issues/3/dependencies/blocked_by`,
      { issue_id: 1002 },
      "POST",
    ),
  );
  await assert.rejects(
    editDependency(snapshot(), input(), async (path, body, method) => {
      if (method) return null;
      if (path.includes("blocked_by")) return [];
      return raw(Number(path.split("/").at(-1)));
    }),
    /not confirmed/,
  );
});
test("hosted edits verify live prerequisite chains before writing", async () => {
  for (const scenario of [
    "562-to-489",
    "closed-chain",
    "cycle",
    "failure",
    "duplicate",
  ]) {
    let saved = {
      ...snapshot(),
      issues: [562, 489].map((number) => ({
        ...snapshot().issues[0],
        id: id(number),
        number,
        dependenciesKnown: false,
      })),
      dependencies: [],
    };
    const raw = (number) => ({
      id: number + 1000,
      number,
      state: number === 466 ? "closed" : "open",
      labels: [],
      html_url: `https://github.com/${repo}/issues/${number}`,
    });
    const source = scenario === "562-to-489" ? 489 : 562;
    const target = scenario === "562-to-489" ? 562 : 489;
    const calls = [],
      writes = [];
    let added = false;
    const request = async (path, body, method) => {
      calls.push(path);
      if (method) {
        writes.push({ path, body, method });
        added = true;
        return raw(target);
      }
      const number = Number(path.match(/issues\/(\d+)/)[1]);
      if (!path.includes("blocked_by")) return raw(number);
      if (number === source)
        return added || scenario === "duplicate" ? [raw(target)] : [];
      if (number === 489) return [raw(466)];
      if (number === 466) {
        if (scenario === "failure") throw new Error("network");
        return scenario === "cycle" ? [raw(source)] : [];
      }
      return [];
    };
    const api = createApi({
      repo: "example/project",
      changeDependency: (s, i) => editDependency(s, i, request),
      store: {
        read: async () => ({ snapshot: JSON.stringify(saved) }),
        acquireWrite: async () => ({}),
        publish: async (_, s) => {
          saved = s;
        },
        finish: async () => {},
      },
    });
    const response = await api(
      new Request("https://map.test/api/dependencies", {
        method: "POST",
        headers: { "X-Task-Map": "dependency" },
        body: JSON.stringify({
          action: "add",
          source: id(source),
          target: id(target),
        }),
      }),
    );
    const success = ["562-to-489", "closed-chain"].includes(scenario);
    assert.equal(response.status, success ? 200 : 409, scenario);
    assert.equal(writes.length, success ? 1 : 0, scenario);
    if (success)
      assert.ok(
        saved.dependencies.some(
          (p) => p.source === id(source) && p.target === id(target),
        ),
      );
    if (["closed-chain", "cycle", "failure"].includes(scenario))
      assert.ok(calls.some((p) => p.includes("/466/dependencies/")));
    if (scenario === "cycle")
      assert.match((await response.json()).error, /循環/);
    if (scenario === "failure")
      assert.match((await response.json()).error, /保存はしていません/);
  }
});

test(
  "live cycle detection stops before another page or batch, even with a pending sibling",
  { timeout: 2000 },
  async () => {
    const sibling = Promise.withResolvers();
    const fullPage = Array.from({ length: 100 }, (_, i) =>
      blockedIssue(i + 100),
    );
    const calls = [];
    const request = async (path, _body, method) => {
      calls.push({ path, method });
      const number = Number(path.match(/issues\/(\d+)/)[1]);
      if (number === 2)
        return Array.from({ length: 7 }, (_, i) =>
          blockedIssue(11 + i, "other/repo"),
        );
      if (number === 11)
        return [blockedIssue(3, "EXAMPLE/Project"), ...fullPage.slice(1)];
      if (number === 12) return sibling.promise;
      if (number === 13) return fullPage;
      return [];
    };
    try {
      await assert.rejects(
        editDependency(snapshot(), input(), request),
        /循環/,
      );
    } finally {
      sibling.resolve(fullPage);
    }
    await new Promise(setImmediate);
    assert.ok(
      calls.some(({ path }) => path.includes("/other/repo/issues/12/")),
    );
    assert.ok(
      calls.every(
        ({ path, method }) =>
          !method &&
          path.includes("blocked_by") &&
          path.endsWith("&page=1") &&
          !/issues\/(?:16|17)\//.test(path),
      ),
    );
  },
);

test("acyclic traversal keeps five reads in flight at most and visits shared prerequisites once", async () => {
  let active = 0;
  let peak = 0;
  let sharedReads = 0;
  let added = false;
  const request = async (path, _body, method) => {
    const number = Number(path.match(/issues\/(\d+)/)[1]);
    if (method) {
      added = true;
      return;
    }
    if (!path.includes("blocked_by")) return blockedIssue(number);
    active++;
    peak = Math.max(peak, active);
    await new Promise(setImmediate);
    active--;
    if (number === 3) return added ? [blockedIssue(2)] : [];
    if (number === 2)
      return Array.from({ length: 9 }, (_, i) => blockedIssue(11 + i));
    if (number === 50) {
      sharedReads++;
      return [];
    }
    return [blockedIssue(50)];
  };
  const result = await editDependency(snapshot(), input(), request);
  assert.equal(peak, 5);
  assert.equal(sharedReads, 1);
  assert.ok(
    result.dependencies.some((p) => p.source === id(3) && p.target === id(2)),
  );
});
