import { setIssueStarted, validStartedInput } from "../lib/issue-started.mjs";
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
import { collect, normalizeIssue } from "../lib/github.mjs";
import { githubRequest, GitHubError } from "./github.js";
import {
  createPullRequestService,
  pullRequestApi,
  applyMergedPullRequest,
  PullRequestError,
} from "../lib/pull-requests.mjs";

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
const json = (data, status = 200) =>
  Response.json(data, {
    status,
    headers: {
      "Cache-Control": "private, no-store",
      "X-Content-Type-Options": "nosniff",
    },
  });

export function createApi({
  repo,
  store,
  refresh,
  closeIssue,
  changeStarted,
  changeTitle,
  changeDependency,
  pullRequests,
  now = Date.now,
  uuid = () => crypto.randomUUID(),
}) {
  const acquireWrite = async () => {
    const lease = `${WRITE_LEASE_PREFIX}${uuid()}`;
    return (await store.acquireWrite(now(), lease)) ? lease : null;
  };
  return async (request, ctx) => {
    const path = new URL(request.url).pathname;
    if (path === "/api/pulls" || path.startsWith("/api/pulls/")) {
      return pullRequestApi(request, pullRequests, async (operation) => {
        const lease = await acquireWrite();
        if (!lease)
          throw new PullRequestError(
            "更新処理中です。少し待って再実行してください。",
          );
        let response;
        try {
          const result = await operation();
          let snapshot = null,
            warning = "";
          try {
            const row = await store.read();
            snapshot = row?.snapshot
              ? applyMergedPullRequest(JSON.parse(row.snapshot), result.pr)
              : null;
            if (snapshot) await store.publish(lease, snapshot);
          } catch {
            warning = `${result.pr.status === "merged" ? "マージ済み" : "状態変更済み"}ですが、表示用の保存に失敗しました。更新してください。`;
          }
          response = {
            ...result,
            snapshot,
            warning: [result.warning, warning].filter(Boolean).join(" "),
          };
        } finally {
          try {
            await store.finish(lease, null, null);
          } catch {
            if (response)
              response.warning = [
                response.warning,
                "GitHubでの操作は完了しましたが、更新処理の終了を確認できません。少し待って再取得してください。",
              ]
                .filter(Boolean)
                .join(" ");
          }
        }
        return response;
      });
    }
    const startedMatch = path.match(/^\/api\/issues\/([1-9]\d*)\/started$/);
    const titleMatch = path.match(/^\/api\/issues\/([1-9]\d*)\/title$/);
    const closeMatch = path.match(/^\/api\/issues\/([1-9]\d*)\/close$/);
    if (
      path !== "/api/snapshot" &&
      path !== "/api/refresh" &&
      !startedMatch &&
      !titleMatch &&
      !closeMatch &&
      path !== "/api/dependencies"
    )
      return json({ error: "Not found" }, 404);
    if (
      (path === "/api/snapshot" && request.method !== "GET") ||
      ((path === "/api/refresh" ||
        startedMatch ||
        titleMatch ||
        closeMatch ||
        path === "/api/dependencies") &&
        request.method !== "POST")
    )
      return json({ error: "Method not allowed" }, 405);
    try {
      if (titleMatch) {
        const origin = request.headers.get("origin");
        if (
          request.headers.get("x-task-map") !== "title" ||
          (origin && origin !== new URL(request.url).origin) ||
          request.headers.get("sec-fetch-site") === "cross-site"
        )
          return json({ error: "Forbidden" }, 403);
        if (!changeTitle)
          return json({ error: "タイトル編集は利用できません。" }, 405);
        const number = Number(titleMatch[1]);
        if (!Number.isSafeInteger(number))
          return json({ error: "Invalid issue" }, 400);
        let input;
        try {
          const text = await request.text();
          if (text.length <= 8192) input = JSON.parse(text);
        } catch {
          // The validation below handles malformed input as well.
        }
        if (!validIssueTitleInput(input))
          return json({ error: "タイトルの入力を確認してください。" }, 400);

        const lease = await acquireWrite();
        if (!lease)
          return json(
            { error: "更新処理中です。少し待ってから再実行してください。" },
            409,
          );
        let next = null;
        let warning = "";
        try {
          const row = await store.read();
          const snapshot = row?.snapshot ? JSON.parse(row.snapshot) : null;
          const issue = snapshot?.issues.find(
            (i) => i.repo === repo && i.number === number && !i.boundary,
          );
          if (!issue)
            return json({ error: "対象Issueが見つかりません。" }, 404);
          const title = await changeTitle(number, input);
          next = withIssueTitle(snapshot, issue.id, title);
        } catch (error) {
          if (error instanceof IssueTitleConflict)
            return json({ error: error.message }, 409);
          return json(
            {
              error:
                "タイトルの変更を確認できませんでした。GitHubの権限と現在のタイトルを確認してください。",
            },
            502,
          );
        } finally {
          try {
            // Save the confirmed snapshot and release the lease in one update.
            await store.finish(lease, next, null);
          } catch {
            warning =
              "GitHubのタイトルは変更しましたが、マップへの保存に失敗しました。再取得してください。";
          }
        }
        return json({ snapshot: next, warning });
      }
      if (path === "/api/dependencies") {
        const origin = request.headers.get("origin");
        if (
          request.headers.get("x-task-map") !== "dependency" ||
          (origin && origin !== new URL(request.url).origin) ||
          request.headers.get("sec-fetch-site") === "cross-site"
        )
          return json({ error: "Forbidden" }, 403);
        if (!changeDependency)
          return json({ error: "依存編集は利用できません。" }, 405);
        const lease = await acquireWrite();
        if (!lease)
          return json(
            { error: "更新処理中です。少し待って再実行してください。" },
            409,
          );
        let snapshot, input;
        try {
          const reader = request.body?.getReader();
          if (!reader) return json({ error: "入力を確認してください。" }, 400);
          let size = 0;
          const chunks = [];
          for (;;) {
            const { value, done } = await reader.read();
            if (done) break;
            size += value.length;
            if (size > 8192) {
              await reader.cancel();
              return json({ error: "入力が長すぎます。" }, 400);
            }
            chunks.push(value);
          }
          const bytes = new Uint8Array(size);
          let offset = 0;
          for (const chunk of chunks) {
            bytes.set(chunk, offset);
            offset += chunk.length;
          }
          try {
            input = JSON.parse(new TextDecoder().decode(bytes));
          } catch {
            return json({ error: "入力を確認してください。" }, 400);
          }
          const row = await store.read();
          snapshot = row?.snapshot ? JSON.parse(row.snapshot) : null;
          validateDependency(snapshot, input, { deferGraphCheck: true });
          const next = await changeDependency(snapshot, input);
          let warning = "";
          try {
            await store.publish(lease, next);
          } catch {
            warning =
              "GitHubへの反映を確認しましたが、表示用の保存に失敗しました。更新してください。";
          }
          return json({ snapshot: next, warning });
        } catch (e) {
          if (e instanceof DependencyError)
            return json({ error: e.message }, 409);
          console.error(
            "task-map dependency save",
            e instanceof GitHubError ? e.code : "unexpected",
            e instanceof GitHubError ? e.status || 0 : 0,
          );
          if (snapshot && input) {
            snapshot = {
              ...snapshot,
              issues: snapshot.issues.map((i) =>
                i.id === input.source
                  ? {
                      ...i,
                      dependenciesKnown: false,
                      ...(input.action === "note"
                        ? {
                            dependencyNotesError:
                              "依存理由の保存を確認できません。更新してください。",
                          }
                        : {}),
                    }
                  : i,
              ),
            };
            await store.publish(lease, snapshot);
          }
          return json(
            {
              error:
                e instanceof GitHubError && e.code === "authentication"
                  ? "GitHubに依存関係の保存を拒否されました。SitesのGitHub認証に、このリポジトリのIssues書き込み権限があるか確認してください。"
                  : e instanceof GitHubError && e.code === "validation"
                    ? "GitHubがこの依存関係を受け付けませんでした。登録済み・循環などの制約をGitHubで確認してください。"
                    : "依存関係の保存を確認できませんでした。更新してGitHubの状態を確認してください。",
              snapshot,
            },
            502,
          );
        } finally {
          await store.finish(lease, null, null);
        }
      }
      if (startedMatch) {
        const origin = request.headers.get("origin");
        if (
          request.headers.get("x-task-map") !== "started" ||
          (origin && origin !== new URL(request.url).origin) ||
          request.headers.get("sec-fetch-site") === "cross-site"
        )
          return json({ error: "Forbidden" }, 403);
        if (!changeStarted)
          return json({ error: "着手状態の変更は利用できません。" }, 405);
        let input;
        try {
          const text = await request.text();
          if (text.length > 240000)
            return json({ error: "入力が長すぎます。" }, 400);
          input = text ? JSON.parse(text) : {};
        } catch {
          return json({ error: "入力を確認してください。" }, 400);
        }
        if (!validStartedInput(input))
          return json({ error: "入力を確認してください。" }, 400);
        const number = Number(startedMatch[1]);
        if (!Number.isSafeInteger(number))
          return json({ error: "Invalid issue" }, 400);
        const lease = await acquireWrite();
        if (!lease)
          return json(
            { error: "更新処理中です。少し待ってから再実行してください。" },
            409,
          );
        let snapshot;
        try {
          const row = await store.read();
          snapshot = row?.snapshot ? JSON.parse(row.snapshot) : null;
          const issue = snapshot?.issues.find(
            (i) => i.repo === repo && i.number === number && !i.boundary,
          );
          if (!issue)
            return json({ error: "対象Issueが見つかりません。" }, 404);
          if (issue.state !== "open")
            return json(
              { error: "OpenのIssueだけ着手状態を変更できます。" },
              409,
            );
          const result = await changeStarted(number, input.started);
          if (result.state.toLowerCase() !== "open")
            throw new Error("Close not confirmed");
          const updated = normalizeIssue(result, repo);
          const next = {
            ...snapshot,
            issues: snapshot.issues.map((i) =>
              i.id === issue.id
                ? {
                    ...i,
                    state: updated.state,
                    status: updated.status,
                    labels: updated.labels,
                  }
                : i,
            ),
          };
          let warning = "";
          try {
            await store.publish(lease, next);
          } catch {
            warning =
              "着手状態を変更しましたが保存に失敗しました。再取得してください。";
          }
          return json({ snapshot: next, warning });
        } catch {
          return json(
            {
              error: "着手状態を確認できませんでした。再取得してください。",
            },
            502,
          );
        } finally {
          await store.finish(lease, null, null);
        }
      }
      if (closeMatch) {
        const origin = request.headers.get("origin");
        if (
          request.headers.get("x-task-map") !== "close" ||
          (origin && origin !== new URL(request.url).origin) ||
          request.headers.get("sec-fetch-site") === "cross-site"
        )
          return json({ error: "Forbidden" }, 403);
        if (!closeIssue)
          return json({ error: "Close操作は利用できません。" }, 405);
        let input;
        try {
          const text = await request.text();
          if (text.length > 240000)
            return json({ error: "入力が長すぎます。" }, 400);
          input = text ? JSON.parse(text) : { comment: "" };
        } catch {
          return json({ error: "入力を確認してください。" }, 400);
        }
        if (!validCloseInput(input))
          return json({ error: "入力を確認してください。" }, 400);
        const number = Number(closeMatch[1]);
        if (!Number.isSafeInteger(number))
          return json({ error: "Invalid issue" }, 400);
        const lease = await acquireWrite();
        if (!lease)
          return json(
            { error: "更新処理中です。少し待ってから再実行してください。" },
            409,
          );
        let snapshot;
        try {
          const row = await store.read();
          snapshot = row?.snapshot ? JSON.parse(row.snapshot) : null;
          const issue = snapshot?.issues.find(
            (i) => i.repo === repo && i.number === number && !i.boundary,
          );
          if (!issue)
            return json({ error: "対象Issueが見つかりません。" }, 404);
          if (issue.state !== "open")
            return json({ error: "OpenのIssueだけCloseできます。" }, 409);
          const result = await closeIssue(number, input.comment);
          if (result.state !== "closed" || result.state_reason !== "completed")
            throw new Error("Close not confirmed");
          const next = {
            ...snapshot,
            issues: snapshot.issues.map((i) =>
              i.id === issue.id
                ? { ...i, state: "closed", status: "completed" }
                : i,
            ),
          };
          await store.publish(lease, next);
          return json({ snapshot: next });
        } catch (error) {
          return json(
            {
              error: closeErrorMessage(error),
            },
            502,
          );
        } finally {
          await store.finish(lease, null, null);
        }
      }
      if (path === "/api/refresh") {
        const query = new URL(request.url).searchParams;
        const automatic = query.get("automatic") === "1";
        const resume = automatic && query.get("resume") === "1";
        const origin = request.headers.get("origin");
        if (
          request.headers.get("x-task-map") !== "refresh" ||
          (origin && origin !== new URL(request.url).origin) ||
          request.headers.get("sec-fetch-site") === "cross-site"
        )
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
              const previous = row?.snapshot ? JSON.parse(row.snapshot) : null;
              const next = await refresh({
                previous,
                full: !automatic,
                onPartial: previous
                  ? undefined
                  : (next) => store.publish(lease, next),
              });
              await store.finish(lease, next, "");
            } catch (e) {
              await store.finish(
                lease,
                null,
                messages[e.code] ? e.code : "upstream",
              );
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
        snapshot: row.snapshot ? JSON.parse(row.snapshot) : null,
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
        canChangeStarted: Boolean(changeStarted),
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
    } catch {
      return json({ error: messages.storage }, 503);
    }
  };
}

export function handleApi(request, env, ctx, repo, token, writable) {
  if (new URL(request.url).pathname === "/api/layout")
    return layoutApi(request, new LayoutStore(env.DB, repo));
  return createApi({
    repo,
    store: new SnapshotStore(env.DB, repo),
    pullRequests: token
      ? createPullRequestService(githubRequest(token, repo, writable), repo)
      : undefined,
    changeDependency: writable
      ? (snapshot, input) =>
          editDependency(snapshot, input, githubRequest(token, repo, writable))
      : undefined,
    changeStarted: writable
      ? (number, started) =>
          setIssueStarted(
            githubRequest(token, repo, writable),
            repo,
            number,
            started,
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
            if (["authentication", "rate-limit", "timeout"].includes(e.code))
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
