const repoPattern = /^[\w-]+\/[\w.-]+$/;

export function validRepo(value) {
  return (
    typeof value === "string" &&
    repoPattern.test(value) &&
    !/\/\.{1,2}$/.test(value)
  );
}

export function normalizeRepo(value) {
  const repo = typeof value === "string" ? value.trim() : "";
  return validRepo(repo) ? repo : null;
}

export function githubIssueRef(url) {
  const match =
    typeof url === "string" &&
    url.match(/^https:\/\/github\.com\/([^/]+\/[^/]+)\/issues\/(\d+)$/);
  if (!match || !validRepo(match[1])) return null;
  const number = Number(match[2]);
  return Number.isSafeInteger(number) && number > 0
    ? { repo: match[1], number }
    : null;
}
