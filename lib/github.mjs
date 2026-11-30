import { issueStatusFields } from "./issue-status.mjs";
import {
  automationCommitsField,
  pullRequestOrigin,
  readPullRequestAutomation,
} from "./pr-origin.mjs";
import { readDependencyNotes } from "./dependency-notes.mjs";
import { snapshotPullRequest, snapshotVersion } from "./snapshot.mjs";
import { readPages } from "./github-pages.mjs";
import { githubIssueRef, validRepo } from "./repo.mjs";
export const key = (repo, number) => `${repo}#${number}`;

export function primaryIssue(refs) {
  const issue = refs?.nodes?.[0];
  return issue
    ? {
        status: "linked",
        id: key(issue.repository.nameWithOwner, issue.number),
      }
    : { status: refs ? "none" : "unknown" };
}
export function normalizeIssue(i, repo, boundary = false) {
  let dependencyNotes = {},
    dependencyNotesError = null;
  try {
    dependencyNotes = readDependencyNotes(i.body || "", repo).notes;
  } catch {
    dependencyNotesError =
      "依存理由を読み取れません。Issue本文の形式を確認してください。";
  }
  return {
    dependencyNotes,
    dependencyNotesError,
    id: key(repo, i.number),
    repo,
    number: i.number,
    title: i.title,
    url: i.url || i.html_url,
    ...issueStatusFields(i),
    boundary,
    updatedAt: i.updatedAt || i.updated_at || null,
    parent: null,
    parentKnown: false,
    dependenciesKnown: false,
    childrenKnown: false,
  };
}
const prIndex =
  "id number title url updatedAt author{login __typename} headRefOid baseRefOid state isDraft mergedAt closingIssuesReferences(first:100){nodes{number repository{nameWithOwner}} pageInfo{hasNextPage}}";
const prFields = `${prIndex} body headRefName isCrossRepository ${automationCommitsField}`;

// A full refresh always re-reads membership, status and closing references.
// Only the body-derived primary issue and complete commit provenance are reusable.
async function reconcilePRDetails(rawPRs, previous, request, readPRs) {
  const cachedPRs = new Map();
  const previousPRs = new Map(previous?.prs.map((pr) => [pr.number, pr]));
  const primaryFailures = new Set(
    previous?.problems.filter((p) => p.relation === "primary").map((p) => p.id),
  );
  const missing = [];
  for (const pr of rawPRs) {
    const old = previousPRs.get(pr.number);
    if (
      pr.updatedAt &&
      old?.updatedAt === pr.updatedAt &&
      Date.parse(pr.updatedAt) < Date.parse(previous.syncAt) - 1000 &&
      pr.headRefOid &&
      old.headSha === pr.headRefOid &&
      old.baseSha === pr.baseRefOid &&
      old.author === (pr.author?.login || "不明") &&
      old.automationKnown &&
      !primaryFailures.has(old.id)
    ) {
      cachedPRs.set(pr.number, old);
    } else missing.push(pr);
  }
  for (let i = 0; i < missing.length; i += 50) {
    const batch = missing.slice(i, i + 50);
    const result = await readPRs((selected) =>
      request("/graphql", {
        query: `query($ids:[ID!]!){nodes(ids:$ids){... on PullRequest{${selected}}}}`,
        variables: { ids: batch.map((pr) => pr.id) },
      }),
    );
    const nodes = result.data?.nodes;
    if (!Array.isArray(nodes) || nodes.length !== batch.length)
      throw new Error("Pull request details incomplete");
    for (const [index, pr] of batch.entries()) {
      if (!nodes[index]?.id || nodes[index].id !== pr.id)
        throw new Error("Pull request changed during collection");
      Object.assign(pr, nodes[index]);
    }
  }
  return cachedPRs;
}

export async function collect(
  repo,
  request,
  progress = () => {},
  options = {},
) {
  const scoped = options.openScope === true;
  const startedAt = new Date().toISOString();
  const previous = options.previous?.repo === repo ? options.previous : null;
  const incremental =
    !options.full &&
    previous?.syncAt &&
    previous.issues.every(
      (issue) => typeof issue.githubStatusKnown === "boolean",
    ) &&
    previous.prs.every((pr) => Array.isArray(pr.automationSources)) &&
    Date.now() - Date.parse(previous.fullSyncAt) < 10 * 60_000;
  // Overlap the boundary; advance it only after the entire run succeeds.
  const since = incremental ? Date.parse(previous.syncAt) - 60_000 : null;
  if (!validRepo(repo))
    throw new Error("Expected repository in owner/name format");
  const [owner, name] = repo.split("/");
  const issues = new Map(
      incremental && !scoped
        ? previous.issues.map((i) => [i.id, { ...i }])
        : [],
    ),
    prs = incremental ? previous.prs.map(snapshotPullRequest) : [],
    dependencies = incremental && !scoped ? [...previous.dependencies] : [],
    problems = incremental && !scoped ? [...previous.problems] : [];
  const statusField = "status{name category{key}}";
  const issueFields = `number title url body updatedAt state stateReason ${statusField} labels(first:100){nodes{name} pageInfo{hasNextPage}}`;
  const fields = `${issueFields} parent{number title url state stateReason ${statusField} repository{nameWithOwner}}`;
  const childFields = `${fields} repository{nameWithOwner}`;
  // The local map already reads every issue in the repository. Resolve its
  // in-scope endpoints from that list and use REST for external references.
  const dependencyFields = scoped ? issueFields : `number url ${statusField}`;
  const blockedBy = `blockedBy(first:8){nodes{${dependencyFields}} pageInfo{hasNextPage}}`;
  const sameScope =
    scoped === (previous?.scopeMode === "open-and-closed-children");
  const connectionCursors = {
    ...(sameScope ? previous?.connectionCursors : {}),
  };
  const usePRIndex =
    !incremental &&
    previous?.prs.some((pr) => pr.headSha && pr.automationKnown) &&
    Date.now() - Date.parse(previous.prDetailsAt) < 10 * 60_000;
  let automationUnavailable = false;
  async function readPRs(read) {
    try {
      return await read(
        automationUnavailable
          ? prFields.replace(automationCommitsField, "")
          : prFields,
      );
    } catch (error) {
      if (error.code !== "ci-permission") throw error;
      automationUnavailable = true;
      return read(prFields.replace(automationCommitsField, ""));
    }
  }
  let statusUnavailable = false;
  async function readStatus(selection, fetchPage) {
    try {
      return await fetchPage(
        statusUnavailable ? selection.replaceAll(statusField, "") : selection,
      );
    } catch (error) {
      if (error.code !== "issue-status-field") throw error;
      statusUnavailable = true;
      return fetchPage(selection.replaceAll(statusField, ""));
    }
  }
  let blockedByUnavailable = false;
  async function readIssues(fetchPage) {
    const children = scoped
      ? `subIssues(first:20){nodes{${childFields}} pageInfo{hasNextPage endCursor}}`
      : "";
    const selection = `${fields} ${children}`;
    if (blockedByUnavailable) return readStatus(selection, fetchPage);
    try {
      return await readStatus(`${selection} ${blockedBy}`, fetchPage);
    } catch (error) {
      if (error.code !== "dependency-field") throw error;
      blockedByUnavailable = true;
      return readStatus(selection, fetchPage);
    }
  }
  async function connection(type, selectFields) {
    const delta = incremental && !(scoped && type === "issues");
    // A local issue page includes bodies, parents and dependencies even for
    // closed issues. Smaller pages bound its cost on the full-history path.
    const pageSize =
      type === "issues" && !scoped && !delta
        ? 50
        : delta && type === "pullRequests"
          ? 12
          : 100;
    const all = [];
    const { cursors } = await readPages(
      async (cursor) => {
        const fetchPage = (selected) =>
          request("/graphql", {
            query: `query($owner:String!,$name:String!,$cursor:String){repository(owner:$owner,name:$name){${type}(first:${pageSize},${scoped && type === "issues" ? "states:OPEN," : ""}after:$cursor,orderBy:{field:${delta ? "UPDATED_AT,direction:DESC" : "CREATED_AT,direction:ASC"}}){nodes{${selected}} pageInfo{hasNextPage endCursor}}}}`,
            variables: { owner, name, cursor },
          });
        const data = await selectFields(fetchPage);
        const page = data.data?.repository?.[type];
        if (!Array.isArray(page?.nodes))
          throw new Error("Repository unavailable or incomplete response");
        return page;
      },
      {
        concurrency: scoped && type === "issues" ? 6 : 8,
        hints: !delta ? connectionCursors[type] : [],
        stop: (page) => {
          all.push(
            ...page.nodes.filter(
              (i) => !delta || Date.parse(i.updatedAt) >= since,
            ),
          );
          progress(`Reading ${type}: ${all.length}`);
          return (
            delta && page.nodes.some((i) => Date.parse(i.updatedAt) < since)
          );
        },
      },
    );
    if (!delta) connectionCursors[type] = cursors;
    return all;
  }
  // Neither list depends on the other; do not delay issues behind PR history.
  const [rawIssues, rawPRs] = await Promise.all([
    connection("issues", readIssues),
    connection("pullRequests", (fetchPage) =>
      usePRIndex ? fetchPage(prIndex) : readPRs(fetchPage),
    ),
  ]);
  const cachedPRs = usePRIndex
    ? await reconcilePRDetails(rawPRs, previous, request, readPRs)
    : new Map();
  const externalChildren = new Set();
  if (scoped) {
    // Read children only of currently Open issues, never recurse through Closed children.
    const seen = new Set(rawIssues.map((i) => key(repo, i.number)));
    for (const parent of [...rawIssues]) {
      let page = parent.subIssues;
      if (!page) throw new Error("Sub-issues response incomplete");
      while (true) {
        for (const child of page.nodes) {
          const ownerRepo = child.repository.nameWithOwner;
          const childRepo =
            ownerRepo.toLowerCase() === repo.toLowerCase() ? repo : ownerRepo;
          const childId = key(childRepo, child.number);
          if (!seen.has(childId) && child.state === "CLOSED") {
            rawIssues.push({
              ...child,
              repository: { nameWithOwner: childRepo },
              parent: { ...parent, repository: { nameWithOwner: repo } },
            });
            seen.add(childId);
            if (childRepo !== repo) externalChildren.add(childId);
          }
        }
        if (!page.pageInfo.hasNextPage) break;
        const data = await readStatus(childFields, (selected) =>
          request("/graphql", {
            query: `query($owner:String!,$name:String!,$number:Int!,$cursor:String){repository(owner:$owner,name:$name){issue(number:$number){subIssues(first:100,after:$cursor){nodes{${selected}} pageInfo{hasNextPage endCursor}}}}}`,
            variables: {
              owner,
              name,
              number: parent.number,
              cursor: page.pageInfo.endCursor,
            },
          }),
        );
        page = data.data?.repository?.issue?.subIssues;
        if (!page) throw new Error("Sub-issues response incomplete");
      }
    }
  }
  for (const i of rawIssues) {
    const issueRepo = i.repository?.nameWithOwner || repo;
    const node = normalizeIssue(i, issueRepo, issueRepo !== repo);
    for (let n = problems.length - 1; n >= 0; n--)
      if (problems[n].id === node.id) problems.splice(n, 1);
    node.parentKnown = true;
    node.childrenKnown = !scoped || node.state === "open";
    if (i.labels.pageInfo.hasNextPage) {
      problems.push({
        id: node.id,
        relation: "labels",
        message: "Labels incomplete",
      });
    }
    if (i.parent)
      node.parent = key(i.parent.repository.nameWithOwner, i.parent.number);
    issues.set(node.id, node);
  }
  for (const i of rawIssues)
    if (i.parent) {
      const p = i.parent,
        id = key(p.repository.nameWithOwner, p.number);
      if (!issues.has(id))
        issues.set(id, normalizeIssue(p, p.repository.nameWithOwner, true));
    }
  for (const p of rawPRs) {
    for (let n = problems.length - 1; n >= 0; n--)
      if (problems[n].id === `pr:${repo}#${p.number}`) problems.splice(n, 1);

    const cached = cachedPRs.get(p.number);
    let primary = primaryIssue(p.closingIssuesReferences);
    if (!scoped && primary.status === "linked" && !issues.has(primary.id)) {
      const [r, n] = primary.id.split("#");
      try {
        const raw = await request(`/repos/${r}/issues/${n}`);
        if (raw.pull_request)
          throw new Error("Primary target is a pull request");
        issues.set(primary.id, normalizeIssue(raw, r, true));
      } catch (e) {
        if (["network", "rate-limit", "timeout", "upstream"].includes(e?.code))
          throw e;
        problems.push({
          id: `pr:${repo}#${p.number}`,
          relation: "primary",
          message: e?.message || "GitHub request failed",
        });
        primary = { status: "unknown" };
      }
    }
    const existing = prs.findIndex((pr) => pr.number === p.number);
    if (existing >= 0) prs.splice(existing, 1);
    prs.push({
      id: `pr:${repo}#${p.number}`,
      number: p.number,
      repo,
      title: p.title,
      url: p.url,
      updatedAt: p.updatedAt || null,
      author: p.author?.login || "不明",
      headSha: p.headRefOid,
      baseSha: p.baseRefOid,
      creationSource: cached ? cached.creationSource : pullRequestOrigin(p),
      ...(cached
        ? { automationSources: cached.automationSources, automationKnown: true }
        : await readPullRequestAutomation(p, repo, request)),
      primary,
      status: p.mergedAt
        ? "merged"
        : p.isDraft && p.state === "OPEN"
          ? "draft"
          : p.state.toLowerCase(),
      closes: p.closingIssuesReferences.nodes.map((i) =>
        key(i.repository.nameWithOwner, i.number),
      ),
      closesKnown: !p.closingIssuesReferences.pageInfo.hasNextPage,
    });
  }
  function snapshot(complete) {
    return {
      version: snapshotVersion,
      connectionCursors,
      prDetailsAt:
        complete && !incremental && !usePRIndex
          ? startedAt
          : previous?.prDetailsAt,
      ...(scoped ? { scopeMode: "open-and-closed-children" } : {}),
      repo,
      fetchedAt: complete
        ? new Date().toISOString()
        : previous?.fetchedAt || null,
      listUpdatedAt: startedAt,
      relationsPending: !complete,
      syncAt: complete ? startedAt : previous?.syncAt,
      fullSyncAt: complete && !incremental ? startedAt : previous?.fullSyncAt,
      demo: false,
      issues: [...issues.values()].sort(
        (a, b) => a.number - b.number || a.id.localeCompare(b.id),
      ),
      prs,
      dependencies,
      problems,
      scope: scoped
        ? "Open issues and Closed children of Open parents; referenced issues are boundary nodes"
        : "All issues and pull requests, including closed; external references are boundary nodes",
    };
  }
  // Keep old edges until each replacement is complete, including on failure.
  if ((!incremental || scoped) && previous) {
    for (const edge of previous.dependencies) {
      if (
        !issues.has(edge.source) ||
        (scoped && issues.get(edge.source).state !== "open")
      )
        continue;
      if (!issues.has(edge.target)) {
        const old = previous.issues.find((i) => i.id === edge.target);
        if (old)
          issues.set(old.id, {
            ...old,
            boundary: true,
            dependenciesKnown: false,
          });
      }
      if (issues.has(edge.target)) dependencies.push(edge);
    }
  }
  const blockedByIssue = new Map(
    rawIssues
      .filter(
        (raw) =>
          raw.blockedBy &&
          (!raw.repository || raw.repository.nameWithOwner === repo),
      )
      .map((raw) => [raw.number, raw.blockedBy]),
  );
  if (
    incremental &&
    (!scoped || previous?.scopeMode === "open-and-closed-children")
  ) {
    const previousIssues = new Map(previous.issues.map((i) => [i.id, i]));
    for (const node of issues.values()) {
      const old = previousIssues.get(node.id);
      if (
        !node.boundary &&
        (!scoped || node.state === "open") &&
        node.updatedAt &&
        !blockedByUnavailable &&
        !blockedByIssue.has(node.number) &&
        old?.updatedAt === node.updatedAt &&
        old.dependenciesKnown &&
        !dependencies.some(
          (edge) =>
            edge.source === node.id && issues.get(edge.target)?.boundary,
        )
      ) {
        node.dependenciesKnown = true;
      }
    }
  }
  await options.onPartial?.(structuredClone(snapshot(false)));
  let processed = 0;
  const queue = [...issues.values()].filter(
    (node) =>
      !node.boundary &&
      (!scoped || node.state === "open") &&
      !node.dependenciesKnown,
  );
  const total = queue.length;
  await Promise.all(
    Array.from({ length: 4 }, async () => {
      while (queue.length) {
        const node = queue.shift();
        const nextDependencies = [];
        for (let n = problems.length - 1; n >= 0; n--)
          if (
            problems[n].id === node.id &&
            problems[n].relation === "dependencies"
          )
            problems.splice(n, 1);
        try {
          const connection = blockedByIssue.get(node.number);
          const embedded =
            connection?.pageInfo?.hasNextPage === false &&
            Array.isArray(connection.nodes) &&
            connection.nodes.every((dep) =>
              scoped
                ? dep?.labels?.pageInfo?.hasNextPage === false
                : dep &&
                  dep.url ===
                    `https://github.com/${repo}/issues/${dep.number}` &&
                  issues.get(key(repo, dep.number))?.boundary === false,
            );
          for (let page = 1; ; page++) {
            const list = embedded
              ? connection.nodes
              : await request(
                  `/repos/${repo}/issues/${node.number}/dependencies/blocked_by?per_page=100&page=${page}`,
                );
            if (!Array.isArray(list))
              throw new Error("Invalid dependencies response");
            for (const dep of list) {
              const url = embedded ? dep?.url : dep?.html_url;
              const target = githubIssueRef(url);
              if (!target || target.number !== dep.number || dep.pull_request)
                throw new Error("Invalid prerequisite");
              const id = key(target.repo, dep.number);
              if (
                !issues.has(id) ||
                (issues.get(id).boundary && !externalChildren.has(id))
              )
                issues.set(id, normalizeIssue(dep, target.repo, true));
              nextDependencies.push({ source: node.id, target: id });
            }
            if (embedded || list.length < 100) break;
          }
          for (let n = dependencies.length - 1; n >= 0; n--)
            if (dependencies[n].source === node.id) dependencies.splice(n, 1);
          dependencies.push(...nextDependencies);
          node.dependenciesKnown = true;
          for (let n = problems.length - 1; n >= 0; n--)
            if (
              problems[n].id === node.id &&
              problems[n].relation === "dependencies"
            )
              problems.splice(n, 1);
        } catch (e) {
          if (
            ["network", "rate-limit", "timeout", "upstream"].includes(e?.code)
          )
            throw e;
          node.dependenciesKnown = false;
          for (const edge of nextDependencies)
            if (
              !dependencies.some(
                (d) => d.source === edge.source && d.target === edge.target,
              )
            )
              dependencies.push(edge);
          problems.push({
            id: node.id,
            relation: "dependencies",
            message: e?.message || "GitHub request failed",
          });
        }
        progress(`Reading dependencies: ${++processed}/${total}`);
      }
    }),
  );
  const referenced = new Set([
    ...externalChildren,
    ...dependencies.map((d) => d.target),
    ...[...issues.values()].map((i) => i.parent),
    ...prs
      .filter((p) => p.primary.status === "linked")
      .flatMap((p) => p.closes || []),
  ]);
  for (const [id, issue] of issues)
    if (issue.boundary && !referenced.has(id)) issues.delete(id);
  return snapshot(true);
}
