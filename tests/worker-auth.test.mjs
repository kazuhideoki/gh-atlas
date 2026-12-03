import assert from "node:assert/strict";
import { test } from "node:test";
import { createHash } from "node:crypto";
import { DatabaseSync } from "node:sqlite";
import { fileURLToPath } from "node:url";
import { build } from "esbuild";

const { outputFiles } = await build({
  entryPoints: ["worker/index.js"],
  absWorkingDir: fileURLToPath(new URL("../", import.meta.url)),
  bundle: true,
  format: "esm",
  platform: "neutral",
  conditions: ["workerd", "worker", "import", "default"],
  loader: { ".sql": "text" },
  write: false,
});
const { createWorker } = await import(
  "data:text/javascript;base64," +
    Buffer.from(outputFiles[0].contents).toString("base64")
);

const origin = "https://atlas.example";
const verifier = "a".repeat(43);
const cookieName = "__Host-gh-atlas-session";
const githubToken = "ghu_test-github-token";

test("Worker initializes each DB once and retries a failed batch", async (t) => {
  const worker = createWorker(new Map());
  const prepare = () => ({
    all: () => ({ results: [{ name: "registration_id" }] }),
  });
  const first = {
    prepare,
    batch: t.mock.fn(async () => {
      throw new Error("Database unavailable");
    }),
  };
  const second = { prepare, batch: t.mock.fn(async () => []) };
  const config = async (DB) =>
    (
      await worker.fetch(new Request(origin + "/api/auth/config"), {
        DB,
        GH_ATLAS_OWNER_ID: "123",
        GH_ATLAS_SECRET: Buffer.alloc(32, 1).toString("base64"),
        GITHUB_APP_SLUG: "test-atlas",
        GITHUB_APP_CLIENT_ID: "test-client",
        GITHUB_APP_CLIENT_SECRET: "test-secret",
      })
    ).status;

  assert.deepEqual(
    await Promise.all([config(first), config(second), config(second)]),
    [503, 200, 200],
  );
  first.batch.mock.mockImplementation(async () => []);
  assert.equal(await config(first), 200);
  assert.equal(await config(first), 200);
  assert.equal(first.batch.mock.callCount(), 2);
  assert.equal(second.batch.mock.callCount(), 1);
});

function assertSecurityHeaders(response) {
  assert.match(
    response.headers.get("Content-Security-Policy"),
    /frame-ancestors 'none'/,
  );
  assert.equal(response.headers.get("X-Frame-Options"), "DENY");
  assert.equal(response.headers.get("X-Content-Type-Options"), "nosniff");
  assert.equal(response.headers.get("Referrer-Policy"), "no-referrer");
}

test("Worker secures HTML, callback, static assets, methods and errors", async () => {
  const worker = createWorker(
    new Map([
      ["/index.html", { type: "text/html", body: "<main>Atlas</main>" }],
      ["/assets/entry.js", { type: "text/javascript", body: "export {}" }],
    ]),
  );
  for (const [path, method, accept, status, body] of [
    ["/", "GET", "text/html", 200, "<main>Atlas</main>"],
    ["/nested?repo=a/b", "GET", "text/html", 200, "<main>Atlas</main>"],
    ["/callback?code=redacted", "GET", "text/html", 200, "<main>Atlas</main>"],
    ["/callback?code=redacted", "HEAD", "text/html", 200, ""],
    ["/assets/entry.js", "GET", "*/*", 200, "export {}"],
    ["/missing", "GET", "*/*", 404, "Not found"],
    ["/", "POST", "*/*", 405, "Method not allowed"],
  ]) {
    const response = await worker.fetch(
      new Request(origin + path, { method, headers: { accept } }),
      {},
    );
    assertSecurityHeaders(response);
    assert.equal(response.status, status);
    assert.equal(await response.text(), body);
    if (path.startsWith("/callback")) {
      assert.equal(response.headers.get("Cache-Control"), "private, no-store");
    }
  }
  const error = await worker.fetch(new Request(origin + "/api/repos"), {});
  assert.equal(error.status, 503);
  assertSecurityHeaders(error);
  assert.equal(error.headers.get("Cache-Control"), "private, no-store");
  assert.deepEqual(await error.json(), { error: "処理を完了できませんでした" });
});

test("Worker authenticates with a host-only Cookie, checks OAuth, and revokes sessions", async (t) => {
  const worker = createWorker(new Map());
  const sqlite = new DatabaseSync(":memory:");
  t.after(() => sqlite.close());
  let failRotationWrites = 0;
  let loseRotationResponse = false;
  let rotationWrites = 0;
  const prepare = (sql, args = []) => ({
    bind: (...params) => prepare(sql, params),
    first: async () => {
      if (sql.startsWith("UPDATE atlas_sessions SET secret=")) {
        rotationWrites++;
        if (failRotationWrites > 0) {
          failRotationWrites--;
          throw Error("D1 temporarily unavailable");
        }
        if (loseRotationResponse) {
          loseRotationResponse = false;
          sqlite.prepare(sql).get(...args);
          throw Error("D1 response lost");
        }
      }
      return sqlite.prepare(sql).get(...args);
    },
    all: async () => ({ results: sqlite.prepare(sql).all(...args) }),
    run: async () => sqlite.prepare(sql).run(...args),
  });
  const DB = {
    prepare,
    batch: async (items) => Promise.all(items.map((item) => item.run())),
  };
  const env = {
    DB,
    GH_ATLAS_OWNER_ID: "123",
    GH_ATLAS_SECRET: Buffer.alloc(32, 1).toString("base64"),
    GITHUB_APP_SLUG: "test-atlas",
    GITHUB_APP_CLIENT_ID: "test-client",
    GITHUB_APP_CLIENT_SECRET: "test-secret",
  };
  let grantToken = githubToken;
  let owner = 123;
  const refreshToken = "ghr_test-refresh-token";
  const rotatedToken = "ghu_rotated-access-token";
  const rotatedRefresh = "ghr_rotated-refresh-token";
  const weekInSeconds = 604800;
  const grantExpiresIn = 28800;
  let grantRefreshExpiresIn = 15897600;
  let currentAccessToken = githubToken;
  let refresh = () => assert.fail("Unexpected token refresh");
  let repoResponse = () =>
    Response.json({
      id: 1,
      full_name: "test/repo",
      permissions: { push: true },
    });
  const upstream = t.mock.method(globalThis, "fetch", async (url, options) => {
    if (url === "https://github.com/login/oauth/access_token") {
      assert.equal(options.redirect, "manual");
      const body = JSON.parse(options.body);
      assert.equal(body.client_id, env.GITHUB_APP_CLIENT_ID);
      assert.equal(body.client_secret, env.GITHUB_APP_CLIENT_SECRET);
      if (body.grant_type === "refresh_token") return refresh(body);
      assert.equal(body.code_verifier, verifier);
      assert.equal(body.redirect_uri, origin + "/callback");
      return body.code === "valid-code"
        ? Response.json({
            access_token: grantToken,
            expires_in: grantExpiresIn,
            refresh_token: refreshToken,
            refresh_token_expires_in: grantRefreshExpiresIn,
          })
        : Response.json({ error: "bad_verification_code" });
    }
    assert.equal(options.headers.Authorization, "Bearer " + currentAccessToken);
    if (url === "https://api.github.com/user")
      return Response.json({ id: owner });
    assert.match(url, /^https:\/\/api\.github\.com\/repos\/test\//);
    assert.equal(options.redirect, "manual");
    return repoResponse();
  });
  const waitUntil = t.mock.fn();
  async function call(path, init = {}, bindings = env) {
    const response = await worker.fetch(
      new Request(origin + path, init),
      bindings,
      { waitUntil },
    );
    assertSecurityHeaders(response);
    assert.equal(response.headers.get("Cache-Control"), "private, no-store");
    return response;
  }
  const post = (body, headers) => ({
    method: "POST",
    headers: { Origin: origin, "Content-Type": "application/json", ...headers },
    body: JSON.stringify(body),
  });
  const exchange = (
    body = { code: "valid-code", verifier },
    headers,
    bindings,
  ) => call("/api/auth/exchange", post(body, headers), bindings);
  const repos = (headers) => call("/api/repos", { headers });

  for (const invalid of [
    { GITHUB_APP_CLIENT_ID: undefined },
    { GITHUB_APP_CLIENT_SECRET: undefined },
    { GITHUB_APP_SLUG: "not/a/slug" },
    { GH_ATLAS_OWNER_ID: undefined },
    { GH_ATLAS_OWNER_ID: "invalid" },
    { GH_ATLAS_SECRET: undefined },
    { GH_ATLAS_SECRET: "invalid" },
  ]) {
    const bindings = { ...env, ...invalid };
    assert.equal((await call("/api/auth/config", {}, bindings)).status, 503);
    assert.equal((await call("/api/repos", {}, bindings)).status, 503);
    assert.equal((await exchange(undefined, {}, bindings)).status, 503);
  }
  assert.equal(
    (await exchange({ code: "valid-code", verifier: "short" })).status,
    400,
  );
  assert.equal((await exchange(null)).status, 400);
  assert.equal(
    (await exchange(undefined, { Origin: "https://foreign.example" })).status,
    403,
  );
  for (const [body, type, status] of [
    ["{", "application/json", 400],
    ["{}", "application/jsonp", 400],
    [" ".repeat(4097), "application/json", 413],
  ]) {
    const response = await call("/api/auth/exchange", {
      method: "POST",
      headers: { Origin: origin, "Content-Type": type },
      body,
    });
    assert.equal(response.status, status);
    assert.equal(response.headers.get("X-Atlas-Auth"), null);
  }
  assert.equal(upstream.mock.callCount(), 0);

  assert.equal(
    (await exchange({ code: "invalid-code", verifier })).status,
    401,
  );
  grantToken = "gho_legacy";
  assert.equal((await exchange()).status, 401);
  grantToken = githubToken;
  owner = 456;
  const denied = await exchange();
  assert.equal(denied.status, 403);
  assert.equal(denied.headers.get("Set-Cookie"), null);
  assert.equal(
    sqlite.prepare("SELECT count(*) AS count FROM atlas_sessions").get().count,
    0,
  );
  owner = 123;
  const accepted = await exchange(undefined, {
    "Content-Type": "Application/JSON; charset=utf-8",
  });
  assert.equal(accepted.status, 200);
  assert.deepEqual(await accepted.json(), { ok: true });
  const setCookie = accepted.headers.get("Set-Cookie");
  const cookie = setCookie.split(";")[0];
  assert.match(
    setCookie,
    /^__Host-gh-atlas-session=[\da-f-]{36}; Path=\/; Max-Age=604800; HttpOnly; SameSite=Lax; Secure$/,
  );
  const stored = sqlite
    .prepare("SELECT digest,secret,expires FROM atlas_sessions")
    .get();
  assert.doesNotMatch(stored.secret, /test-github-token/);
  assert.doesNotMatch(stored.secret, /test-refresh-token/);
  assert.notEqual(stored.digest, cookie.slice(cookieName.length + 1));
  assert.equal(
    (await repos({ "X-Atlas-Session": cookie.slice(cookieName.length + 1) }))
      .status,
    401,
  );
  assert.equal((await repos({ Cookie: cookie + "; " + cookie })).status, 401);

  const oldSession = crypto.randomUUID();
  const legacyDigest = createHash("sha256")
    .update("github-app-cookie:" + oldSession)
    .digest("base64");
  sqlite
    .prepare("INSERT INTO atlas_sessions VALUES(?,?,?,?)")
    .run(legacyDigest, env.GH_ATLAS_OWNER_ID, stored.secret, stored.expires);
  assert.equal(
    (await repos({ Cookie: cookieName + "=" + oldSession })).status,
    401,
  );
  sqlite.prepare("DELETE FROM atlas_sessions WHERE digest=?").run(legacyDigest);

  // The repo registration request must use the decrypted GitHub grant.
  const add = await call(
    "/api/repos",
    post({ repo: "test/repo" }, { Cookie: "other=1; " + cookie }),
  );
  assert.equal(add.status, 200);
  const { registration_id } = sqlite
    .prepare("SELECT registration_id FROM atlas_repos WHERE repo=?")
    .get("test/repo");
  assert.match(registration_id, /^[a-f0-9-]{36}$/);
  assert.deepEqual(await (await repos({ Cookie: cookie })).json(), {
    repos: [{ repo: "test/repo", registration_id, writable: 0 }],
  });
  const snapshot = await call("/api/repos/test/repo/snapshot", {
    headers: { Cookie: cookie },
  });
  assert.equal(snapshot.status, 200);
  assert.equal(snapshot.headers.get("X-Atlas-Repo"), "test/repo");

  const register = (repo) =>
    call("/api/repos", post({ repo }, { Cookie: cookie }));
  const configure = (body) =>
    call("/api/repos/test/repo", {
      method: "PATCH",
      headers: {
        Origin: origin,
        Cookie: cookie,
        "Content-Type": "application/json; charset=utf-8",
      },
      body,
    });
  const callsBeforeInvalid = upstream.mock.callCount();
  for (const [body, status] of [
    ["{", 400],
    [JSON.stringify({ repo: "test/.." }), 400],
    [JSON.stringify({ repo: "test/" + "海".repeat(700) }), 413],
  ]) {
    const response = await call("/api/repos", {
      ...post({}, { Cookie: cookie }),
      body,
    });
    assert.equal(response.status, status);
  }
  assert.equal((await configure("{")).status, 400);
  assert.equal((await configure(" ".repeat(1025))).status, 413);
  assert.equal(upstream.mock.callCount(), callsBeforeInvalid);
  assert.equal((await configure('{"writable":true}')).status, 200);
  assert.deepEqual(await (await register("  test/repo  ")).json(), {
    repo: "test/repo",
  });

  for (const [upstreamStatus, expected] of [
    [301, 409],
    [401, 403],
    [500, 502],
  ]) {
    repoResponse = () =>
      new Response("private", {
        status: upstreamStatus,
        headers: { Location: "https://api.github.com/repositories/1" },
      });
    const response = await register("test/repo");
    assert.equal(response.status, expected);
    assert.equal(response.headers.get("Location"), null);
    assert.equal(response.headers.get("X-Atlas-Auth"), null);
    assert.ok((await response.json()).error);
  }
  repoResponse = () => new Response(null, { status: 404 });
  const missing = await register("test/missing");
  assert.equal(missing.status, 404);
  assert.equal(
    (await missing.json()).installationUrl,
    "https://github.com/apps/test-atlas/installations/new",
  );
  const merge = await call(
    "/api/repos/test/repo/pulls/1/merge",
    post({}, { Cookie: cookie }),
  );
  assert.equal(merge.status, 403);
  assert.match((await merge.json()).error, /GitHub 上でマージ/);
  repoResponse = () => new Response(null, { status: 401 });
  assert.equal((await configure('{"writable":false}')).status, 403);
  repoResponse = () => Response.json({ id: 1, full_name: "test/renamed" });
  const renamed = await register("test/renamed");
  assert.equal(renamed.status, 409);
  assert.match((await renamed.json()).error, /test\/repo.*test\/renamed/);
  repoResponse = () => Response.json({ id: 2, full_name: "test/repo" });
  assert.equal((await register("test/repo")).status, 409);
  assert.deepEqual(await (await repos({ Cookie: cookie })).json(), {
    repos: [{ repo: "test/repo", registration_id, writable: 1 }],
  });

  sqlite.prepare("UPDATE atlas_sessions SET expires = 0").run();
  const expired = await repos({ Cookie: cookie });
  assert.equal(expired.status, 401);
  assert.equal(expired.headers.get("X-Atlas-Auth"), "required");
  sqlite.prepare("UPDATE atlas_sessions SET expires = ?").run(stored.expires);

  const logout = (headers) =>
    call("/api/auth/logout", {
      method: "POST",
      headers: { Cookie: cookie, ...headers },
    });
  assert.equal((await logout({})).status, 403);
  assert.equal(
    (await logout({ Origin: origin, "Sec-Fetch-Site": "cross-site" })).status,
    403,
  );
  assert.equal((await repos({ Cookie: cookie })).status, 200);
  const signedOut = await logout({ Origin: origin });
  assert.equal(signedOut.status, 200);
  assert.equal(
    signedOut.headers.get("Set-Cookie"),
    cookieName + "=; Path=/; Max-Age=0; HttpOnly; SameSite=Lax; Secure",
  );
  assert.equal(
    sqlite.prepare("SELECT count(*) AS count FROM atlas_sessions").get().count,
    0,
  );
  assert.equal((await repos({ Cookie: cookie })).status, 401);
  assert.equal((await logout({ Origin: origin })).status, 200);

  const issuedAt = Date.now();
  t.mock.timers.enable({ apis: ["Date"], now: issuedAt });
  async function loginWithExpiry(maxAge) {
    const response = await exchange();
    assert.equal(response.status, 200);
    const sessionCookie = response.headers.get("Set-Cookie");
    assert.ok(sessionCookie.includes(`Max-Age=${maxAge};`));
    return { Cookie: sessionCookie.split(";")[0] };
  }
  const headers = await loginWithExpiry(weekInSeconds);
  const expiry = () =>
    sqlite.prepare("SELECT expires FROM atlas_sessions").get().expires;
  assert.equal(expiry(), issuedAt + weekInSeconds * 1000);

  t.mock.timers.setTime(issuedAt + grantExpiresIn * 1000);
  refresh = () => new Response(null, { status: 503 });
  const unavailable = await repos(headers);
  assert.equal(unavailable.status, 502);
  assert.equal(unavailable.headers.get("X-Atlas-Auth"), null);
  assert.equal(unavailable.headers.get("Set-Cookie"), null);
  assert.equal(expiry(), issuedAt + weekInSeconds * 1000);

  refresh = () => {
    // A redirect is rejected before reading its body or forwarding credentials.
    return Response.redirect("https://other.example/token");
  };
  const redirect = await repos(headers);
  assert.equal(redirect.status, 502);
  assert.equal(redirect.headers.get("Set-Cookie"), null);

  refresh = () => {
    throw new DOMException("timeout", "TimeoutError");
  };
  assert.equal((await repos(headers)).status, 502);

  const otherWorker = createWorker(new Map());
  const rotationStarted = Promise.withResolvers();
  const finishRotation = Promise.withResolvers();
  let refreshCalls = 0;
  refresh = async (body) => {
    refreshCalls++;
    assert.equal(body.refresh_token, refreshToken);
    rotationStarted.resolve();
    await finishRotation.promise;
    currentAccessToken = rotatedToken;
    return Response.json({
      access_token: rotatedToken,
      expires_in: grantExpiresIn,
      refresh_token: rotatedRefresh,
      refresh_token_expires_in: grantRefreshExpiresIn,
    });
  };
  const firstRequest = repos(headers);
  await rotationStarted.promise;
  failRotationWrites = 2;
  const pendingRotation = waitUntil.mock.calls.at(-1).arguments[0];
  assert.ok(pendingRotation instanceof Promise);
  const registerAfterRotation = () =>
    otherWorker.fetch(
      new Request(origin + "/api/repos", post({ repo: "test/repo" }, headers)),
      { ...env, DB: { ...DB } },
    );
  repoResponse = () => Response.json({ id: 1, full_name: "test/repo" });
  const concurrent = registerAfterRotation();
  try {
    const leaseCount = sqlite.prepare(
      "SELECT count(*) AS count FROM atlas_session_refresh_leases",
    );
    assert.equal(leaseCount.get().count, 1);
    await new Promise((resolve) => setTimeout(resolve, 50));
    assert.equal(refreshCalls, 1);
  } finally {
    finishRotation.resolve();
  }
  assert.equal((await firstRequest).status, 200);
  assert.equal((await concurrent).status, 200);
  assert.equal(refreshCalls, 1);
  assert.equal((await pendingRotation).status, "updated");
  assert.equal(rotationWrites, 3);
  assert.equal(expiry(), issuedAt + weekInSeconds * 1000);

  refresh = (body) => {
    assert.equal(body.refresh_token, rotatedRefresh);
    return Response.json({
      access_token: rotatedToken,
      expires_in: grantExpiresIn,
      refresh_token: refreshToken,
      refresh_token_expires_in: grantRefreshExpiresIn,
    });
  };
  loseRotationResponse = true;
  t.mock.timers.setTime(issuedAt + 2 * grantExpiresIn * 1000);
  assert.equal((await repos(headers)).status, 200);
  assert.equal(rotationWrites, 5);
  assert.equal(expiry(), issuedAt + weekInSeconds * 1000);

  refresh = (body) => {
    assert.equal(body.refresh_token, refreshToken);
    return Response.json({
      access_token: rotatedToken,
      expires_in: grantExpiresIn,
      refresh_token: rotatedRefresh,
      refresh_token_expires_in: grantRefreshExpiresIn,
    });
  };
  t.mock.timers.setTime(expiry() - 1);
  assert.equal((await repos(headers)).status, 200);
  t.mock.timers.setTime(expiry());
  assert.equal((await repos(headers)).status, 401);

  grantRefreshExpiresIn = 2 * grantExpiresIn;
  currentAccessToken = githubToken;
  const revokedAt = Date.now();
  const revokedHeaders = await loginWithExpiry(grantRefreshExpiresIn);
  t.mock.timers.setTime(revokedAt + grantExpiresIn * 1000);
  refresh = () => Response.json({ error: "bad_refresh_token" });
  const revoked = await repos(revokedHeaders);
  assert.equal(revoked.status, 401);
  assert.equal(revoked.headers.get("X-Atlas-Auth"), "required");
  assert.match(revoked.headers.get("Set-Cookie"), /; Max-Age=0;/);
  assert.equal(sqlite.prepare("SELECT * FROM atlas_sessions").get(), undefined);
  assert.equal(
    sqlite.prepare("SELECT * FROM atlas_session_refresh_leases").get(),
    undefined,
  );
});
