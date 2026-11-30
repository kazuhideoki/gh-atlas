import { validIssueTitle } from "../lib/issue-title.mjs";

// This adapter has no Node imports and never returns GitHub response bodies in errors.
export class GitHubError extends Error {
  constructor(code, status) {
    super(code);
    this.code = code;
    this.status = status;
  }
}

// GraphQL ignores a BOM, commas, whitespace and line comments between tokens.
const ignoredGraphqlPrefix = /^(?:[\uFEFF, \t\r\n]|#[^\r\n]*)*/;

// The PR write may have used the entire operation deadline before losing its response.
export function githubReconciliationRequest(token, repo) {
  return githubRequest(token, repo, false, fetch, Date.now() + 5000);
}

export function githubRequest(
  token,
  repo,
  writable,
  fetcher = fetch,
  deadline = Date.now() + 25000,
) {
  if (!token) throw new GitHubError("configuration");
  return async (path, body, method) => {
    if (Date.now() >= deadline) throw new GitHubError("timeout");
    // Writes stay within the fixed repository and the task-map's issue operations.
    const prefix = "/repos/" + repo + "/";
    const relative = path.startsWith(prefix) ? path.slice(prefix.length) : "";
    const graphql = path === "/graphql";
    let mutation = false;
    if (graphql) {
      if (typeof body?.query !== "string" || body.operationName != null)
        throw new GitHubError("request");
      const query = body.query.replace(ignoredGraphqlPrefix, "");
      mutation = /^mutation\b/.test(query);
      if (!mutation && !/^(?:query\b|\{)/.test(query))
        throw new GitHubError("request");
      if (mutation) {
        if (!writable) throw new GitHubError("read-only", 403);
        const operation = query
          .slice("mutation".length)
          .replace(ignoredGraphqlPrefix, "");
        const name = operation.match(/^[_A-Za-z][_0-9A-Za-z]*/)?.[0];
        if (
          !["TaskMapDraft", "TaskMapClose"].includes(name) ||
          !operation
            .slice(name.length)
            .replace(ignoredGraphqlPrefix, "")
            .startsWith("(")
        )
          throw new GitHubError("request");
      }
      // The adapter sends no operation selector. GitHub requires one for documents
      // with multiple operations, so a later definition cannot be selected.
      body = { query: body.query, variables: body.variables };
    }
    if (method && !writable) throw new GitHubError("read-only", 403);
    const createLabel =
      relative === "labels" &&
      method === "POST" &&
      body?.name === "atlas:started" &&
      body?.color === "356bc4" &&
      Object.keys(body).length === 2;
    const startLabel =
      /^issues\/[1-9]\d*\/labels$/.test(relative) &&
      method === "POST" &&
      Object.keys(body || {}).length === 1 &&
      Array.isArray(body?.labels) &&
      body.labels.length === 1 &&
      body.labels[0] === "atlas:started";
    const labelMatch = relative.match(/^issues\/[1-9]\d*\/labels\/([^/]+)$/);
    let label;
    try {
      label = labelMatch && decodeURIComponent(labelMatch[1]);
    } catch {
      throw new GitHubError("request");
    }
    const statusLabelRemoval =
      method === "DELETE" && !body && label === "atlas:started";
    const close =
      /^issues\/[1-9]\d*$/.test(relative) &&
      method === "PATCH" &&
      body?.state === "closed" &&
      body?.state_reason === "completed" &&
      Object.keys(body).length === 2;
    const comment =
      /^issues\/[1-9]\d*\/comments$/.test(relative) &&
      method === "POST" &&
      typeof body?.body === "string" &&
      body.body.trim().length > 0 &&
      body.body.length <= 60000 &&
      Object.keys(body).length === 1;
    const note =
      /^issues\/[1-9]\d*$/.test(relative) &&
      method === "PATCH" &&
      typeof body?.body === "string" &&
      Object.keys(body).length === 1;
    const title =
      /^issues\/[1-9]\d*$/.test(relative) &&
      method === "PATCH" &&
      validIssueTitle(body?.title) &&
      Object.keys(body).length === 1;
    const dependency =
      (method === "POST" &&
        /^issues\/[1-9]\d*\/dependencies\/blocked_by$/.test(relative) &&
        Number.isSafeInteger(body?.issue_id) &&
        body.issue_id > 0 &&
        Object.keys(body).length === 1) ||
      (method === "DELETE" &&
        /^issues\/[1-9]\d*\/dependencies\/blocked_by\/[1-9]\d*$/.test(
          relative,
        ) &&
        !body);
    const merge =
      /^pulls\/[1-9]\d*\/merge$/.test(relative) &&
      method === "PUT" &&
      /^[a-f0-9]{40}$/i.test(body?.sha || "") &&
      ["squash", "merge", "rebase"].includes(body?.merge_method) &&
      Object.keys(body).length === 2;
    if (
      !merge &&
      !comment &&
      !note &&
      !title &&
      !dependency &&
      !close &&
      !createLabel &&
      !startLabel &&
      !statusLabelRemoval &&
      !(graphql && !method) &&
      !(path.startsWith("/repos/") && !body && !method)
    )
      throw new GitHubError("request");
    let response;
    try {
      response = await fetcher(`https://api.github.com${path}`, {
        method: method || (body ? "POST" : "GET"),
        headers: {
          Authorization: `Bearer ${token}`,
          Accept: "application/vnd.github+json",
          "X-GitHub-Api-Version": "2022-11-28",
          "User-Agent": "gh-atlas",
          ...(body ? { "Content-Type": "application/json" } : {}),
        },
        body: body ? JSON.stringify(body) : undefined,
        signal: AbortSignal.timeout(Math.max(1, deadline - Date.now())),
        // Workers supports manual/follow. Never forward the token on redirects.
        redirect: "manual",
      });
    } catch (error) {
      if (error?.name === "TimeoutError" || Date.now() >= deadline)
        throw new GitHubError("timeout");
      // エラー本文にはヘッダー値が含まれ得るため、固定の分類だけ記録する。
      const cause = /illegal invocation/i.test(error?.message)
        ? "illegal-invocation"
        : /header|character|ByteString/i.test(error?.message)
          ? "invalid-header"
          : /AbortSignal|timeout.*function/i.test(error?.message)
            ? "unsupported-timeout"
            : /redirect/i.test(error?.message)
              ? "redirect"
              : "fetch-failed";
      console.error("task-map GitHub transport", cause);
      throw new GitHubError("network");
    }
    if (
      response.status === 429 ||
      (response.status === 403 &&
        (response.headers.get("x-ratelimit-remaining") === "0" ||
          response.headers.has("retry-after")))
    )
      throw new GitHubError("rate-limit");
    if ([401, 403, 404].includes(response.status))
      throw new GitHubError("authentication", response.status);
    if (response.status === 422) throw new GitHubError("validation", 422);
    if (!response.ok) throw new GitHubError("upstream", response.status);
    if (response.status === 204) return null;
    let data;
    try {
      data = await response.json();
    } catch (error) {
      if (error?.name === "TimeoutError" || Date.now() >= deadline)
        throw new GitHubError("timeout");
      throw new GitHubError("upstream");
    }
    if (data.errors?.length) {
      if (data.errors.some((e) => e.type === "RATE_LIMITED"))
        throw new GitHubError("rate-limit");
      const missingStatus = (e) =>
        e.extensions?.code === "undefinedField" &&
        e.extensions.typeName === "Issue" &&
        e.extensions.fieldName === "status";
      const blockedByError = (e) =>
        e.path?.at(-1) === "blockedBy" ||
        e.extensions?.fieldName === "blockedBy";
      if (data.errors.every((e) => missingStatus(e) || blockedByError(e)))
        throw new GitHubError(
          data.errors.some(missingStatus)
            ? "issue-status-field"
            : "dependency-field",
        );
      if (
        data.errors.every(
          (e) =>
            e.type === "FORBIDDEN" &&
            e.path?.some((p) => ["commits", "automationCommits"].includes(p)),
        )
      )
        throw new GitHubError("ci-permission", 403);
      if (data.errors.some((e) => e.type === "FORBIDDEN") && mutation)
        throw new GitHubError("pull-request-permission", 403);
      // Classify fields, never log response messages, headers or credentials.
      console.error(
        "task-map GitHub GraphQL fields",
        JSON.stringify(
          data.errors.map((e) => ({
            type: e.type || "unknown",
            path: e.path || [],
          })),
        ),
      );
      throw new GitHubError("incomplete");
    }
    return data;
  };
}
