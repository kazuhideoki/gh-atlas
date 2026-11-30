import assert from "node:assert/strict";
import test from "node:test";
import { readFileSync, mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { DatabaseSync } from "node:sqlite";
import {
  createApi,
  SnapshotStore,
  REFRESH_MIN_INTERVAL_MS,
} from "../worker/api.js";
import { githubRequest, GitHubError } from "../worker/github.js";
import { renameIssue } from "../lib/issue-title.mjs";
import { setIssueStarted } from "../lib/issue-started.mjs";

const req = (path = "snapshot", options = {}) =>
  new Request(`https://map.test/api/${path}`, options);
const update = (headers = {}) =>
  req("refresh", {
    method: "POST",
    headers: { "x-task-map": "refresh", ...headers },
  });
test("GitHub deadline errors are classified during fetch and body reads", async () => {
  for (const fetcher of [
    async () => {
      throw new DOMException("private", "TimeoutError");
    },
    async () => ({
      ok: true,
      status: 200,
      headers: new Headers(),
      json: async () => {
        throw new DOMException("private", "TimeoutError");
      },
    }),
  ]) {
    await assert.rejects(
      githubRequest("fake", "example/project", true, fetcher)("/repos/a/b"),
      {
        code: "timeout",
      },
    );
  }
});

test("started label removal accepts a raced 404 only after readback confirms removal", async () => {
  const repo = "example/project";
  const label = { name: "atlas:started" };
  for (const [deleteStatus, verified, error] of [
    [404, { state: "open", labels: [] }, null],
    [404, { state: "open", labels: [label] }, /Could not verify/],
    [404, { state: "closed", labels: [] }, /Could not verify/],
    [403, null, { status: 403 }],
  ]) {
    const calls = [];
    const request = githubRequest("fake", repo, true, async (_url, init) => {
      calls.push(init.method);
      if (init.method === "DELETE")
        return new Response(null, { status: deleteStatus });
      return Response.json(
        calls.length === 1 ? { state: "open", labels: [label] } : verified,
      );
    });
    const result = setIssueStarted(request, repo, 1, false);
    if (error) await assert.rejects(result, error);
    else assert.deepEqual(await result, verified);
    assert.deepEqual(
      calls,
      deleteStatus === 404 ? ["GET", "DELETE", "GET"] : ["GET", "DELETE"],
    );
  }
});
function memoryStore(snapshot = null) {
  let row = {
    snapshot: snapshot && JSON.stringify(snapshot),
    lease_until: 0,
    last_attempt: 0,
    error: "",
  };
  return {
    read: async () => ({ ...row }),
    acquire: async (now, lease, cooldown = REFRESH_MIN_INTERVAL_MS) => {
      if (row.lease_until > now || row.last_attempt > now - cooldown)
        return null;
      row = {
        ...row,
        lease,
        lease_until: now + 90000,
        last_attempt: now,
        error: "",
      };
      return { repo: "test" };
    },
    acquireWrite: async (now, lease) => {
      const refreshing =
        row.lease_until > now && row.lease?.startsWith("refresh:");
      if (row.lease_until > now && !refreshing) return null;
      if (refreshing) row.last_attempt = 0;
      row.lease = lease;
      row.lease_until = now + 90000;
      return { repo: "test" };
    },
    publish: async (lease, next) => {
      if (row.lease === lease) row.snapshot = JSON.stringify(next);
    },
    finish: async (lease, next, error) => {
      if (row.lease !== lease) return;
      row = {
        ...row,
        snapshot: next ? JSON.stringify(next) : row.snapshot,
        lease: "",
        lease_until: 0,
        error: error ?? row.error,
      };
    },
  };
}
/** タイトル変更はGitHubで確認して対象だけを更新し、競合や再送時は上書きしない。 */
test("hosted issue rename preserves issue metadata and checks the current GitHub title", async () => {
  const repo = "example/project";
  const issue = {
    id: `${repo}#445`,
    repo,
    number: 445,
    title: "旧タイトル",
    state: "closed",
    status: "completed",
    dependenciesKnown: true,
  };
  let githubTitle = issue.title;
  let writes = 0;
  const request = githubRequest(
    "fake",
    "example/project",
    true,
    async (url, init) => {
      assert.equal(url, `https://api.github.com/repos/${repo}/issues/445`);
      if (init.method === "PATCH") {
        writes += 1;
        const body = JSON.parse(init.body);
        assert.deepEqual(body, { title: "新タイトル" });
        githubTitle = body.title;
      }
      return Response.json({ number: 445, title: githubTitle });
    },
  );
  const api = createApi({
    repo: "example/project",
    now: () => 100000,
    store: memoryStore({ version: 3, issues: [issue] }),
    changeTitle: (number, input) => renameIssue(request, repo, number, input),
  });
  const rename = (title, headers = {}) =>
    api(
      req("issues/445/title", {
        method: "POST",
        headers: { "x-task-map": "title", ...headers },
        body: JSON.stringify({ title, expectedTitle: issue.title }),
      }),
    );
  assert.equal(
    (await rename("新タイトル", { origin: "https://other.test" })).status,
    403,
  );
  assert.equal((await rename("")).status, 400);
  assert.equal((await rename("新タイトル")).status, 200);
  assert.equal((await rename("新タイトル")).status, 200);
  assert.equal((await rename("競合するタイトル")).status, 409);
  assert.equal(writes, 1);
  const { snapshot } = await (await api(req())).json();
  assert.deepEqual(snapshot.issues, [{ ...issue, title: "新タイトル" }]);
});

/** キャッシュ保存とリース解放に失敗しても、GitHubで確定したタイトルと警告を返す。 */
test("hosted issue rename reports a confirmed update when cache storage fails", async () => {
  const issue = {
    id: "example/project#445",
    repo: "example/project",
    number: 445,
    title: "旧タイトル",
  };
  const store = memoryStore({ version: 3, issues: [issue] });
  store.publish = store.finish = async () => {
    throw new Error("storage unavailable");
  };
  const api = createApi({
    repo: "example/project",
    store,
    changeTitle: async (_number, { title }) => title,
  });
  const response = await api(
    req("issues/445/title", {
      method: "POST",
      headers: { "x-task-map": "title" },
      body: JSON.stringify({ title: "新タイトル", expectedTitle: issue.title }),
    }),
  );
  assert.equal(response.status, 200);
  const { snapshot, warning } = await response.json();
  assert.equal(snapshot.issues[0].title, "新タイトル");
  assert.ok(warning);
});

/** 初回はGitHubを取得せず、認証なしのSitesで書き戻しを提供しない。 */
test("snapshot reads never fetch GitHub; first load and hosted restrictions are explicit", async () => {
  let calls = 0;
  const api = createApi({
    repo: "example/project",
    store: memoryStore(),
    refresh: async () => {
      calls++;
    },
  });
  const data = await (await api(req())).json();
  assert.equal(data.snapshot, null);
  assert.equal(data.canClose, false);
  assert.equal(data.hosted, true);

  assert.equal(calls, 0);
  assert.equal(
    (await api(req("issues/445/close", { method: "POST" }))).status,
    403,
  );
});
/** 同時更新を抑制し、失敗時は前回値を保持し、部分取得は保存する。 */
test("refresh serializes requests, preserves successful cache on failure and enforces cooldown", async () => {
  let clock = 100000,
    finish;
  let calls = 0;
  const waits = [],
    ctx = { waitUntil: (p) => waits.push(p) };
  const old = { fetchedAt: "old", problems: [] };
  const store = memoryStore(old);
  const api = createApi({
    repo: "example/project",
    store,
    now: () => clock,
    refresh: () => {
      calls++;
      return new Promise((resolve, reject) => {
        finish = reject;
      });
    },
  });
  assert.equal((await api(update(), ctx)).status, 202);
  assert.equal((await api(update(), ctx)).status, 409);
  assert.equal((await (await api(req())).json()).working, true);
  finish(new GitHubError("authentication"));
  await Promise.all(waits);
  let data = await (await api(req())).json();
  assert.deepEqual(data.snapshot, old);
  assert.equal(data.errorCode, "authentication");
  assert.equal(data.working, false);
  assert.equal(data.refreshAvailableAt, 105000);
  assert.equal(data.resumeRefreshAfterMs, 5000);
  assert.equal(data.autoRefreshAfterMs, 30000);
  clock += 4999;
  assert.equal((await api(update(), ctx)).status, 409);
  clock += 20001;
  const nearRefresh = await (await api(req())).json();
  assert.equal(nearRefresh.pollAfterMs, 5000);
  assert.equal(
    (
      await api(
        req("refresh?automatic=1", {
          method: "POST",
          headers: { "x-task-map": "refresh" },
        }),
        ctx,
      )
    ).status,
    409,
  );
  assert.equal(calls, 1);
  clock += 5000;
  const partial = {
    fetchedAt: "new",
    problems: [{ relation: "dependencies" }],
  };
  const nextApi = createApi({
    repo: "example/project",
    store,
    now: () => clock,
    refresh: async () => partial,
  });
  assert.equal((await nextApi(update(), ctx)).status, 202);
  await Promise.all(waits);
  data = await (await nextApi(req())).json();
  assert.deepEqual(data.snapshot, partial);
  assert.equal(data.error, "");
});

/** 定期更新は30秒、復帰・手動更新は5秒で許可し、復帰では差分・手動では全件照合する。 */
test("hosted timers wait thirty seconds while focus and manual refresh reuse only the last five seconds", async () => {
  let clock = 100000;
  const pending = [];
  const modes = [];
  const api = createApi({
    repo: "example/project",
    store: memoryStore(),
    now: () => clock,
    refresh: async ({ full }) => {
      modes.push(full);
      return { fetchedAt: String(clock), problems: [] };
    },
  });
  const ctx = { waitUntil: (promise) => pending.push(promise) };
  const refresh = async (query, status) => {
    const response = await api(
      req(`refresh${query}`, {
        method: "POST",
        headers: { "x-task-map": "refresh" },
      }),
      ctx,
    );
    assert.equal(response.status, status);
    await Promise.all(pending);
  };
  await refresh("?automatic=1", 202);
  clock += 4999;
  await refresh("?automatic=1&resume=1", 409);
  await refresh("", 409);
  clock += 1;
  await refresh("?automatic=1", 409);
  await refresh("?automatic=1&resume=1", 202);
  clock += 5000;
  await refresh("", 202);
  clock += 29999;
  await refresh("?automatic=1", 409);
  clock += 1;
  await refresh("?automatic=1", 202);
  assert.deepEqual(modes, [false, false, true, false]);
});
/** 別originと不正なメソッドでは更新を開始しない。 */
test("cross-origin updates and wrong methods cannot trigger collection", async () => {
  const api = createApi({
    repo: "example/project",
    store: memoryStore(),
    refresh: () => assert.fail(),
  });
  for (const request of [
    update({ origin: "https://evil.test" }),
    update({ "sec-fetch-site": "cross-site" }),
    req("refresh", { method: "POST" }),
  ])
    assert.equal((await api(request)).status, 403);
  assert.equal((await api(req("refresh"))).status, 405);
});
/** 期限切れリースでも前回のスナップショットを保持する。 */
test("expired leases recover with a timeout without losing the last snapshot", async () => {
  let clock = 100000;
  const store = memoryStore({ fetchedAt: "old" });
  await store.acquire(clock, "abandoned");
  clock += 90001;
  const api = createApi({ repo: "example/project", store, now: () => clock });
  const data = await (await api(req())).json();
  assert.equal(data.errorCode, "timeout");
  assert.equal(data.working, false);
  assert.equal(data.snapshot.fetchedAt, "old");
});
/** 秘密値や上流の応答を漏らさず、認証・制限・通信失敗を分類する。 */
test("GitHub adapter keeps credentials server-side and classifies failures without response text", async () => {
  assert.throws(() => githubRequest(""), { code: "configuration" });
  for (const [status, headers, code] of [
    [401, {}, "authentication"],
    [403, { "x-ratelimit-remaining": "0" }, "rate-limit"],
    [429, {}, "rate-limit"],
    [500, {}, "upstream"],
    [302, { location: "https://other.test" }, "upstream"],
  ]) {
    const request = githubRequest(
      "fake-secret",
      "example/project",
      true,
      async (url, init) => {
        assert.equal(init.headers.Authorization, "Bearer fake-secret");
        assert.equal(new URL(url).origin, "https://api.github.com");
        assert.equal(init.redirect, "manual");
        return new Response("private upstream body", { status, headers });
      },
    );
    await assert.rejects(
      request("/graphql", { query: "query {}" }),
      (e) => e.code === code && !e.message.includes("private"),
    );
  }
  const request = githubRequest(
    "fake-secret",
    "example/project",
    true,
    async () => {
      throw Error("private network error");
    },
  );
  await assert.rejects(request("/repos/a/b"), { code: "network" });
  await assert.rejects(request("https://evil.test"), { code: "request" });
  await assert.rejects(request("/repos/a/b", { title: "write" }, "PATCH"), {
    code: "request",
  });
});
/** 競合するリースと古い完了通知が新しい保存結果を上書きしない。 */
test("SnapshotStore rejects competing leases and stale worker completion", async () => {
  const directory = mkdtempSync(join(tmpdir(), "snapshot-store-"));
  const path = join(directory, "cache.sqlite");
  let db = new DatabaseSync(path);
  try {
    db.exec(
      readFileSync(
        new URL("../drizzle/0000_task_map_cache.sql", import.meta.url),
        "utf8",
      ),
    );
    // D1のbind/first/run境界だけを適合し、本番storeのSQLと引数をSQLiteへ渡す。
    const store = new SnapshotStore(
      {
        prepare(sql) {
          return {
            bind(...args) {
              const statement = db.prepare(sql);
              return {
                first: async () => statement.get(...args) ?? null,
                run: async () => statement.run(...args),
              };
            },
          };
        },
      },
      "example/project",
    );
    assert.ok(await store.acquire(100000, "refresh:first"));
    assert.equal(await store.acquire(100000, "second"), null);
    assert.ok(await store.acquireWrite(100001, "write:second"));
    assert.equal(await store.acquireWrite(100002, "write:third"), null);
    assert.equal(await store.acquire(100002, "refresh:third"), null);
    await store.publish("write:second", { value: "partial" });
    await store.publish("refresh:first", { value: "stale" });
    assert.deepEqual(JSON.parse((await store.read()).snapshot), {
      value: "partial",
    });
    await store.finish("write:second", { value: "new" }, null);
    await store.finish("refresh:first", { value: "stale" }, "stale error");
    assert.ok(await store.acquire(100003, "refresh:third"));
    await store.finish("refresh:third", null, "");
    db.close();
    db = new DatabaseSync(path);
    const saved = await store.read();
    assert.deepEqual(JSON.parse(saved.snapshot), { value: "new" });
    assert.equal(saved.error, "");
    assert.equal(saved.lease, "");
    assert.equal(saved.lease_until, 0);
  } finally {
    db.close();
    rmSync(directory, { recursive: true, force: true });
  }
});
for (const hasCache of [true, false]) {
  test(`hosted refresh preserves the displayed snapshot (${hasCache ? "cached" : "first fetch"})`, async () => {
    const previous = hasCache
      ? { repo: "example/project", fetchedAt: "old" }
      : null;
    const partial = { listUpdatedAt: "new", relationsPending: true };
    const store = memoryStore(previous);
    const listReady = Promise.withResolvers();
    const resume = Promise.withResolvers();
    const pending = [];
    const ctx = { waitUntil: (p) => pending.push(p) };
    const api = createApi({
      repo: "example/project",
      store,
      now: () => 100000,
      refresh: async (options) => {
        await options.onPartial?.(partial);
        listReady.resolve(options);
        await resume.promise;
        throw new GitHubError("timeout");
      },
    });
    const request = () =>
      req("refresh?automatic=1", {
        method: "POST",
        headers: { "x-task-map": "refresh" },
      });
    assert.equal((await api(request(), ctx)).status, 202);
    const options = await listReady.promise;
    assert.equal(options.full, false);
    assert.deepEqual(options.previous, previous);
    assert.equal((await api(request(), ctx)).status, 409);
    const state = await (await api(req())).json();
    assert.deepEqual(state.snapshot, previous ?? partial);
    assert.equal(state.working, true);
    assert.ok(state.autoRefreshAfterMs > 0);
    resume.resolve();
    await Promise.all(pending);
    const failed = await (await api(req())).json();
    assert.deepEqual(failed.snapshot, previous ?? partial);
    assert.equal(failed.errorCode, "timeout");
  });
}

/** SitesのCloseは同一オリジン・対象Issue・GitHubの完了応答を確認して保存する。 */
test("hosted close validates requests and publishes confirmed completion", async () => {
  const issue = {
    id: "example/project#445",
    repo: "example/project",
    number: 445,
    state: "open",
    status: "started",
  };
  const store = memoryStore({ version: 2, issues: [issue] });
  let calls = 0;
  const api = createApi({
    repo: "example/project",
    store,
    now: () => 100000,
    closeIssue: async (number, comment) => {
      assert.equal(number, 445);
      assert.equal(comment, "完了しました");
      calls++;
      return { state: "closed", state_reason: "completed" };
    },
  });
  const close = (headers = {}) =>
    req("issues/445/close", {
      method: "POST",
      headers: { "x-task-map": "close", ...headers },
      body: JSON.stringify({ comment: "完了しました" }),
    });
  assert.equal((await (await api(req())).json()).canClose, true);
  assert.equal((await api(close({ origin: "https://evil.test" }))).status, 403);
  assert.equal(calls, 0);
  const response = await api(close());
  assert.equal(response.status, 200);
  assert.equal((await response.json()).snapshot.issues[0].status, "completed");
  assert.equal(
    JSON.parse((await store.read()).snapshot).issues[0].state,
    "closed",
  );
  assert.equal((await api(close())).status, 409);
  assert.equal(calls, 1);
});

/** GitHubの失敗時には完了表示を捏造せず、同時書き込みを防ぐ。 */
test("hosted close preserves cache on failure and excludes concurrent writes", async () => {
  const original = {
    version: 2,
    issues: [{ id: "x", repo: "example/project", number: 445, state: "open" }],
  };
  const store = memoryStore(original);
  let calls = 0;
  const api = createApi({
    repo: "example/project",
    store,
    now: () => 100000,
    closeIssue: async () => {
      calls++;
      throw Error("denied");
    },
  });
  const close = () =>
    req("issues/445/close", {
      method: "POST",
      headers: { "x-task-map": "close" },
    });
  await store.acquireWrite(100000, "write:other");
  assert.equal((await api(close())).status, 409);
  assert.equal(calls, 0);
  await store.finish("write:other", null, null);
  assert.equal((await api(close())).status, 502);
  assert.deepEqual(JSON.parse((await store.read()).snapshot), original);
  assert.equal((await api(close())).status, 502);
  assert.equal(calls, 2);
});

test("hosted issue close supersedes a pending refresh without publishing stale results", async () => {
  const issue = {
    id: "x",
    repo: "example/project",
    number: 445,
    state: "open",
  };
  const original = { version: 3, issues: [issue] };
  const store = memoryStore(original);
  const refreshStarted = Promise.withResolvers();
  const releaseRefresh = Promise.withResolvers();
  const closeStarted = Promise.withResolvers();
  const releaseClose = Promise.withResolvers();
  let pendingRefresh;
  const api = createApi({
    repo: "example/project",
    store,
    now: () => 100000,
    refresh: async ({ onPartial }) => {
      refreshStarted.resolve();
      await releaseRefresh.promise;
      await onPartial?.({ ...original, relationsPending: true });
      return original;
    },
    closeIssue: async () => {
      closeStarted.resolve();
      await releaseClose.promise;
      return { state: "closed", state_reason: "completed" };
    },
  });
  const context = { waitUntil: (promise) => (pendingRefresh = promise) };
  const close = () =>
    req("issues/445/close", {
      method: "POST",
      headers: { "x-task-map": "close" },
    });
  const state = async () => (await api(req())).json();
  try {
    assert.equal((await api(update(), context)).status, 202);
    await refreshStarted.promise;
    assert.equal((await state()).working, true);
    const pendingClose = api(close());
    await closeStarted.promise;
    const busy = await state();
    assert.equal(busy.working, false);
    assert.equal(busy.closing, true);
    assert.equal((await api(close())).status, 409);
    assert.equal((await api(update(), context)).status, 409);
    releaseClose.resolve();
    assert.equal((await pendingClose).status, 200);
    releaseRefresh.resolve();
    await pendingRefresh;
    const result = await state();
    assert.equal(result.snapshot.issues[0].state, "closed");
    assert.equal(result.snapshot.relationsPending, undefined);
    assert.equal(result.autoRefreshAfterMs, 0);
  } finally {
    releaseClose.resolve();
    releaseRefresh.resolve();
  }
});

/** 書き込み先・操作は固定リポジトリの完了Closeだけに限定する。 */
test("GitHub write adapter only permits completing fixed-repository issues", async () => {
  const calls = [];
  const request = githubRequest(
    "fake",
    "example/project",
    true,
    async (url, options) => {
      calls.push({ url, options });
      return Response.json({ state: "closed", state_reason: "completed" });
    },
  );
  await request(
    "/repos/example/project/issues/445",
    { state: "closed", state_reason: "completed" },
    "PATCH",
  );
  assert.equal(calls[0].options.method, "PATCH");
  await request(
    "/repos/example/project/issues/445/comments",
    { body: "完了" },
    "POST",
  );
  assert.equal(calls[1].options.method, "POST");
  for (const [path, body] of [
    [
      "/repos/other/repo/issues/445",
      { state: "closed", state_reason: "completed" },
    ],
    ["/repos/example/project/issues/445", { state: "open" }],
    [
      "/repos/example/project/issues/445",
      { state: "closed", state_reason: "completed", title: "changed" },
    ],
  ])
    await assert.rejects(request(path, body, "PATCH"), { code: "request" });
  assert.equal(calls.length, 2);
});

test("confirmed issue and dependency writes survive snapshot and lease storage failures", async () => {
  const repo = "example/project";
  const issue = { id: "one", number: 1, repo, state: "open", title: "old" };
  const snapshot = {
    repo,
    issues: [issue, { ...issue, id: "two", number: 2 }],
    dependencies: [],
  };
  const dependency = { source: "one", target: "two" };
  for (const { action, path, input, handler, confirmed, verify } of [
    {
      action: "title",
      path: "issues/1/title",
      input: { expectedTitle: "old", title: "new" },
      handler: "changeTitle",
      confirmed: "new",
      verify: (next) => assert.equal(next.issues[0].title, "new"),
    },
    {
      action: "started",
      path: "issues/1/started",
      input: { started: true },
      handler: "changeStarted",
      confirmed: {
        number: 1,
        state: "open",
        status: { name: "In review", category: "started" },
        labels: [{ name: "atlas:started" }],
      },
      verify: ({ issues: [saved] }) => {
        assert.equal(saved.status, "started");
        assert.equal(saved.githubStatusKnown, true);
        assert.deepEqual(saved.githubStatus, {
          name: "In review",
          category: "started",
        });
      },
    },
    {
      action: "close",
      path: "issues/1/close",
      input: { comment: "" },
      handler: "closeIssue",
      confirmed: {
        state: "closed",
        state_reason: "completed",
        status: { name: "Duplicate", category: "duplicate" },
      },
      verify: ({ issues: [saved] }) => {
        assert.equal(saved.status, "unknown");
        assert.equal(saved.githubStatus.name, "Duplicate");
      },
    },
    {
      action: "dependency",
      path: "dependencies",
      input: { ...dependency, action: "add" },
      handler: "changeDependency",
      confirmed: { ...snapshot, dependencies: [dependency] },
      verify: (next) => assert.deepEqual(next.dependencies, [dependency]),
    },
  ]) {
    for (const failed of ["publish", "finish"]) {
      const store = memoryStore(snapshot);
      const calls = [];
      for (const operation of ["acquireWrite", "publish", "finish"]) {
        const original = store[operation];
        store[operation] = async (...args) => {
          calls.push(operation);
          if (operation === failed) throw Error("D1 unavailable");
          return original(...args);
        };
      }
      const api = createApi({
        repo,
        store,
        [handler]: async () => {
          calls.push("github");
          return confirmed;
        },
      });
      const response = await api(
        req(path, {
          method: "POST",
          headers: { "x-task-map": action },
          body: JSON.stringify(input),
        }),
      );
      assert.equal(response.status, 200, `${action}: ${failed}`);
      const result = await response.json();
      verify(result.snapshot);
      assert.match(
        result.warning,
        failed === "publish" ? /保存に失敗/ : /終了を確認できません/,
      );
      assert.deepEqual(calls, ["acquireWrite", "github", "publish", "finish"]);
      if (failed === "finish")
        verify(JSON.parse((await store.read()).snapshot));
    }
  }
});

test("issue writes limit streamed bytes before acquiring a lease", async () => {
  const repo = "example/project";
  let cancelled = false;
  const body = new ReadableStream({
    pull(controller) {
      controller.enqueue(new TextEncoder().encode("海".repeat(1000)));
    },
    cancel() {
      cancelled = true;
    },
  });
  const acquireWrite = () => assert.fail("Lease acquired for an invalid body");
  const api = createApi({
    repo,
    store: { acquireWrite },
    changeStarted: () => {},
  });
  const response = await api(
    req("issues/1/started", {
      method: "POST",
      headers: { "x-task-map": "started" },
      body,
      duplex: "half",
    }),
  );
  assert.equal(response.status, 413);
  assert.equal(cancelled, true);
});

test("refresh releases its lease when the upstream throws null", async () => {
  const store = memoryStore();
  const waits = [];
  const api = createApi({
    repo: "example/project",
    store,
    refresh: async () => {
      throw null;
    },
  });
  assert.equal(
    (await api(update(), { waitUntil: (promise) => waits.push(promise) }))
      .status,
    202,
  );
  await Promise.all(waits);
  const row = await store.read();
  assert.equal(row.lease, "");
  assert.equal(row.error, "upstream");
});

test("failed GitHub writes retain their error when lease release fails", async () => {
  const repo = "example/project";
  const store = memoryStore({
    issues: [{ id: "one", number: 1, repo, state: "open" }],
  });
  store.finish = async () => {
    throw Error("D1 unavailable");
  };
  const api = createApi({
    repo,
    store,
    closeIssue: async () => {
      throw Error("close-after-comment");
    },
  });
  const response = await api(
    req("issues/1/close", {
      method: "POST",
      headers: { "x-task-map": "close" },
    }),
  );
  assert.equal(response.status, 502);
  assert.match((await response.json()).error, /コメントは投稿されました/);
});
