import { readCachedSnapshot } from "../lib/snapshot.mjs";
const prefix = "gh-atlas-repository:v1:";

function cacheKey(repo, kind) {
  return `${prefix}${repo.toLowerCase()}:${kind}`;
}

export function readRepositoryCache(repo, kind) {
  try {
    const data = JSON.parse(sessionStorage.getItem(cacheKey(repo, kind)));
    if (data?.repo !== repo) return null;
    return kind === "snapshot" ? readCachedSnapshot(data) : data;
  } catch {
    return null;
  }
}

export function writeRepositoryCache(repo, kind, data) {
  try {
    const key = cacheKey(repo, kind);
    if (data === null) {
      sessionStorage.removeItem(key);
    } else if (data.repo === repo) {
      const serialized = JSON.stringify(data);
      if (sessionStorage.getItem(key) !== serialized)
        sessionStorage.setItem(key, serialized);
    }
  } catch {
    // Storage limits and browser settings must not interrupt live updates.
  }
}

export function clearRepositoryCache(repo) {
  try {
    const scope = repo ? `${prefix}${repo.toLowerCase()}:` : prefix;
    for (let index = sessionStorage.length - 1; index >= 0; index--) {
      const key = sessionStorage.key(index);
      if (key?.startsWith(scope)) sessionStorage.removeItem(key);
    }
  } catch {
    // The cache is optional.
  }
}
