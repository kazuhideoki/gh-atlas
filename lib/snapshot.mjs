import { issueStatusFields } from "./issue-status.mjs";

export const snapshotVersion = 2;

// Cached maps remain readable offline until the next full collection.
export function readCachedSnapshot(snapshot) {
  if (snapshot?.version !== 1) return snapshot;
  for (const issue of snapshot.issues) {
    const raw = { state: issue.state, stateReason: issue.stateReason };
    if (issue.githubStatusKnown) raw.status = issue.githubStatus;
    Object.assign(issue, issueStatusFields(raw));
    delete issue.labels;
    delete issue.labelsKnown;
  }
  snapshot.problems = snapshot.problems.filter(
    (problem) => problem.relation !== "labels",
  );
  return snapshot;
}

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
