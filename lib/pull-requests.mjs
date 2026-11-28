// Shared by the local server and the owner-only Sites Worker.
export const mergeMethods = {
  squash: "Squash",
  merge: "Merge commit",
  rebase: "Rebase",
};
const shaPattern = /^[a-f0-9]{40}$/i;
import {
  automationCommitsField,
  pullRequestOrigin,
  readPullRequestAutomation,
} from "./pr-origin.mjs";
import { primaryIssue } from "./github.mjs";
import { closePullRequest, validCloseInput } from "./pr-close.mjs";
import { changeDraft, validDraftInput } from "./pr-draft.mjs";
import { PullRequestError } from "./pr-errors.mjs";
export { PullRequestError } from "./pr-errors.mjs";
const fields = `id number title url body bodyText updatedAt state isDraft mergedAt author{login __typename}
  isCrossRepository headRefName headRefOid baseRefName baseRefOid mergeable mergeStateStatus reviewDecision
  additions deletions changedFiles
  ${automationCommitsField}
  commits(last:1){nodes{commit{statusCheckRollup{state}}}}
  reviewThreads(first:100){nodes{isResolved} pageInfo{hasNextPage endCursor}}
  closingIssuesReferences(first:100){nodes{number repository{nameWithOwner}} pageInfo{hasNextPage}}`;
const repositoryFields =
  "viewerPermission mergeCommitAllowed squashMergeAllowed rebaseMergeAllowed";

function normalize(p, repo) {
  return {
    id: `pr:${repo}#${p.number}`,
    nodeId: p.id,
    primary: primaryIssue(p.closingIssuesReferences),
    repo,
    number: p.number,
    title: p.title,
    url: p.url,
    body: p.body ?? p.bodyText ?? "",
    updatedAt: p.updatedAt,
    author: p.author?.login || "不明",
    creationSource: pullRequestOrigin(p, repo),
    status: p.mergedAt
      ? "merged"
      : p.isDraft && p.state === "OPEN"
        ? "draft"
        : p.state.toLowerCase(),
    headRef: p.headRefName,
    headSha: p.headRefOid,
    baseRef: p.baseRefName,
    baseSha: p.baseRefOid,
    mergeable: p.mergeable,
    mergeState: p.mergeStateStatus,
    reviewDecision: p.reviewDecision,
    ci: p.commits?.nodes?.[0]?.commit
      ? p.commits.nodes[0].commit.statusCheckRollup?.state || "NONE"
      : "UNKNOWN",
    unresolved:
      p.reviewThreads?.nodes.filter((t) => !t.isResolved).length ?? null,
    threadsKnown: Boolean(
      p.reviewThreads && !p.reviewThreads.pageInfo.hasNextPage,
    ),
    additions: p.additions,
    deletions: p.deletions,
    changedFiles: p.changedFiles,
    closes:
      p.closingIssuesReferences?.nodes.map(
        (i) => `${i.repository.nameWithOwner}#${i.number}`,
      ) || [],
    closesKnown: Boolean(
      p.closingIssuesReferences &&
      !p.closingIssuesReferences.pageInfo.hasNextPage,
    ),
  };
}
function access(repository) {
  return {
    canMerge: ["ADMIN", "MAINTAIN", "WRITE"].includes(
      repository.viewerPermission,
    ),
    canClose: ["ADMIN", "MAINTAIN", "WRITE"].includes(
      repository.viewerPermission,
    ),
    canChangeDraft: ["ADMIN", "MAINTAIN", "WRITE"].includes(
      repository.viewerPermission,
    ),
    methods: [
      repository.squashMergeAllowed && "squash",
      repository.mergeCommitAllowed && "merge",
      repository.rebaseMergeAllowed && "rebase",
    ].filter(Boolean),
  };
}
export function mergeBlockReason(pr, permissions) {
  if (!pr) return "PR情報を取得してください。";
  if (pr.status === "draft")
    return "Draftです。Openに切り替えてからマージできます。";
  if (pr.status !== "open")
    return pr.status === "merged" ? "マージ済みです。" : "Closedです。";
  if (!permissions?.canMerge) return "マージ権限がありません。";
  if (!permissions.methods?.length) return "利用できるマージ方法がありません。";
  if (pr.mergeable === "CONFLICTING") return "コンフリクトを解消してください。";
  if (pr.mergeable !== "MERGEABLE")
    return "マージ可否をGitHubが確認中です。再取得してください。";
  if (["FAILURE", "ERROR"].includes(pr.ci)) return "CIが失敗しています。";
  if (["PENDING", "EXPECTED"].includes(pr.ci))
    return "CIの完了を待っています。";
  if (!["SUCCESS", "NONE"].includes(pr.ci))
    return "CI情報が未取得です。GitHub認証の権限を確認してください。";
  if (pr.reviewDecision === "CHANGES_REQUESTED")
    return "変更リクエストが残っています。";
  if (pr.reviewDecision === "REVIEW_REQUIRED")
    return "必要なレビューを待っています。";
  if (!["CLEAN", "HAS_HOOKS"].includes(pr.mergeState))
    return (
      {
        BLOCKED: "GitHubのマージ条件を満たしていません。",
        BEHIND: "ベースブランチの変更を取り込んでください。",
        UNSTABLE: "チェックを確認してください。",
        DIRTY: "コンフリクトを解消してください。",
      }[pr.mergeState] || "マージ可否が未確認です。再取得してください。"
    );
  if (!shaPattern.test(pr.headSha || "") || !shaPattern.test(pr.baseSha || ""))
    return "コミット情報が未確認です。";
  return "";
}
export function validMergeInput(input) {
  return (
    input &&
    shaPattern.test(input.headSha || "") &&
    shaPattern.test(input.baseSha || "") &&
    Object.hasOwn(mergeMethods, input.method) &&
    Object.keys(input).every((k) =>
      ["headSha", "baseSha", "method"].includes(k),
    )
  );
}

export function createPullRequestService(request, repo) {
  const [owner, name] = repo.split("/");
  let ciUnavailable = false;
  const warning = () =>
    ciUnavailable
      ? "CI情報を取得する権限がありません。GitHub認証のContents・Checks・Commit statusesの権限を確認してください。PR・レビュー情報は表示しています。"
      : "";
  // Avoid unused-variable validation in GraphQL while keeping a single request boundary.
  const graphql = async (selection, variables = {}) => {
    const declarations = Object.keys(variables)
      .map((k) => `$${k}:${k === "number" ? "Int!" : "String"}`)
      .join(",");
    const withoutCi = selection
      .replace(automationCommitsField, "")
      .replace("commits(last:1){nodes{commit{statusCheckRollup{state}}}}", "");
    let result;
    const payload = (selected) => ({
      query: `query($owner:String!,$name:String!${declarations ? "," + declarations : ""}){repository(owner:$owner,name:$name){${repositoryFields} ${selected}}}`,
      variables: { owner, name, ...variables },
    });
    const execute = (selected) => request("/graphql", payload(selected));
    try {
      result = await execute(ciUnavailable ? withoutCi : selection);
    } catch (error) {
      if (error.code !== "ci-permission" || withoutCi === selection)
        throw error;
      ciUnavailable = true;
      result = await execute(withoutCi);
    }
    if (!result.data?.repository)
      throw new PullRequestError("PR情報を取得できません。", 502);
    return result.data.repository;
  };
  async function list() {
    let cursor = null,
      repository,
      prs = [];
    do {
      repository = await graphql(
        `pullRequests(first:50,states:OPEN,after:$cursor,orderBy:{field:UPDATED_AT,direction:DESC}){nodes{${fields}} pageInfo{hasNextPage endCursor}}`,
        { cursor },
      );
      const page = repository.pullRequests;
      prs.push(
        ...(await Promise.all(
          page.nodes.map(async (p) => ({
            ...normalize(p, repo),
            ...(await readPullRequestAutomation(p, repo, request)),
          })),
        )),
      );
      cursor = page.pageInfo.hasNextPage ? page.pageInfo.endCursor : null;
    } while (cursor);
    return {
      prs,
      permissions: access(repository),
      warning: warning(),
      checkedAt: new Date().toISOString(),
    };
  }
  async function read(number) {
    const repository = await graphql(
      `pullRequest(number:$number){${fields} reviews(last:20){nodes{author{login} state body bodyText url submittedAt} pageInfo{hasPreviousPage}}}`,
      { number },
    );
    const raw = repository.pullRequest;
    if (!raw) throw new PullRequestError("PRが見つかりません。", 404);
    const pr = {
      ...normalize(raw, repo),
      ...(await readPullRequestAutomation(raw, repo, request)),
    };
    let page = raw.reviewThreads;
    while (page?.pageInfo.hasNextPage) {
      const more = await graphql(
        `pullRequest(number:$number){reviewThreads(first:100,after:$cursor){nodes{isResolved} pageInfo{hasNextPage endCursor}}}`,
        { number, cursor: page.pageInfo.endCursor },
      );
      page = more.pullRequest.reviewThreads;
      pr.unresolved += page.nodes.filter((t) => !t.isResolved).length;
    }
    pr.threadsKnown = true;
    pr.reviews = raw.reviews.nodes.map((review) => ({
      ...review,
      body: review.body ?? review.bodyText ?? "",
    }));
    pr.moreReviews = raw.reviews.pageInfo.hasPreviousPage;
    return {
      pr,
      permissions: access(repository),
      warning: warning(),
      checkedAt: new Date().toISOString(),
    };
  }
  async function merge(number, input) {
    if (!validMergeInput(input))
      throw new PullRequestError(
        "マージ方法とコミットを確認してください。",
        400,
      );
    const current = await read(number);
    if (
      current.pr.headSha !== input.headSha ||
      current.pr.baseSha !== input.baseSha
    )
      throw new PullRequestError(
        "確認後にコミットが更新されました。最新の内容を再確認してください。",
      );
    const reason = mergeBlockReason(current.pr, current.permissions);
    if (reason) throw new PullRequestError(reason);
    if (!current.permissions.methods.includes(input.method))
      throw new PullRequestError("このマージ方法は利用できません。");
    let result;
    try {
      result = await request(
        `/repos/${repo}/pulls/${number}/merge`,
        { sha: input.headSha, merge_method: input.method },
        "PUT",
      );
    } catch (error) {
      if ([401, 403].includes(error.status))
        throw new PullRequestError(
          "マージ権限を確認してください。SitesではContentsの書き込み権限が必要です。",
          403,
        );
      if ([405, 409, 422].includes(error.status))
        throw new PullRequestError(
          "GitHubがマージを拒否しました。最新のコミット・CI・レビュー・ブランチルールを確認してください。",
        );
      // A transport error may occur after GitHub committed the merge. Never retry automatically.
      try {
        const latest = await read(number);
        if (
          latest.pr.status === "merged" &&
          latest.pr.headSha === input.headSha
        )
          return latest;
      } catch {
        /* Keep the uncertain result explicit. */
      }
      throw new PullRequestError(
        "マージ結果を確認できません。GitHubで状態を確認し、最新情報を再取得してください。",
        502,
        true,
      );
    }
    if (!result?.merged)
      throw new PullRequestError(
        "GitHubでマージが完了しませんでした。最新の状態を確認してください。",
      );
    return {
      ...current,
      pr: { ...current.pr, status: "merged" },
      checkedAt: new Date().toISOString(),
    };
  }
  return {
    list,
    read,
    merge,
    setDraft: (number, input) => changeDraft(request, read, number, input),
    close: (number, input) => closePullRequest(request, read, number, input),
  };
}

export function applyMergedPullRequest(snapshot, pr) {
  return snapshot
    ? {
        ...snapshot,
        prs: snapshot.prs.some(
          (p) => p.number === pr.number && p.repo === pr.repo,
        )
          ? snapshot.prs.map((p) =>
              p.number === pr.number && p.repo === pr.repo
                ? { ...p, ...pr }
                : p,
            )
          : [...snapshot.prs, pr],
      }
    : snapshot;
}

// A newer active list can establish Reopen even after the detail was dismissed.
export function historicalPrDetail(detail, summary) {
  if (!detail?.pr || !["closed", "merged"].includes(detail.pr.status))
    return null;
  const active = summary?.prs.some(
    (pr) =>
      pr.number === detail.pr.number && ["open", "draft"].includes(pr.status),
  );
  return !active ||
    Date.parse(detail.checkedAt) >= Date.parse(summary.checkedAt)
    ? detail.pr
    : null;
}

// Identical HTTP/CSRF/input contract for both hosting environments.
export async function pullRequestApi(
  request,
  service,
  runMutation = (operation) => operation(),
) {
  const path = new URL(request.url).pathname;
  const match = path.match(
    /^\/api\/pulls\/([1-9]\d*)(\/(?:merge|draft|close))?$/,
  );
  const json = (body, status = 200) =>
    Response.json(body, {
      status,
      headers: { "Cache-Control": "private, no-store" },
    });
  if (path !== "/api/pulls" && !match) return json({ error: "Not found" }, 404);
  const mutation = Boolean(match?.[2]);
  const action = match?.[2]?.slice(1);
  const validators = {
    draft: validDraftInput,
    close: validCloseInput,
    merge: validMergeInput,
  };
  if (request.method !== (mutation ? "POST" : "GET"))
    return json({ error: "Method not allowed" }, 405);
  const origin = request.headers.get("origin");
  if (
    mutation &&
    (request.headers.get("x-task-map") !== action ||
      (origin && origin !== new URL(request.url).origin) ||
      request.headers.get("sec-fetch-site") === "cross-site")
  )
    return json({ error: "Forbidden" }, 403);
  if (!service)
    return json(
      { error: "PR操作を利用できません。GitHub認証を確認してください。" },
      503,
    );
  if (match && !Number.isSafeInteger(Number(match[1])))
    return json({ error: "Invalid PR" }, 400);
  try {
    if (!mutation)
      return json(
        await (match ? service.read(Number(match[1])) : service.list()),
      );
    let input;
    const reader = request.body?.getReader();
    if (!reader) return json({ error: "入力を確認してください。" }, 400);
    let body = "";
    const decoder = new TextDecoder();
    for (;;) {
      const { done, value } = await reader.read();
      if (done) break;
      body += decoder.decode(value, { stream: true });
      if (body.length > 2048) {
        await reader.cancel();
        return json({ error: "入力が長すぎます。" }, 400);
      }
    }
    try {
      input = JSON.parse(body);
    } catch {
      return json({ error: "入力を確認してください。" }, 400);
    }
    if (!validators[action](input))
      return json(
        {
          error:
            action !== "merge"
              ? "変更する状態とコミットを確認してください。"
              : "マージ方法とコミットを確認してください。",
        },
        400,
      );
    return json(
      await runMutation(() =>
        service[action === "draft" ? "setDraft" : action](
          Number(match[1]),
          input,
        ),
      ),
    );
  } catch (error) {
    return json(
      {
        error:
          error instanceof PullRequestError
            ? error.message
            : "PR情報を取得できません。認証・権限・接続を確認し、再取得してください。",
        uncertain: Boolean(error.uncertain),
      },
      error instanceof PullRequestError ? error.status : 502,
    );
  }
}
