import { JsonBodyError, readJsonBody } from "../lib/json-body.mjs";
import { setIssueStatus, IssueStatusError } from "../lib/set-issue-status.mjs";
import {
  IssueTitleConflict,
  renameIssue,
  validIssueTitleInput,
  withIssueTitle,
} from "../lib/issue-title.mjs";
import {
  completeIssue,
  closeErrorMessage,
  validCloseInput,
} from "../lib/issue-close.mjs";
import {
  DependencyError,
  validateDependency,
  editDependency,
} from "../lib/dependency-edit.mjs";
import { LayoutStore, layoutApi } from "../lib/layout.mjs";
import {
  issueStatusFields,
  openStatusCategories,
} from "../lib/issue-status.mjs";
import { readCachedSnapshot } from "../lib/snapshot.mjs";
import { collect } from "../lib/github.mjs";
import {
  githubReconciliationRequest,
  githubRequest,
  GitHubError,
} from "./github.js";
import { json } from "./http.js";
import {
  createPullRequestService,
  pullRequestApi,
  applyMergedPullRequest,
  PullRequestError,
} from "../lib/pull-requests.mjs";

const WRITE_BODY_LIMIT = 8192;
// JSON Unicode escapes can take six bytes per character in a 60,000-unit comment.
const CLOSE_BODY_LIMIT = 360000 + WRITE_BODY_LIMIT;
const LEASE_MS = 90000;
const REFRESH_LEASE_PREFIX = "refresh:";
const WRITE_LEASE_PREFIX = "write:";
export const REFRESH_INTERVAL_MS = 30000;
export const REFRESH_MIN_INTERVAL_MS = 5000;
const messages = {
  configuration: "稼働用GitHub認証が未設定です。",
  authentication:
    "GitHub認証またはリポジトリの読み取り権限を確認してください。",
  "rate-limit": "GitHubの取得制限に達しました。時間を置いて更新してください。",
  network: "GitHubへ接続できません。時間を置いて更新してください。",
  timeout: "取得が時間内に完了しませんでした。再度更新してください。",
  incomplete: "GitHubの応答が不完全です。",
  upstream: "GitHubの取得に失敗しました。",
  storage: "保存領域を利用できません。",
};
function rejectsAction(request, action) {
  const origin = request.headers.get("origin");
  return (
    request.headers.get("x-task-map") !== action ||
    (origin && origin !== new URL(request.url).origin) ||
    request.headers.get("sec-fetch-site") === "cross-site"
  );
}

function patchIssue(snapshot, id, fields) {
  return {
    ...snapshot,
    issues: snapshot.issues.map((issue) =>
      issue.id === id ? { ...issue, ...fields } : issue,
    ),
  };
}

export class SnapshotStore {
  constructor(db, repo) {
    this.repo = repo;
    this.db = db;
  }
  async read() {
    return this.db
      .prepare("SELECT * FROM task_map_cache WHERE repo = ?")
      .bind(this.repo)
      .first();
  }
  async ensureRow() {
    await this.db
      .prepare("INSERT OR IGNORE INTO task_map_cache (repo) VALUES (?)")
      .bind(this.repo)
      .run();
  }
  async acquire(now, lease, cooldown = REFRESH_MIN_INTERVAL_MS) {
    await this.ensureRow();
    // One conditional SQL update serializes competing isolates, tabs and devices.
    return this.db
      .prepare(
        `UPDATE task_map_cache SET lease = ?, lease_until = ?, last_attempt = ?, error = ''
      WHERE repo = ? AND lease_until <= ? AND last_attempt <= ? RETURNING repo`,
      )
      .bind(lease, now + LEASE_MS, now, this.repo, now, now - cooldown)
      .first();
  }
  async acquireWrite(now, lease) {
    await this.ensureRow();
    // Replacing the token fences out both partial and final refresh results.
    // Keep writes exclusive across isolates and make the interrupted refresh due again.
    return this.db
      .prepare(
        `UPDATE task_map_cache
      SET last_attempt = CASE WHEN lease GLOB ? AND lease_until > ? THEN 0 ELSE last_attempt END,
          lease = ?, lease_until = ?
      WHERE repo = ? AND (lease_until <= ? OR lease GLOB ?) RETURNING repo`,
      )
      .bind(
        `${REFRESH_LEASE_PREFIX}*`,
        now,
        lease,
        now + LEASE_MS,
        this.repo,
        now,
        `${REFRESH_LEASE_PREFIX}*`,
      )
      .first();
  }
  async publish(lease, snapshot) {
    await this.db
      .prepare(
        `UPDATE task_map_cache SET snapshot = ? WHERE repo = ? AND lease = ?`,
      )
      .bind(JSON.stringify(snapshot), this.repo, lease)
      .run();
  }
  async finish(lease, snapshot, error) {
    // An expired worker can never overwrite a newer lease/result.
    return this.db
      .prepare(
        `UPDATE task_map_cache SET snapshot = COALESCE(?, snapshot), error = COALESCE(?, error), lease = '', lease_until = 0
      WHERE repo = ? AND lease = ?`,
      )
      .bind(snapshot ? JSON.stringify(snapshot) : null, error, this.repo, lease)
      .run();
  }
}
export function createApi({
  repo,
  store,
  refresh,
  closeIssue,
  changeStatus,
  changeTitle,
  changeDependency,
  pullRequests,
  now = Date.now,
  uuid = () => crypto.randomUUID(),
}) {
  const readSnapshot = async () => {
    const row = await store.read();
    return row?.snapshot ? readCachedSnapshot(JSON.parse(row.snapshot)) : null;
  };
  const addWarning = (result, warning) => {
    result.warning = [result.warning, warning].filter(Boolean).join(" ");
  };
  const withWrite = async (
    operation,
    snapshotFor = (result) => result.snapshot,
  ) => {
    const lease = `${WRITE_LEASE_PREFIX}${uuid()}`;
    if (!(await store.acquireWrite(now(), lease))) return null;
    let result;
    try {
      result = await operation();
      if (result instanceof Response) return result;
      try {
        const snapshot = await snapshotFor(result);
        result.snapshot = snapshot;
        if (snapshot) await store.publish(lease, snapshot);
      } catch {
        console.error("gh-atlas write snapshot save failed");
        if (!result.error)
          addWarning(
            result,
            "GitHubでの操作は完了しましたが、表示用の保存に失敗しました。再取得してください。",
          );
      }
      return result;
    } finally {
      try {
        await store.finish(lease, null, null);
      } catch {
        console.error("gh-atlas write lease release failed");
        if (result && !(result instanceof Response) && !result.error)
          addWarning(
            result,
            "GitHubでの操作は完了しましたが、更新処理の終了を確認できません。少し待って再取得してください。",
          );
      }
    }
  };
  const write = async (operation) => {
    const result = await withWrite(operation);
    if (result instanceof Response) return result;
    if (!result)
      return json(
        { error: "更新処理中です。少し待ってから再実行してください。" },
        409,
      );
    return json(result, result.error ? 502 : 200);
  };
  const issueActions = {
    title: {
      available: changeTitle,
      unavailable: "タイトル編集は利用できません。",
      invalid: "タイトルの入力を確認してください。",
      validate: validIssueTitleInput,
      update: async (snapshot, issue, input) =>
        withIssueTitle(
          snapshot,
          issue.id,
          await changeTitle(issue.number, input),
        ),
      failure: () =>
        "タイトルの変更を確認できませんでした。GitHubの権限と現在のタイトルを確認してください。",
    },
    status: {
      available: changeStatus,
      unavailable: "着手状態の変更は利用できません。",
      requiresOpen: "OpenのIssueだけ着手状態を変更できます。",
      validate: (input) =>
        typeof input?.status === "string" &&
        Object.hasOwn(openStatusCategories, input.status),
      update: async (snapshot, issue, input) => {
        const result = await changeStatus(issue.number, input.status);
        if (
          result.state.toLowerCase() !== "open" ||
          result.status?.name !== input.status
        )
          throw new Error("Issue status not confirmed");
        return patchIssue(snapshot, issue.id, issueStatusFields(result));
      },
      failure: (error) =>
        error instanceof IssueStatusError
          ? error.message
          : error?.status === 403
            ? "Issue ステータスの変更権限を確認してください。"
            : messages[error?.code] ||
              "ステータスを変更できませんでした。GitHub の権限・利用可能なステータスと現在の状態を確認してください。",
    },
    close: {
      available: closeIssue,
      unavailable: "Close操作は利用できません。",
      requiresOpen: "OpenのIssueだけCloseできます。",
      validate: validCloseInput,
      update: async (snapshot, issue, input) => {
        const result = await closeIssue(issue.number, input.comment);
        if (result.state !== "closed" || result.state_reason !== "completed")
          throw new Error("Close not confirmed");
        return patchIssue(snapshot, issue.id, issueStatusFields(result));
      },
      failure: closeErrorMessage,
    },
  };

  return async (request, ctx) => {
    const { pathname: path, searchParams } = new URL(request.url);
    const pullRoute = path === "/api/pulls" || path.startsWith("/api/pulls/");
    const issueMatch = path.match(
      /^\/api\/issues\/([1-9]\d*)\/(status|title|close)$/,
    );
    if (
      !pullRoute &&
      path !== "/api/snapshot" &&
      path !== "/api/refresh" &&
      !issueMatch &&
      path !== "/api/dependencies"
    )
      return json({ error: "Not found" }, 404);
    if (
      !pullRoute &&
      request.method !== (path === "/api/snapshot" ? "GET" : "POST")
    )
      return json({ error: "Method not allowed" }, 405);
    try {
      if (pullRoute) {
        return await pullRequestApi(
          request,
          pullRequests,
          async (operation) => {
            const result = await withWrite(operation, async ({ pr }) => {
              const snapshot = await readSnapshot();
              return snapshot ? applyMergedPullRequest(snapshot, pr) : null;
            });
            if (!result)
              throw new PullRequestError(
                "更新処理中です。少し待って再実行してください。",
              );
            return result;
          },
        );
      }
      if (issueMatch) {
        const number = Number(issueMatch[1]);
        const action = issueMatch[2];
        const spec = issueActions[action];
        if (rejectsAction(request, action))
          return json({ error: "Forbidden" }, 403);
        if (!spec.available) return json({ error: spec.unavailable }, 405);
        if (!Number.isSafeInteger(number))
          return json({ error: "Invalid issue" }, 400);
        const input = await readJsonBody(
          request,
          action === "close" ? CLOSE_BODY_LIMIT : WRITE_BODY_LIMIT,
          {
            empty: action === "close" ? { comment: "" } : undefined,
          },
        );
        if (!spec.validate(input))
          return json(
            { error: spec.invalid ?? "入力を確認してください。" },
            400,
          );

        return await write(async () => {
          try {
            const snapshot = await readSnapshot();
            const issue = snapshot?.issues.find(
              (i) => i.repo === repo && i.number === number && !i.boundary,
            );
            if (!issue)
              return json({ error: "対象Issueが見つかりません。" }, 404);
            if (spec.requiresOpen && issue.state !== "open")
              return json({ error: spec.requiresOpen }, 409);
            return { snapshot: await spec.update(snapshot, issue, input) };
          } catch (error) {
            if (error instanceof IssueTitleConflict)
              return json({ error: error.message }, 409);
            return json({ error: spec.failure(error) }, 502);
          }
        });
      }
      if (path === "/api/dependencies") {
        if (rejectsAction(request, "dependency"))
          return json({ error: "Forbidden" }, 403);
        if (!changeDependency)
          return json({ error: "依存編集は利用できません。" }, 405);
        const input = await readJsonBody(request, WRITE_BODY_LIMIT);
        return await write(async () => {
          let snapshot;
          try {
            snapshot = await readSnapshot();
            validateDependency(snapshot, input, { deferGraphCheck: true });
            return { snapshot: await changeDependency(snapshot, input) };
          } catch (error) {
            if (error instanceof DependencyError)
              return json({ error: error.message }, 409);
            console.error(
              "gh-atlas dependency save",
              error instanceof GitHubError ? error.code : "unexpected",
              error instanceof GitHubError ? error.status || 0 : 0,
            );
            if (snapshot && input) {
              snapshot = patchIssue(snapshot, input.source, {
                dependenciesKnown: false,
                ...(input.action === "note"
                  ? {
                      dependencyNotesError:
                        "依存理由の保存を確認できません。更新してください。",
                    }
                  : {}),
              });
            }
            return {
              error:
                error instanceof GitHubError && error.code === "authentication"
                  ? "GitHubに依存関係の保存を拒否されました。SitesのGitHub認証に、このリポジトリのIssues書き込み権限があるか確認してください。"
                  : error instanceof GitHubError && error.code === "validation"
                    ? "GitHubがこの依存関係を受け付けませんでした。登録済み・循環などの制約をGitHubで確認してください。"
                    : "依存関係の保存を確認できませんでした。更新してGitHubの状態を確認してください。",
              snapshot,
            };
          }
        });
      }
      if (path === "/api/refresh") {
        const automatic = searchParams.get("automatic") === "1";
        const resume = automatic && searchParams.get("resume") === "1";
        if (rejectsAction(request, "refresh"))
          return json({ error: "Forbidden" }, 403);
        const lease = `${REFRESH_LEASE_PREFIX}${uuid()}`;
        const cooldown =
          automatic && !resume ? REFRESH_INTERVAL_MS : REFRESH_MIN_INTERVAL_MS;
        if (!(await store.acquire(now(), lease, cooldown)))
          return json(
            {
              working: false,
              error:
                "取得中、または前回の更新開始から必要な間隔が経過していません。",
            },
            409,
          );
        ctx.waitUntil(
          (async () => {
            try {
              const row = await store.read();
              if (row?.lease !== lease) return;
              const previous = row?.snapshot
                ? readCachedSnapshot(JSON.parse(row.snapshot))
                : null;
              const next = await refresh({
                previous,
                full: !automatic,
                onPartial: previous
                  ? undefined
                  : (next) => store.publish(lease, next),
              });
              await store.finish(lease, next, "");
            } catch (error) {
              const code = error?.code;
              try {
                await store.finish(
                  lease,
                  null,
                  typeof code === "string" && Object.hasOwn(messages, code)
                    ? code
                    : "upstream",
                );
              } catch {
                console.error("gh-atlas refresh lease release failed");
              }
            }
          })(),
        );
        return json({ working: true }, 202);
      }
      const row = (await store.read()) || {
        snapshot: null,
        lease_until: 0,
        error: "",
      };
      const locked = row.lease_until > now();
      const writeLease = row.lease?.startsWith(WRITE_LEASE_PREFIX);
      const working = locked && !writeLease;
      const closing = locked && Boolean(writeLease);
      const errorCode =
        row.error ||
        (row.lease_until && !locked && !writeLease ? "timeout" : "");
      const autoRefreshAfterMs = Math.max(
        0,
        (row.last_attempt || 0) + REFRESH_INTERVAL_MS - now(),
      );
      return json({
        repo: repo,
        snapshot: row.snapshot
          ? readCachedSnapshot(JSON.parse(row.snapshot))
          : null,
        working,
        progress: working ? "GitHubから課題・PR・依存を取得しています" : "",
        error: errorCode
          ? `${messages[errorCode] || messages.upstream} 前回の取得結果を保持しています。`
          : "",
        errorCode,
        hosted: true,
        refreshAvailableAt: (row.last_attempt || 0) + REFRESH_MIN_INTERVAL_MS,
        resumeRefreshAfterMs: Math.max(
          0,
          (row.last_attempt || 0) + REFRESH_MIN_INTERVAL_MS - now(),
        ),
        autoRefreshAfterMs,
        canEditDependencies: Boolean(changeDependency),
        canClose: Boolean(closeIssue),
        canChangeStatus: Boolean(changeStatus),
        canChangeTitle: Boolean(changeTitle),
        closing,
        // Wake at the cooldown boundary instead of adding another idle poll.
        pollAfterMs:
          working || closing
            ? 500
            : autoRefreshAfterMs > 0
              ? Math.min(30000, Math.max(1000, autoRefreshAfterMs))
              : 30000,
      });
    } catch (error) {
      if (error instanceof JsonBodyError)
        return json({ error: error.message }, error.status);
      return json({ error: messages.storage }, 503);
    }
  };
}

export function handleApi(
  request,
  env,
  ctx,
  repo,
  token,
  writable,
  registrationId,
) {
  if (new URL(request.url).pathname === "/api/layout")
    return layoutApi(request, new LayoutStore(env.DB, repo, registrationId));
  return createApi({
    repo,
    store: new SnapshotStore(env.DB, repo),
    pullRequests: token
      ? createPullRequestService(
          githubRequest(token, repo, writable),
          repo,
          () => githubReconciliationRequest(token, repo),
        )
      : undefined,
    changeDependency: writable
      ? (snapshot, input) =>
          editDependency(snapshot, input, githubRequest(token, repo, writable))
      : undefined,
    changeStatus: writable
      ? (number, status) =>
          setIssueStatus(
            githubRequest(token, repo, writable),
            repo,
            number,
            status,
          )
      : undefined,
    changeTitle: writable
      ? (number, input) =>
          renameIssue(githubRequest(token, repo, writable), repo, number, input)
      : undefined,
    closeIssue: writable
      ? async (number, comment) => {
          const request = githubRequest(token, repo, writable);
          const path = `/repos/${repo}/issues/${number}`;
          const issue = await request(path);
          if (issue.pull_request || issue.state !== "open")
            throw new Error("Not an open issue");
          return completeIssue(request, repo, number, comment);
        }
      : undefined,
    refresh: async (options) => {
      const request = githubRequest(token, repo, writable);
      let fatal;
      const snapshot = await collect(
        repo,
        async (...args) => {
          try {
            return await request(...args);
          } catch (e) {
            if (["authentication", "rate-limit", "timeout"].includes(e?.code))
              fatal = e;
            throw e;
          }
        },
        undefined,
        { ...options, openScope: true },
      );
      if (fatal) throw fatal;
      return snapshot;
    },
  })(request, ctx);
}
