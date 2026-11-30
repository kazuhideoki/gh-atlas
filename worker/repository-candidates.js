import { github } from "./auth.js";
import { json } from "./http.js";
import { validRepo } from "../lib/repo.mjs";

const cacheLifetime = 5 * 60_000;
// Worker isolates retain a small, short-lived cache of completed lists.
const cache = new Map();
let requestSequence = 0;

async function* pages(token, path, field) {
  for (let page = 1; ; page++) {
    const response = await github(token, `${path}?per_page=100&page=${page}`);
    if (!response.ok) {
      const limited =
        response.status === 429 ||
        (response.status === 403 &&
          (response.headers.get("x-ratelimit-remaining") === "0" ||
            response.headers.has("retry-after")));
      throw Object.assign(new Error("GitHub repository listing failed"), {
        limited,
      });
    }
    const data = await response.json();
    const items = field ? data?.[field] : data;
    if (!Array.isArray(items)) throw new Error("Invalid GitHub listing");
    yield* items;
    if (
      !/(?:^|,)\s*<[^>]+>;\s*rel="next"/.test(
        response.headers.get("link") ?? "",
      )
    )
      return;
  }
}

async function listRepositories(token, appSlug) {
  const repositories = new Map();
  async function collect(path, field) {
    for await (const item of pages(token, path, field)) {
      if (
        !validRepo(item?.full_name) ||
        !Number.isSafeInteger(item.id) ||
        item.id <= 0
      )
        throw new Error("Invalid GitHub repository");
      repositories.set(item.id, {
        id: item.id,
        repo: item.full_name,
        private: item.private === true,
        archived: item.archived === true,
        fork: item.fork === true,
        updatedAt: item.updated_at ?? null,
      });
    }
  }
  if (appSlug) {
    for await (const installation of pages(
      token,
      "/user/installations",
      "installations",
    )) {
      if (installation.app_slug !== appSlug || installation.suspended_at)
        continue;
      if (!Number.isSafeInteger(installation.id) || installation.id <= 0)
        throw new Error("Invalid GitHub installation");
      await collect(
        `/user/installations/${installation.id}/repositories`,
        "repositories",
      );
    }
  } else {
    await collect("/user/repos");
  }
  return [...repositories.values()];
}

export const installationUrl = (slug) =>
  `https://github.com/apps/${slug}/installations/new`;

export async function repositoryCandidates(env, token, local, refresh) {
  const appSlug =
    !local && /^[a-z0-9-]+$/.test(env.GITHUB_APP_SLUG ?? "")
      ? env.GITHUB_APP_SLUG
      : "";
  const digest = await crypto.subtle.digest(
    "SHA-256",
    new TextEncoder().encode(token),
  );
  const key =
    appSlug + ":" + btoa(String.fromCharCode(...new Uint8Array(digest)));
  const cached = cache.get(key);
  let repositories = cached?.repositories;
  if (refresh || !cached || Date.now() - cached.fetchedAt >= cacheLifetime) {
    const sequence = ++requestSequence;
    try {
      repositories = await listRepositories(token, appSlug);
    } catch (error) {
      return error.limited
        ? json(
            {
              error:
                "GitHub の取得制限に達しました。時間を置いて再実行してください。",
            },
            429,
          )
        : json(
            { error: "GitHub からリポジトリ候補を取得できませんでした" },
            502,
          );
    }
    if ((cache.get(key)?.sequence ?? 0) < sequence) {
      cache.delete(key);
      cache.set(key, { repositories, fetchedAt: Date.now(), sequence });
      if (cache.size > 8) cache.delete(cache.keys().next().value);
    }
  }
  const registered = new Map(
    (
      await env.DB.prepare("SELECT github_id,repo FROM atlas_repos").all()
    ).results.map(({ github_id, repo }) => [github_id, repo]),
  );
  return json({
    candidates: repositories.map(({ id, ...candidate }) => ({
      ...candidate,
      registeredAs: registered.get(id) ?? null,
    })),
    installationUrl: appSlug
      ? installationUrl(appSlug)
      : "https://github.com/settings/installations",
  });
}
