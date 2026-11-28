import test from "node:test";
import assert from "node:assert/strict";
import { setImmediate } from "node:timers/promises";
import { createSnapshotPoller } from "../lib/snapshot-poll.mjs";

/** 画面復帰と通常確認が重なっても直列化し、復帰による再取得要求を後続の一度だけへ引き継ぐ。 */
test("focus and refresh requests serialize responses and replace the idle timer", async () => {
  const pending = [];
  const applied = [];
  const resumes = [];
  const timers = new Map();
  let id = 0;
  const poller = createSnapshotPoller(
    async ({ resume }) => {
      resumes.push(resume);
      const value = await new Promise((resolve) => pending.push(resolve));
      applied.push(value);
      return 30000;
    },
    {
      schedule: (callback, delay) => {
        timers.set(++id, { callback, delay });
        return id;
      },
      cancel: (id) => timers.delete(id),
    },
  );
  try {
    poller.request();
    poller.request({ resume: true });
    poller.request();
    assert.equal(pending.length, 1);
    pending[0]("old");
    await setImmediate();
    assert.equal(pending.length, 2);
    assert.deepEqual(resumes, [false, true]);
    assert.equal(timers.size, 0);
    pending[1]("new");
    await setImmediate();
    assert.deepEqual(applied, ["old", "new"]);
    assert.equal(timers.size, 1);
    assert.equal([...timers.values()][0].delay, 30000);
    poller.request();
    assert.equal(timers.size, 0);
    assert.equal(pending.length, 3);
    assert.deepEqual(resumes, [false, true, false]);
    poller.stop();
    pending[2]("last");
    await setImmediate();
    poller.request();
    assert.equal(timers.size, 0);
    assert.equal(pending.length, 3);
  } finally {
    poller.stop();
  }
});
