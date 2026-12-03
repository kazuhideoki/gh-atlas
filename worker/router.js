import {
  authenticate,
  authConfigured,
  exchange,
  github,
  logout,
} from "./auth.js";
import { handleApi } from "./api.js";
import {
  installationUrl,
  repositoryCandidates,
} from "./repository-candidates.js";
import { json, rejectsOrigin, sessionRequired } from "./http.js";
import { JsonBodyError, readJsonBody } from "../lib/json-body.mjs";
import { normalizeRepo, validRepo } from "../lib/repo.mjs";

const moved = () =>
  json(
    {
      error: "リポジトリが改名または移管されました。登録名を確認してください。",
    },
    409,
  );

async function repositoryInfo(token, repo, appSlug) {
  try {
    const response = await github(token, "/repos/" + repo);
    if ([301, 308].includes(response.status)) return moved();
    if (!response.ok) {
      const status = response.status;
      if (
        status === 429 ||
        (status === 403 &&
          (response.headers.get("x-ratelimit-remaining") === "0" ||
            response.headers.has("retry-after")))
      )
        return json(
          {
            error:
              "GitHub の取得制限に達しました。時間を置いて再実行してください。",
          },
          429,
        );
      if (status === 404 && appSlug)
        return json(
          {
            error:
              "リポジトリ名を確認してください。GitHub App が未インストールの場合は、対象のリポジトリにインストールしてください。",
            installationUrl: installationUrl(appSlug),
          },
          404,
        );
      if ([401, 403, 404].includes(status))
        return json(
          { error: "GitHub のリポジトリアクセス権を確認してください" },
          status === 404 ? 404 : 403,
        );
    } else {
      const data = await response.json();
      if (
        Number.isSafeInteger(data?.id) &&
        data.id > 0 &&
        validRepo(data.full_name)
      )
        return data;
    }
  } catch {
    // The upstream response and credentials stay private.
  }
  return json({ error: "GitHub のリポジトリ情報を取得できませんでした" }, 502);
}

export async function route(request, env, ctx, localToken) {
  try {
    return await dispatch(request, env, ctx, localToken);
  } catch (error) {
    if (error instanceof JsonBodyError)
      return json({ error: error.message }, error.status);
    throw error;
  }
}

async function dispatch(request, env, ctx, localToken) {
  const url = new URL(request.url),
    path = url.pathname,
    method = request.method;
  if (rejectsOrigin(request)) return json({ error: "Origin rejected" }, 403);
  if (!localToken) {
    if (!authConfigured(env))
      return json({ error: "GitHub 認証の設定が不正です" }, 503);
    if (path === "/api/auth/config" && method === "GET")
      return json({ clientId: env.GITHUB_APP_CLIENT_ID });
    if (path === "/api/auth/exchange" && method === "POST")
      return exchange(request, env);
    if (path === "/api/auth/logout" && method === "POST")
      return logout(request, env);
  }
  const appSlug = localToken ? null : env.GITHUB_APP_SLUG;
  const token = localToken || (await authenticate(request, env, ctx));
  if (token instanceof Response) return token;
  if (!token) return sessionRequired();
  if (path === "/api/repos/candidates" && ["GET", "POST"].includes(method))
    return repositoryCandidates(
      env,
      token,
      Boolean(localToken),
      method === "POST",
    );
  if (path === "/api/repos" && method === "GET")
    return json({
      repos: (
        await env.DB.prepare(
          "SELECT repo,writable,registration_id FROM atlas_repos ORDER BY repo",
        ).all()
      ).results,
    });
  if (path === "/api/repos" && method === "POST") {
    const input = await readJsonBody(request, 2048, { requireJson: true });
    const repo = normalizeRepo(input?.repo);
    if (!repo) return json({ error: "owner/repo 形式で入力してください" }, 400);
    const info = await repositoryInfo(token, repo, appSlug);
    if (info instanceof Response) return info;
    const inserted = await env.DB.prepare(
      "INSERT INTO atlas_repos(repo,github_id,registration_id) VALUES(?,?,?) ON CONFLICT DO NOTHING RETURNING repo",
    )
      .bind(info.full_name, info.id, crypto.randomUUID())
      .first();
    if (inserted) return json({ repo: inserted.repo });
    const registered = await env.DB.prepare(
      "SELECT repo FROM atlas_repos WHERE github_id=?",
    )
      .bind(info.id)
      .first();
    if (registered?.repo.toLowerCase() === info.full_name.toLowerCase())
      return json({ repo: registered.repo });
    return json(
      {
        error: registered
          ? `旧名 ${registered.repo} で登録済みです。登録を解除してから ${info.full_name} を登録してください。`
          : "同名の別のリポジトリが登録されています。既存の登録を確認してください。",
      },
      409,
    );
  }
  const match = path.match(/^\/api\/repos\/([^/]+\/[^/]+)(\/.*)?$/);
  if (!match || !validRepo(match[1]))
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
  if (
    appSlug &&
    method === "POST" &&
    /^\/pulls\/[1-9]\d*\/merge$/.test(resource)
  )
    return json({ error: "ホスト版では GitHub 上でマージしてください" }, 403);
  const setting = !resource && method === "PATCH";
  let enableWrites;
  if (setting) {
    const input = await readJsonBody(request, 1024, { requireJson: true });
    enableWrites = input?.writable;
    if (typeof enableWrites !== "boolean")
      return json({ error: "Invalid setting" }, 400);
  }
  const usesOnlyD1 =
    resource === "/layout" || (resource === "/snapshot" && method === "GET");
  let writable = Boolean(row.writable);
  let canPush = false;
  if (!usesOnlyD1) {
    const meta = await repositoryInfo(token, repo, appSlug);
    if (meta instanceof Response) return meta;
    if (
      meta.id !== row.github_id ||
      meta.full_name.toLowerCase() !== repo.toLowerCase()
    )
      return moved();
    canPush = Boolean(meta.permissions?.push);
    writable = writable && canPush;
  }
  if (setting) {
    if (enableWrites && !canPush)
      return json({ error: "GitHub の書き込み権限が必要です" }, 403);
    await env.DB.prepare("UPDATE atlas_repos SET writable=? WHERE repo=?")
      .bind(Number(enableWrites), repo)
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
    row.registration_id,
  );
  const data = await result.json();
  if (appSlug && data.permissions) {
    data.permissions.canMerge = false;
    data.permissions.mergeOnGitHub = true;
  }
  if (!writable && data.permissions)
    for (const key of ["canMerge", "canClose", "canChangeDraft"])
      data.permissions[key] = false;
  return json({ ...data, repo }, result.status, { "X-Atlas-Repo": repo });
}
