import { PullRequestError } from "./pr-errors.mjs";

export function draftBlockReason(pr, permissions) {
  if (!pr || !["draft", "open"].includes(pr.status))
    return "OpenまたはDraftのPRだけ切り替えられます。";
  if (!permissions?.canChangeDraft)
    return "PRの状態を変更する権限がありません。";
  if (!/^[a-f0-9]{40}$/i.test(pr.headSha || ""))
    return "コミット情報が未取得です。";
  return "";
}
export function validDraftInput(input) {
  return (
    input &&
    typeof input.draft === "boolean" &&
    /^[a-f0-9]{40}$/i.test(input.headSha || "") &&
    input.expectedStatus === (input.draft ? "open" : "draft") &&
    Object.keys(input).every((key) =>
      ["draft", "headSha", "expectedStatus"].includes(key),
    )
  );
}

export async function changeDraft(
  request,
  read,
  number,
  input,
  reconcile = read,
) {
  if (!validDraftInput(input))
    throw new PullRequestError(
      "変更する状態とコミットを確認してください。",
      400,
    );
  const current = await read(number);
  const reason = draftBlockReason(current.pr, current.permissions);
  if (reason) throw new PullRequestError(reason);
  if (current.pr.headSha !== input.headSha)
    throw new PullRequestError(
      "確認後にコミットが更新されました。最新の内容を再確認してください。",
    );
  const target = input.draft ? "draft" : "open";
  if (current.pr.status === target) return current;
  if (!current.pr.nodeId)
    throw new PullRequestError("PR情報が未取得です。再取得してください。");
  const operation = input.draft
    ? "convertPullRequestToDraft"
    : "markPullRequestReadyForReview";
  const type = input.draft
    ? "ConvertPullRequestToDraftInput"
    : "MarkPullRequestReadyForReviewInput";
  try {
    const result = await request("/graphql", {
      query: `mutation TaskMapDraft($input:${type}!){${operation}(input:$input){pullRequest{id state isDraft}}}`,
      variables: { input: { pullRequestId: current.pr.nodeId } },
    });
    const pr = result.data?.[operation]?.pullRequest;
    const confirmed =
      pr?.id === current.pr.nodeId &&
      pr.state === "OPEN" &&
      pr.isDraft === input.draft;
    if (!confirmed) throw new Error("Unconfirmed draft transition");
    try {
      const latest = await read(number);
      return {
        ...latest,
        warning:
          latest.pr.status === target
            ? latest.warning || ""
            : "変更後にPRの状態が再度更新されました。最新の状態を確認してください。",
      };
    } catch {
      return {
        ...current,
        pr: { ...current.pr, status: target },
        checkedAt: new Date().toISOString(),
        warning:
          "状態の変更を確認しましたが、詳細の再取得に失敗しました。最新情報を取得してください。",
      };
    }
  } catch (error) {
    if (
      [401, 403].includes(error.status) ||
      error.code === "pull-request-permission"
    )
      throw new PullRequestError(
        "状態を変更できません。GitHub認証のPull requests書き込み権限を確認してください。",
        403,
      );
    // Reconcile one time; a failed request may already have changed the PR.
    try {
      const latest = await reconcile(number);
      if (latest.pr.status === target && latest.pr.headSha === input.headSha)
        return latest;
    } catch {
      /* Keep an uncertain outcome explicit. */
    }
    throw new PullRequestError(
      "状態変更の結果を確認できません。GitHubの状態を確認し、最新情報を再取得してください。",
      502,
      true,
    );
  }
}
