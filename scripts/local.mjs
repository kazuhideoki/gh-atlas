// Local preview uses the same repository routes, GitHub adapter and migrations.
import { createServer } from "node:http";
import { DatabaseSync } from "node:sqlite";
import { execFileSync } from "node:child_process";
import { readFileSync, mkdirSync, existsSync } from "node:fs";
import { resolve, extname, sep, join } from "node:path";
import { homedir } from "node:os";
import { randomUUID } from "node:crypto";
import { route } from "../worker/router.js";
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
const session = randomUUID();
const port = Number(process.env.PORT || 4310),
  origin = "http://127.0.0.1:" + port;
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
createServer(async (req, res) => {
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
    res.setHeader("cache-control", "no-store");
    if (url.pathname === "/api/auth/config") {
      res.setHeader("content-type", "application/json");
      res.end(JSON.stringify({ localSession: session }));
      return;
    }
    if (url.pathname.startsWith("/api/")) {
      if (req.headers["x-atlas-session"] !== session) {
        res.writeHead(401).end("{}");
        return;
      }
      const chunks = [];
      for await (const chunk of req) chunks.push(chunk);
      const request = new Request(url, {
        method: req.method,
        headers: req.headers,
        ...(chunks.length ? { body: Buffer.concat(chunks) } : {}),
      });
      const result = await route(
        request,
        { DB },
        { waitUntil: (promise) => promise.catch(() => {}) },
        token,
      );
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
      .writeHead(503)
      .end('{"error":"ローカルサーバーでエラーが発生しました"}');
  }
}).listen(port, "127.0.0.1", () =>
  console.log(origin + (repo ? "/?repo=" + encodeURIComponent(repo) : "/")),
);
