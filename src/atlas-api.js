const pageRepo = new URLSearchParams(location.search).get("repo");
const lifetime = new AbortController();
addEventListener("pagehide", () => lifetime.abort(), { once: true });
export let pendingWrites = 0;
const sessionKey = "gh-atlas-session";
export function currentSession() {
  const legacy = sessionStorage.getItem(sessionKey);
  if (legacy) {
    if (!localStorage.getItem(sessionKey))
      localStorage.setItem(sessionKey, legacy);
    sessionStorage.removeItem(sessionKey);
  }
  return localStorage.getItem(sessionKey);
}
export async function atlasRequest(path, options = {}) {
  const headers = new Headers(options.headers);
  const session = currentSession();
  if (session) headers.set("X-Atlas-Session", session);
  const response = await window.fetch(path, {
    ...options,
    headers,
    cache: "no-store",
  });
  if (response.status === 401 && session && currentSession() === session) {
    localStorage.removeItem(sessionKey);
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
