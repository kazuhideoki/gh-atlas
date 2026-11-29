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
    signedIn &&
    response.status === 401 &&
    response.headers.get("X-Atlas-Auth") === "required"
  ) {
    signedIn = false;
    location.reload();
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
    if (response.ok && response.headers.get("X-Atlas-Repo") !== pageRepo)
      throw Error("リポジトリ応答が一致しません");
    return response;
  } finally {
    if (write) {
      pendingWrites--;
      window.dispatchEvent(new Event("atlas-writing"));
    }
  }
}
