import test from "node:test";
import assert from "node:assert/strict";
import { createRepositoryApi, pendingWrites } from "../src/atlas-api.js";

test("switching repositories aborts old requests and prevents a late mutation", async (t) => {
  const calls = [];
  const browser = new EventTarget();
  const wasWindow = Object.getOwnPropertyDescriptor(globalThis, "window");
  Object.defineProperty(globalThis, "window", {
    configurable: true,
    value: browser,
  });
  t.after(() => {
    if (wasWindow) Object.defineProperty(globalThis, "window", wasWindow);
    else delete globalThis.window;
  });
  browser.fetch = async (url, { signal }) => {
    calls.push(url);
    if (url.endsWith("/layout"))
      return new Promise((_, reject) =>
        signal.addEventListener("abort", () => reject(signal.reason), {
          once: true,
        }),
      );
    return new Response("{}", { headers: { "X-Atlas-Repo": "owner/new" } });
  };
  const old = createRepositoryApi("owner/old");
  const next = createRepositoryApi("owner/new");
  await assert.rejects(old.repoFetch("/api/snapshot"), /リポジトリ応答/);
  const saving = old.repoFetch("/api/layout", { method: "PUT" });
  assert.equal(pendingWrites, 1);
  old.dispose();
  await assert.rejects(saving, { name: "AbortError" });
  assert.equal(pendingWrites, 0);
  await assert.rejects(old.repoFetch("/api/dependencies", { method: "POST" }), {
    name: "AbortError",
  });
  assert.equal((await next.repoFetch("/api/snapshot")).status, 200);
  assert.deepEqual(calls, [
    "/api/repos/owner/old/snapshot",
    "/api/repos/owner/old/layout",
    "/api/repos/owner/new/snapshot",
  ]);
});
