import { PullRequestError } from "./pr-errors.mjs";

export function closeBlockReason(pr, permissions) {
  if (!pr || !["open", "draft"].includes(pr.status))
    return "OpenまたはDraftのPRだけCloseできます。";
  if (!permissions?.canClose) return "PRをCloseする権限がありません。";
  if (!/^[a-f0-9]{40}$/i.test(pr.headSha || ""))
    return "コミット情報が未取得です。";
  return "";
}
export function validCloseInput(input) {
  return (
    input &&
    ["open", "draft"].includes(input.expectedStatus) &&
    /^[a-f0-9]{40}$/i.test(input.headSha || "") &&
    Object.keys(input).every((key) =>
      ["headSha", "expectedStatus"].includes(key),
    )
  );
}
export async function closePullRequest(
  request,
  read,
  number,
  input,
  reconcile = read,
) {
  if (!validCloseInput(input))
    throw new PullRequestError(
      "Closeする状態とコミットを確認してください。",
      400,
    );
  const current = await read(number);
  if (!current.permissions?.canClose)
    throw new PullRequestError("PRをCloseする権限がありません。", 403);
  if (current.pr.headSha !== input.headSha)
    throw new PullRequestError(
      "確認後にコミットが更新されました。最新の内容を再確認してください。",
    );
  if (current.pr.status === "closed") return current;
  const reason = closeBlockReason(current.pr, current.permissions);
  if (reason) throw new PullRequestError(reason);
  if (current.pr.status !== input.expectedStatus)
    throw new PullRequestError(
      "確認後にPRの状態が更新されました。最新情報を再確認してください。",
    );
  if (!current.pr.nodeId)
    throw new PullRequestError("PR情報が未取得です。再取得してください。");
  try {
    const result = await request("/graphql", {
      query:
        "mutation TaskMapClose($input:ClosePullRequestInput!){closePullRequest(input:$input){pullRequest{id state}}}",
      variables: { input: { pullRequestId: current.pr.nodeId } },
    });
    const pr = result.data?.closePullRequest?.pullRequest;
    if (pr?.id !== current.pr.nodeId || pr.state !== "CLOSED")
      throw Error("Unconfirmed PR close");
    try {
      const latest = await read(number);
      return {
        ...latest,
        warning:
          latest.pr.status === "closed"
            ? latest.warning || ""
            : "Close後にPRの状態が再度更新されました。最新の状態を確認してください。",
      };
    } catch {
      return {
        ...current,
        pr: { ...current.pr, status: "closed" },
        checkedAt: new Date().toISOString(),
        warning:
          "Closeを確認しましたが、詳細の再取得に失敗しました。最新情報を取得してください。",
      };
    }
  } catch (error) {
    if (
      [401, 403].includes(error.status) ||
      error.code === "pull-request-permission"
    )
      throw new PullRequestError(
        "Closeできません。GitHub認証のPull requests書き込み権限を確認してください。",
        403,
      );
    // A failed response can follow a successful close. Reconcile once, never resend.
    try {
      const latest = await reconcile(number);
      if (latest.pr.status === "closed" && latest.pr.headSha === input.headSha)
        return latest;
    } catch {
      /* Keep uncertain outcomes explicit. */
    }
    throw new PullRequestError(
      "Closeの結果を確認できません。GitHubの状態を確認し、最新情報を再取得してください。",
      502,
      true,
    );
  }
}
