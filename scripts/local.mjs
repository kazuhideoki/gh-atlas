// Local preview uses the same repository routes, GitHub adapter and migrations.
import { createServer } from "node:http";
import { DatabaseSync } from "node:sqlite";
import { execFileSync } from "node:child_process";
import { readFileSync, mkdirSync, existsSync } from "node:fs";
import { resolve, extname, sep, join } from "node:path";
import { homedir } from "node:os";
import { randomUUID } from "node:crypto";
import { route } from "../worker/router.js";
import { securityHeaders } from "../worker/content-policy.js";
import { json, rejectsOrigin, sessionRequired } from "../worker/http.js";
import {
  readSession,
  sessionCookie,
  sessionMaxAge,
} from "../worker/session-cookie.js";
const repo = process.argv[2];
const root = resolve(import.meta.dirname, "../dist/client");
const directory = join(
  process.env.XDG_STATE_HOME || join(homedir(), ".local/state"),
  "gh-atlas",
);
mkdirSync(directory, { recursive: true, mode: 0o700 });
const sqlite = new DatabaseSync(join(directory, "atlas.db"));
sqlite.exec("CREATE TABLE IF NOT EXISTS migrations (tag TEXT PRIMARY KEY)");
for (const { tag } of JSON.parse(
  readFileSync(new URL("../drizzle/meta/_journal.json", import.meta.url)),
).entries) {
  if (sqlite.prepare("SELECT tag FROM migrations WHERE tag=?").get(tag))
    continue;
  sqlite.exec("BEGIN IMMEDIATE");
  try {
    sqlite.exec(
      readFileSync(
        new URL("../drizzle/" + tag + ".sql", import.meta.url),
        "utf8",
      ),
    );
    sqlite.prepare("INSERT INTO migrations VALUES(?)").run(tag);
    sqlite.exec("COMMIT");
  } catch (e) {
    sqlite.exec("ROLLBACK");
    throw e;
  }
}
function statement(sql, args = []) {
  const query = sqlite.prepare(sql);
  return {
    bind: (...values) => statement(sql, values),
    first: () => query.get(...args),
    all: () => ({ results: query.all(...args) }),
    run: () => query.run(...args),
  };
}
const DB = {
  prepare: statement,
  batch(items) {
    sqlite.exec("BEGIN");
    try {
      for (const item of items) item.run();
      sqlite.exec("COMMIT");
    } catch (e) {
      sqlite.exec("ROLLBACK");
      throw e;
    }
  },
};
const token = execFileSync(
  "gh",
  ["auth", "token", "--hostname", "github.com"],
  { encoding: "utf8" },
).trim();
const port = Number(process.env.PORT || 4310),
  origin = "http://127.0.0.1:" + port;
// HTTP loopback needs a separate host-only cookie, scoped by name to this port.
const cookieName = "gh-atlas-local-session-" + port;
const sessions = new Map();
if (repo && /^[\w-]+\/[\w.-]+$/.test(repo)) {
  const info = JSON.parse(
    execFileSync("gh", ["api", "--hostname", "github.com", "repos/" + repo], {
      encoding: "utf8",
    }),
  );
  DB.prepare("INSERT OR IGNORE INTO atlas_repos(repo,github_id) VALUES(?,?)")
    .bind(info.full_name, info.id)
    .run();
}
async function localApi(request) {
  if (rejectsOrigin(request)) return json({ error: "Origin rejected" }, 403);
  const path = new URL(request.url).pathname;
  if (path === "/api/auth/config" && request.method === "GET")
    return json({ local: true });
  const session = readSession(request.headers, cookieName);
  if (path === "/api/auth/local-login" && request.method === "POST") {
    const now = Date.now();
    for (const [id, expires] of sessions)
      if (expires <= now) sessions.delete(id);
    sessions.delete(session);
    const id = randomUUID();
    sessions.set(id, now + sessionMaxAge * 1000);
    return json({ ok: true }, 200, {
      "Set-Cookie": sessionCookie(id, sessionMaxAge, cookieName),
    });
  }
  if (path === "/api/auth/logout" && request.method === "POST") {
    sessions.delete(session);
    return json({ ok: true }, 200, {
      "Set-Cookie": sessionCookie("", 0, cookieName),
    });
  }
  if (!(sessions.get(session) > Date.now())) return sessionRequired();
  return route(
    request,
    { DB },
    { waitUntil: (promise) => promise.catch(() => {}) },
    token,
  );
}

createServer(async (req, res) => {
  for (const [name, value] of Object.entries(securityHeaders))
    res.setHeader(name, value);
  res.setHeader("Cache-Control", "no-store");
  try {
    if (
      req.headers.host !== new URL(origin).host ||
      (req.headers.origin && req.headers.origin !== origin) ||
      req.headers["sec-fetch-site"] === "cross-site"
    ) {
      res.writeHead(403).end();
      return;
    }
    const url = new URL(req.url, origin);
    if (url.pathname.startsWith("/api/")) {
      const chunks = [];
      for await (const chunk of req) chunks.push(chunk);
      const request = new Request(url, {
        method: req.method,
        headers: req.headers,
        ...(chunks.length ? { body: Buffer.concat(chunks) } : {}),
      });
      const result = await localApi(request);
      res.writeHead(result.status, Object.fromEntries(result.headers));
      res.end(Buffer.from(await result.arrayBuffer()));
      return;
    }
    let path = resolve(root, "." + decodeURIComponent(url.pathname));
    if (path === root) path = join(root, "index.html");
    if (!path.startsWith(root + sep) || !existsSync(path)) {
      res.writeHead(404).end();
      return;
    }
    res.setHeader(
      "content-type",
      { ".js": "text/javascript", ".css": "text/css", ".html": "text/html" }[
        extname(path)
      ] || "application/octet-stream",
    );
    res.end(readFileSync(path));
  } catch {
    res
      .writeHead(503, { "Content-Type": "application/json" })
      .end('{"error":"ローカルサーバーでエラーが発生しました"}');
  }
}).listen(port, "127.0.0.1", () =>
  console.log(origin + (repo ? "/?repo=" + encodeURIComponent(repo) : "/")),
);
