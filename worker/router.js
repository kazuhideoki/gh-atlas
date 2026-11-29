import {
  authenticate,
  authConfigured,
  exchange,
  github,
  logout,
} from "./auth.js";
import { handleApi } from "./api.js";
import { json, rejectsOrigin, sessionRequired } from "./http.js";
const namePattern = /^[\w-]+\/[\w.-]+$/;
const validName = (name) =>
  typeof name === "string" &&
  namePattern.test(name) &&
  ![".", ".."].includes(name.split("/")[1]);
export async function route(request, env, ctx, localToken) {
  const url = new URL(request.url),
    path = url.pathname,
    method = request.method;
  if (rejectsOrigin(request)) return json({ error: "Origin rejected" }, 403);
  if (!localToken) {
    if (!authConfigured(env))
      return json({ error: "GitHub 認証の設定が不正です" }, 503);
    if (path === "/api/auth/config" && method === "GET")
      return json({ clientId: env.GITHUB_CLIENT_ID });
    if (path === "/api/auth/exchange" && method === "POST") {
      if (request.headers.get("content-type") !== "application/json")
        return json({ error: "認証情報が不正です" }, 400);
      return exchange(request, env);
    }
    if (path === "/api/auth/logout" && method === "POST")
      return logout(request, env);
  }
  const token = localToken || (await authenticate(request, env));
  if (!token) return sessionRequired();
  if (path === "/api/repos" && method === "GET")
    return json({
      repos: (
        await env.DB.prepare(
          "SELECT repo,writable FROM atlas_repos ORDER BY repo",
        ).all()
      ).results,
    });
  if (path === "/api/repos" && method === "POST") {
    const { repo } = await request.json();
    if (!validName(repo))
      return json({ error: "owner/repo 形式で入力してください" }, 400);
    const info = await github(token, "/repos/" + repo);
    if (!info.ok)
      return json(
        { error: "リポジトリのアクセス権を確認してください" },
        info.status,
      );
    const data = await info.json();
    await env.DB.prepare(
      "INSERT OR IGNORE INTO atlas_repos(repo,github_id) VALUES(?,?)",
    )
      .bind(data.full_name, data.id)
      .run();
    return json({ repo: data.full_name });
  }
  const match = path.match(/^\/api\/repos\/([\w-]+\/[\w.-]+)(\/.*)?$/);
  if (!match || !validName(match[1]))
    return json({ error: "Unknown route" }, 404);
  const row = await env.DB.prepare("SELECT * FROM atlas_repos WHERE repo=?")
    .bind(match[1])
    .first();
  if (!row) return json({ error: "未登録のリポジトリです" }, 404);
  const { repo } = row;
  if (!match[2] && method === "DELETE") {
    await env.DB.batch(
      ["atlas_repos", "task_map_layout", "task_map_cache"].map((t) =>
        env.DB.prepare("DELETE FROM " + t + " WHERE repo=?").bind(repo),
      ),
    );
    return json({ repo });
  }
  const resource = match[2];
  const usesOnlyD1 =
    resource === "/layout" || (resource === "/snapshot" && method === "GET");
  let writable = Boolean(row.writable);
  let canPush = false;
  if (!usesOnlyD1) {
    const info = await github(token, "/repos/" + repo);
    if (!info.ok)
      return json(
        { error: "GitHub のアクセス権を確認してください" },
        info.status,
      );
    const meta = await info.json();
    if (meta.id !== row.github_id || meta.full_name !== repo)
      return json(
        { error: "リポジトリが移動しました。登録を確認してください" },
        409,
      );
    canPush = Boolean(meta.permissions?.push);
    writable = writable && canPush;
  }
  if (!match[2] && method === "PATCH") {
    const { writable } = await request.json();
    if (typeof writable !== "boolean")
      return json({ error: "Invalid setting" }, 400);
    if (writable && !canPush)
      return json({ error: "GitHub の書き込み権限が必要です" }, 403);
    await env.DB.prepare("UPDATE atlas_repos SET writable=? WHERE repo=?")
      .bind(Number(writable), repo)
      .run();
    return json({ repo });
  }
  if (!resource) return json({ error: "Unknown route" }, 404);
  if (
    !writable &&
    method !== "GET" &&
    !["/refresh", "/layout"].includes(resource)
  )
    return json({ error: "読み取り専用です" }, 403);
  url.pathname = "/api" + resource;
  const result = await handleApi(
    new Request(url, request),
    env,
    ctx,
    repo,
    token,
    writable,
  );
  const data = await result.json();
  if (!writable && data.permissions)
    for (const key of ["canMerge", "canClose", "canChangeDraft"])
      data.permissions[key] = false;
  return json({ ...data, repo }, result.status, { "X-Atlas-Repo": repo });
}
