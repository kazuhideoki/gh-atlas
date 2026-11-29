import { clearRepositoryCache } from "./repository-cache.js";

const pageRepo = new URLSearchParams(location.search).get("repo");
const lifetime = new AbortController();
addEventListener("pagehide", () => lifetime.abort(), { once: true });
export let pendingWrites = 0;
localStorage.removeItem("gh-atlas-session");
sessionStorage.removeItem("gh-atlas-session");

let signedIn = false;
export async function atlasRequest(path, options = {}) {
  const response = await window.fetch(path, {
    ...options,
    cache: "no-store",
  });
  if (
    path === "/api/repos" &&
    (!options.method || options.method === "GET") &&
    response.ok
  )
    signedIn = true;
  if (
    response.status === 401 &&
    response.headers.get("X-Atlas-Auth") === "required"
  ) {
    clearRepositoryCache();
    if (signedIn) {
      signedIn = false;
      location.reload();
    }
  }
  return response;
}
export async function repoFetch(path, options = {}) {
  if (!pageRepo || !path.startsWith("/api/"))
    throw Error("リポジトリが未選択です");
  const write =
    options.method &&
    options.method !== "GET" &&
    !path.startsWith("/api/refresh");
  if (write) {
    pendingWrites++;
    window.dispatchEvent(new Event("atlas-writing"));
  }
  try {
    const response = await atlasRequest(
      "/api/repos/" + pageRepo + path.slice(4),
      {
        ...options,
        signal: options.signal
          ? AbortSignal.any([options.signal, lifetime.signal])
          : lifetime.signal,
      },
    );
    if (
      response.ok &&
      response.headers.get("X-Atlas-Repo")?.toLowerCase() !==
        pageRepo.toLowerCase()
    )
      throw Error("リポジトリ応答が一致しません");
    return response;
  } finally {
    if (write) {
      pendingWrites--;
      window.dispatchEvent(new Event("atlas-writing"));
    }
  }
}

export async function repoMutation(path, options, failureMessage) {
  let response;
  let result;
  try {
    response = await repoFetch(path, options);
    result = await response.json();
  } catch (error) {
    if (!response || response.ok) {
      throw Object.assign(
        new Error(
          "操作結果を確認できませんでした。GitHubで状態を確認してください。",
          { cause: error },
        ),
        { uncertain: true },
      );
    }
  }
  if (!response.ok) {
    throw Object.assign(new Error(result?.error || failureMessage), {
      uncertain: response.status >= 500 || result?.uncertain === true,
    });
  }
  return result;
}
