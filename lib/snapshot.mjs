export const snapshotVersion = 1;

const pullRequestFields = [
  "id",
  "number",
  "repo",
  "title",
  "url",
  "updatedAt",
  "author",
  "headSha",
  "baseSha",
  "creationSource",
  "automationSources",
  "automationKnown",
  "primary",
  "status",
  "closes",
  "closesKnown",
];

export function snapshotPullRequest(pr) {
  const summary = {};
  for (const field of pullRequestFields)
    if (Object.hasOwn(pr, field)) summary[field] = pr[field];
  return summary;
}
