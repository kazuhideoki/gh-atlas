import test from "node:test";
import assert from "node:assert/strict";
import { DatabaseSync } from "node:sqlite";
import { readFileSync } from "node:fs";
import { LayoutStore, layoutApi } from "../lib/layout.mjs";
import { createLayoutSync } from "../lib/layout-sync.mjs";
function dbStore() {
  const db = new DatabaseSync(":memory:");
  db.exec(
    readFileSync(
      new URL("../drizzle/0001_task_map_layout.sql", import.meta.url),
      "utf8",
    ),
  );
  const adapter = {
    prepare: (sql) => ({
      bind: (...args) => ({
        first: async () => db.prepare(sql).get(...args),
        run: async () => db.prepare(sql).run(...args),
      }),
    }),
  };
  return { db, store: new LayoutStore(adapter, "test/repo") };
}
const a = { a: { x: 1, y: 2 } },
  b = { b: { x: 3, y: 4 } };
const req = (method = "GET", positions, headers = {}) =>
  new Request("https://map.test/api/layout", {
    method,
    headers: { "X-Task-Map": "layout", ...headers },
    ...(method !== "GET" ? { body: JSON.stringify({ positions }) } : {}),
  });
/** 初回登録は一度だけ、以後は文書全体を後勝ちで保存する。 */
test("SQLite initialization is create-only and later writes replace the complete layout", async () => {
  const { db, store } = dbStore();
  assert.equal(await store.read(), null);
  await store.write(a, true);
  await store.write(b, true);
  assert.deepEqual(await store.read(), a);
  await store.write(b);
  assert.deepEqual(await store.read(), b);
  await store.write({});
  assert.deepEqual(await store.read(), {});
  db.close();
});
/** 不正な座標・外部origin・巨大本文は保存せず、取得は保存を起こさない。 */
test("API protects writes and validates bounded coordinate documents", async () => {
  const { db, store } = dbStore();
  assert.deepEqual(await (await layoutApi(req(), store)).json(), {
    positions: null,
  });
  assert.equal(
    (await layoutApi(req("PUT", a, { origin: "https://other.test" }), store))
      .status,
    403,
  );
  assert.equal(
    (await layoutApi(req("PUT", { a: { x: "1", y: 2 } }), store)).status,
    400,
  );
  assert.equal(
    (
      await layoutApi(
        req("PUT", { a: { x: 1, y: 2, extra: "x".repeat(530000) } }),
        store,
      )
    ).status,
    413,
  );
  assert.equal(await store.read(), null);
  assert.equal((await layoutApi(req("POST", a), store)).status, 200);
  assert.deepEqual(await (await layoutApi(req("PUT", b), store)).json(), {
    positions: b,
  });
  db.close();
});
const tick = () => new Promise((resolve) => setImmediate(resolve));
/** 読込中のドラッグと連続保存で、新しい操作を古い応答で戻さず、破棄した保存を成功通知しない。 */
test("sync serializes writes and ignores responses superseded by local edits", async () => {
  let finish,
    calls = [],
    applied = [],
    successes = [],
    draft = null;
  const sync = createLayoutSync({
    initial: () => a,
    readDraft: () => null,
    writeDraft: (v) => {
      draft = v;
    },
    apply: (v) => applied.push(v),
    status(message, result) {
      if (result?.success) successes.push(result);
    },
    request: (method, positions) => {
      calls.push({ method, positions });
      return new Promise((resolve) => {
        finish = resolve;
      });
    },
  });
  const loading = sync.refresh();
  sync.dragStart();
  sync.save(a);
  finish({ positions: b });
  await loading;
  assert.equal(calls[1].method, "PUT");
  assert.deepEqual(applied, []);
  sync.dragStart();
  sync.save(b);
  finish({ positions: a });
  await tick();
  assert.deepEqual(calls[2].positions, b);
  assert.deepEqual(draft, b);
  assert.equal(successes.length, 0);
  finish({ positions: b });
  await tick();
  assert.deepEqual(applied, [b]);
  assert.equal(draft, null);
  assert.deepEqual(successes, [{ success: true, saved: true }]);
  sync.stop();
});
/** 保存失敗時は未保存文書を保持し、次の同期で再送する。 */
test("offline pending layout survives retries without a stale read", async () => {
  let fail = true,
    draft = a,
    applied;
  const sync = createLayoutSync({
    initial: () => b,
    readDraft: () => draft,
    writeDraft: (v) => {
      draft = v;
    },
    apply: (v) => {
      applied = v;
    },
    status() {},
    request: async (method, positions) => {
      assert.equal(method, "PUT");
      if (fail) throw new Error();
      return { positions };
    },
  });
  await sync.refresh();
  assert.deepEqual(draft, a);
  fail = false;
  await sync.refresh();
  assert.equal(draft, null);
  assert.deepEqual(applied, a);
  sync.stop();
});
